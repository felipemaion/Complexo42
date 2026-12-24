-- Quem vê as habilidades e o portfólio (#305, ADR 0007 §5.1): a pessoa abre cada um para equipe e casa (a regra do contato,
-- ADR 0010) ou para todo membro ativo. Sem escolha, só quem vê pelo escopo (`app.can_view_profile`), como antes.
-- A RLS de `profile_skills` e `portfolio_items` não muda: abri-la deixaria listar em massa pela API. A leitura ampliada
-- responde sobre uma pessoa por vez.

-- 1. A escolha ----------------------------------------------------------------------------------------
create table public.profile_item_visibility (
  profile_id uuid not null references public.profiles (id) on delete cascade,
  item text not null
    constraint profile_item_visibility_item_check check (item in ('skills', 'portfolio')),
  scope text not null
    constraint profile_item_visibility_scope_check check (scope in ('none', 'team_house', 'members')),
  updated_at timestamptz not null default now(),
  primary key (profile_id, item)
);

comment on table public.profile_item_visibility is
  'Quem, além do escopo, vê as habilidades e o portfólio da pessoa (ADR 0007 §5.1). Sem linha = ninguém.';

alter table public.profile_item_visibility enable row level security;

create trigger profile_item_visibility_set_updated_at
  before insert or update on public.profile_item_visibility
  for each row execute function app.tg_set_updated_at();

revoke all on public.profile_item_visibility from anon, authenticated;
grant select on public.profile_item_visibility to authenticated;

create policy profile_item_visibility_select on public.profile_item_visibility
  for select to authenticated
  using (profile_id = (select auth.uid()));

create function public.set_profile_item_visibility(p_item text, p_scope text)
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  if not app.is_active_member() then
    raise exception 'sem permissão para mudar esta escolha' using errcode = 'insufficient_privilege';
  end if;
  if p_item is null or p_item not in ('skills', 'portfolio')
     or p_scope is null or p_scope not in ('none', 'team_house', 'members') then
    raise exception 'escolha inválida' using errcode = 'invalid_parameter_value';
  end if;
  insert into public.profile_item_visibility (profile_id, item, scope)
  values ((select auth.uid()), p_item, p_scope)
  on conflict (profile_id, item) do update set scope = excluded.scope;
end;
$$;

comment on function public.set_profile_item_visibility(text, text) is
  'Muda quem vê as habilidades ou o portfólio de quem chama (none, team_house, members). Só a própria linha.';

-- 2. A regra ------------------------------------------------------------------------------------------
create function app.can_view_profile_item(p_target uuid, p_item text)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select app.can_view_profile(p_target)
    or (
      app.is_active_member()
      and app.is_active_profile(p_target)
      and coalesce((
        select case v.scope
          when 'members' then true
          when 'team_house' then app.shares_open_team((select auth.uid()), p_target)
            or app.shares_open_house((select auth.uid()), p_target)
          else false
        end
        from public.profile_item_visibility as v
        where v.profile_id = p_target and v.item = p_item
      ), false)
    );
$$;

-- 3. A leitura, de uma pessoa por vez: zero linhas iguais para "não tem", "não existe" e "sem permissão" ----------
create function public.profile_skills_of(p_target uuid)
returns table (id uuid, name text, category text)
language sql
stable
security definer
set search_path = ''
as $$
  select k.id, k.name, k.category
  from public.profile_skills as s
  join public.skills as k on k.id = s.skill_id
  where s.profile_id = p_target and (select app.can_view_profile_item(p_target, 'skills'));
$$;

create function public.profile_portfolio_of(p_target uuid)
returns table (id uuid, url_enc text, kind text, title text, "position" smallint)
language sql
stable
security definer
set search_path = ''
as $$
  select i.id, i.url_enc, i.kind, i.title, i.position
  from public.portfolio_items as i
  where i.profile_id = p_target and (select app.can_view_profile_item(p_target, 'portfolio'))
  order by i.position;
$$;

revoke execute on function app.can_view_profile_item(uuid, text) from public, anon, authenticated;
revoke execute on function public.set_profile_item_visibility(text, text), public.profile_skills_of(uuid),
  public.profile_portfolio_of(uuid) from public, anon;
grant execute on function public.set_profile_item_visibility(text, text), public.profile_skills_of(uuid),
  public.profile_portfolio_of(uuid) to authenticated;

-- 4. "Baixar meus dados": a última versão, com a escolha ------------------------------------------------
create or replace function public.export_own_data()
returns jsonb
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  caller uuid := (select auth.uid());
  max_per_hour constant integer := 5;
begin
  if caller is null then
    raise exception 'sessão obrigatória' using errcode = 'insufficient_privilege';
  end if;

  perform pg_advisory_xact_lock(hashtextextended('export_own_data:' || caller::text, 0));
  if (
    select count(*) from public.audit_log as a
    where a.actor_id = caller
      and a.event = 'data_exported'
      and a.created_at > now() - interval '1 hour'
  ) >= max_per_hour then
    raise exception 'limite de exportações por hora atingido'
      using errcode = 'program_limit_exceeded';
  end if;

  insert into public.audit_log (actor_id, event, target_id)
  values (caller, 'data_exported', caller);

  -- O que venceu na trilha da série sai antes da cópia.
  perform app.purge_series_trail();
  -- O pedido de remanejamento vencido entra como expirado.
  perform app.settle_relocation_requests();

  return jsonb_build_object(
    'profile', (
      select jsonb_build_object(
        'display_name_enc', p.display_name_enc,
        'municipality_code', p.municipality_code,
        'municipality_name', m.name,
        'state_code', p.state_code,
        'district_code', p.district_code,
        'district_name', d.name,
        'neighborhood_enc', p.neighborhood_enc,
        'status', p.status,
        'access_status', p.access_status,
        'consent_version', p.consent_version,
        'consent_at', p.consent_at,
        'profile_completed_at', p.profile_completed_at,
        'created_at', p.created_at,
        'updated_at', p.updated_at
      )
      from public.profiles as p
      left join public.municipalities as m on m.code = p.municipality_code
      left join public.districts as d on d.code = p.district_code
      where p.id = caller
    ),
    'contact', (
      select jsonb_build_object(
        'whatsapp_enc', c.whatsapp_enc,
        'social_links_enc', c.social_links_enc,
        'updated_at', c.updated_at
      )
      from public.profile_contacts as c
      where c.profile_id = caller
    ),
    'profile_photo', (
      select jsonb_build_object('photo_enc', f.photo_enc, 'updated_at', f.updated_at)
      from public.profile_photos as f
      where f.profile_id = caller
    ),
    'background', (
      select jsonb_build_object(
        'education_level_enc', b.education_level_enc,
        'education_detail_enc', b.education_detail_enc,
        'occupation_enc', b.occupation_enc,
        'updated_at', b.updated_at
      )
      from public.profile_background as b
      where b.profile_id = caller
    ),
    'academy_years', coalesce((
      select jsonb_agg(jsonb_build_object(
        'year_enc', y.year_enc,
        'state', y.state,
        'declared_at', y.declared_at,
        'decided_at', y.decided_at
      ) order by y.declared_at, y.year_hmac)
      from public.profile_academy_years as y
      where y.profile_id = caller
    ), '[]'::jsonb),
    'memberships', coalesce((
      select jsonb_agg(jsonb_build_object(
        'unit_name', u.name,
        'unit_type', t.label,
        'member_role', um.member_role,
        'joined_at', um.joined_at,
        'left_at', um.left_at,
        'left_reason', um.left_reason
      ) order by um.joined_at, um.id)
      from public.unit_members as um
      join public.units as u on u.id = um.unit_id
      join public.unit_types as t on t.id = u.type_id
      where um.profile_id = caller
    ), '[]'::jsonb),
    'house_memberships', coalesce((
      select jsonb_agg(jsonb_build_object(
        'house_key', h.house_key,
        'join_method', h.join_method,
        'consent_version', h.consent_version,
        'joined_at', h.joined_at,
        'accepted_at', h.accepted_at,
        'left_at', h.left_at
      ) order by h.joined_at, h.id)
      from public.house_members as h
      where h.profile_id = caller
    ), '[]'::jsonb),
    'questionnaire_consents', coalesce((
      select jsonb_agg(jsonb_build_object(
        'term_version', q.term_version,
        'consented_at', q.consented_at
      ) order by q.consented_at, q.term_version)
      from public.questionnaire_consents as q
      where q.profile_id = caller
    ), '[]'::jsonb),
    'consent_acceptances', coalesce((
      select jsonb_agg(jsonb_build_object(
        'version', c.version,
        'accepted_at', c.accepted_at
      ) order by c.accepted_at, c.version)
      from public.consent_acceptances as c
      where c.user_id = caller
    ), '[]'::jsonb),
    'roles', coalesce((
      select jsonb_agg(jsonb_build_object(
        'role', r.role,
        'unit_name', u.name,
        'unit_type', t.label,
        'house_key', r.house_key,
        'granted_at', r.granted_at,
        'revoked_at', r.revoked_at
      ) order by r.granted_at, r.id)
      from public.role_assignments as r
      join public.units as u on u.id = r.unit_id
      join public.unit_types as t on t.id = u.type_id
      where r.profile_id = caller
    ), '[]'::jsonb),
    'questionnaire_result', (
      select jsonb_build_object(
        'house_key', r.house_key,
        'totem_enc', r.totem_enc,
        'totem_state', r.totem_state,
        'scores_enc', r.scores_enc,
        'answers_enc', r.answers_enc,
        'term_version', r.term_version,
        'source', r.source,
        'created_at', r.created_at
      )
      from public.questionnaire_results as r
      where r.profile_id = caller
    ),
    'house_analysis_requests', coalesce((
      select jsonb_agg(jsonb_build_object(
        'status', q.status,
        'resolution', q.resolution,
        'term_version', q.term_version,
        'kind', q.kind,
        'tied_axes', q.tied_axes,
        'answers_enc', q.answers_enc,
        'created_at', q.created_at,
        'resolved_at', q.resolved_at
      ) order by q.created_at, q.id)
      from public.house_analysis_requests as q
      where q.profile_id = caller
    ), '[]'::jsonb),
    'questionnaire_access_grants', coalesce((
      select jsonb_agg(jsonb_build_object(
        'unit_name', u.name,
        'unit_type', t.label,
        'granted_at', g.granted_at,
        'revoked_at', g.revoked_at
      ) order by g.granted_at, g.id)
      from public.questionnaire_data_grants as g
      join public.units as u on u.id = g.unit_id
      join public.unit_types as t on t.id = u.type_id
      where g.grantee_id = caller
    ), '[]'::jsonb),
    'skills', coalesce((
      select jsonb_agg(jsonb_build_object('name', s.name, 'category', s.category) order by s.name)
      from public.profile_skills as ps
      join public.skills as s on s.id = ps.skill_id
      where ps.profile_id = caller
    ), '[]'::jsonb),
    'skill_suggestions', coalesce((
      select jsonb_agg(jsonb_build_object(
        'name', q.name,
        'status', q.status,
        'created_at', q.created_at,
        'decided_at', q.decided_at
      ) order by q.created_at, q.id)
      from public.skill_suggestions as q
      where q.profile_id = caller
    ), '[]'::jsonb),
    -- Remanejamentos (ADR 0028 §5): origem, destino e data, sem quem autorizou.
    'relocations', coalesce((
      select jsonb_agg(jsonb_build_object('from_unit', fu.name, 'to_unit', tu.name, 'relocated_at', a.created_at)
                       order by a.created_at, a.id)
      from public.audit_log as a
      left join public.units as fu on fu.id = a.from_unit_id
      left join public.units as tu on tu.id = a.to_unit_id
      where a.target_id = caller and a.event = 'member_relocated'
    ), '[]'::jsonb),
    -- Pedidos de remanejamento (#753) já encerrados: origem, destino, motivo, situação e datas.
    'relocation_requests', coalesce((
      select jsonb_agg(jsonb_build_object('from_unit', fu.name, 'to_unit', tu.name, 'reason', r.reason, 'reason_note', r.reason_note, 'status', r.status,
                                          'created_at', r.created_at, 'closed_at', r.closed_at) order by r.created_at, r.id)
      from public.relocation_requests as r
      join public.units as fu on fu.id = r.from_unit_id
      join public.units as tu on tu.id = r.to_unit_id
      where r.profile_id = caller and r.status <> 'pending'
    ), '[]'::jsonb),
    -- Séries (ADR 0029 §5): de, para, motivo e data, sem quem decidiu.
    'series', coalesce((
      select jsonb_agg(jsonb_build_object('house_key', h.house_key, 'from_level', e.from_level, 'to_level', e.to_level,
                                          'reason', e.reason, 'created_at', e.created_at) order by e.id)
      from public.series_events as e
      join public.house_members as h on h.id = e.house_member_id
      where h.profile_id = caller
    ), '[]'::jsonb),
    -- Trilha da série inicial (ADR 0029 §5): o que ainda não foi apagado; o servidor decifra.
    'series_trail', coalesce((
      select jsonb_agg(jsonb_build_object('item', i.item, 'status', i.status, 'columns', i.columns, 'analysis_enc', i.analysis_enc,
          'profile_reason', i.profile_reason, 'return_reason', i.return_reason, 'delivered_at', i.delivered_at,
          'confirmed_at', i.confirmed_at) order by h.joined_at, i.item)
      from public.series_trail_items as i
      join public.house_members as h on h.id = i.house_member_id
      where h.profile_id = caller
    ), '[]'::jsonb),
    'series_trail_links', coalesce((
      select jsonb_agg(jsonb_build_object('network', l.network, 'url_enc', l.url_enc, 'updated_at', l.updated_at) order by l.network)
      from public.series_trail_links as l
      join public.house_members as h on h.id = l.house_member_id
      where h.profile_id = caller
    ), '[]'::jsonb),
    'series_trail_videos', coalesce((
      select jsonb_agg(jsonb_build_object('url', v.url, 'updated_at', v.updated_at) order by h.joined_at)
      from public.series_trail_videos as v
      join public.house_members as h on h.id = v.house_member_id
      where h.profile_id = caller
    ), '[]'::jsonb),
    -- Pontos (#32): os próprios lançamentos, sem quem aprovou nem quem corrigiu.
    'points', coalesce((
      select jsonb_agg(jsonb_build_object('points', l.points, 'reason', l.reason, 'elective', l.elective, 'house_key', l.house_key,
        'title', coalesce(a.title, t.title), 'adjustment_reason', l.adjustment_reason, 'created_at', l.created_at) order by l.id)
      from public.points_ledger as l
      left join public.activities as a on a.id = l.activity_id
      left join public.team_tasks as t on t.id = l.team_task_id
      where l.profile_id = caller
    ), '[]'::jsonb),
    'audit_events', coalesce((
      select jsonb_agg(jsonb_build_object(
        'event', a.event,
        'reason', a.reason,
        'term_version', a.term_version,
        'house_key', a.house_key,
        'created_at', a.created_at
      ) order by a.created_at, a.id)
      from public.audit_log as a
      where (a.target_id = caller
             or (a.actor_id = caller and a.event in ('house_accepted', 'questionnaire_consented', 'consent_accepted')))
        -- Os pedidos de contato vão em `contact_requests`, do lado de cada um: aqui a recusa e a data dela
        -- chegariam a quem pediu (#534).
        and a.event not in ('contact_requested', 'contact_granted', 'contact_refused', 'contact_revoked')
        -- Os do pedido de remanejamento vão em `relocation_requests`, só depois de encerrado (#753).
        and a.event not like 'relocation\_request%'
    ), '[]'::jsonb),
    'contact_views', coalesce((
      select jsonb_agg(jsonb_build_object(
        'viewer_id', a.actor_id,
        'viewer_name_enc', p.display_name_enc,
        'kind', case a.event when 'activity_links_viewed' then 'activity_links' when 'series_trail_viewed' then 'series_trail' else a.reason end,
        'viewed_at', a.created_at
      ) order by a.created_at, a.id)
      from public.audit_log as a
      left join public.profiles as p on p.id = a.actor_id
      where a.target_id = caller
        and a.event in ('contact_viewed', 'activity_links_viewed', 'series_trail_viewed')
    ), '[]'::jsonb),
    -- Pedidos de contato (#534): do lado de quem baixa. A outra ponta não vai (nem id nem nome). Quem pediu vê o
    -- mesmo da tela (recusa silenciosa): pendente (no prazo, pendente ou recusado), liberado (com os tipos) ou não
    -- liberado, e só a data do pedido. O dono vê a situação (o pendente fora do prazo como expirado) e as duas datas.
    'contact_requests', coalesce((
      select jsonb_agg(x.item order by x.created_at, x.id)
      from (
        select r.id, r.created_at, jsonb_build_object(
          'side', 'owner',
          'status', case when r.status = 'pending' and r.created_at <= now() - app.contact_request_window()
                         then 'expired' else r.status end,
          'kinds', to_jsonb(r.kinds),
          'created_at', r.created_at,
          'decided_at', r.decided_at
        ) as item
        from public.contact_requests as r
        where r.owner_id = caller
        union all
        select r.id, r.created_at, jsonb_build_object(
          'side', 'requester',
          'status', case when r.status = 'granted' then 'granted'
                         when r.status in ('pending', 'refused') and r.created_at > now() - app.contact_request_window()
                           then 'pending'
                         else 'not_granted' end,
          'kinds', to_jsonb(case when r.status = 'granted' then r.kinds else '{}'::text[] end),
          'created_at', r.created_at,
          'decided_at', null
        )
        from public.contact_requests as r
        where r.requester_id = caller
      ) as x
    ), '[]'::jsonb),
    'problem_reports', coalesce((
      select jsonb_agg(jsonb_build_object(
        'route', pr.route, 'message', pr.message, 'status', pr.status, 'created_at', pr.created_at
      ) order by pr.created_at, pr.id)
      from public.problem_reports as pr
      where pr.reporter_id = caller
    ), '[]'::jsonb),
    -- Portfólio (#70): o `id` vai para o app decifrar o link (AAD).
    'portfolio_items', coalesce((
      select jsonb_agg(jsonb_build_object(
        'id', pi.id, 'url_enc', pi.url_enc, 'kind', pi.kind, 'title', pi.title, 'created_at', pi.created_at
      ) order by pi.position)
      from public.portfolio_items as pi
      where pi.profile_id = caller
    ), '[]'::jsonb),
    'badge_prefs', coalesce((
      select jsonb_agg(jsonb_build_object('badge_kind', b.badge_kind, 'position', b.position, 'shown', b.shown) order by b.position)
      from public.profile_badge_prefs as b
      where b.profile_id = caller
    ), '[]'::jsonb),
    'item_visibility', coalesce((
      select jsonb_agg(jsonb_build_object('item', v.item, 'scope', v.scope) order by v.item)
      from public.profile_item_visibility as v
      where v.profile_id = caller
    ), '[]'::jsonb),
    'team_tasks', coalesce((
      select jsonb_agg(jsonb_build_object(
        'team', u.name, 'mission', t.title, 'title', k.title, 'description', k.description, 'due_on', k.due_on,
        'status', k.status, 'points', k.points, 'created_at', k.created_at, 'delivered_at', k.delivered_at, 'approved_at', k.approved_at
      ) order by k.created_at, k.id)
      from public.team_tasks as k
      join public.team_missions as t on t.id = k.mission_id
      join public.units as u on u.id = k.unit_id
      where k.assignee_id = caller
    ), '[]'::jsonb),
    'team_missions', coalesce((
      select jsonb_agg(jsonb_build_object(
        'team', u.name, 'title', t.title, 'description', t.description, 'due_on', t.due_on, 'status', t.status,
        'created_at', t.created_at, 'closed_at', t.closed_at
      ) order by t.created_at, t.id)
      from public.team_missions as t
      join public.units as u on u.id = t.unit_id
      where t.owner_id = caller
    ), '[]'::jsonb),
    'team_events', coalesce((
      select jsonb_agg(jsonb_build_object(
        'team', u.name, 'event', e.event, 'by_you', e.actor_id is not distinct from caller,
        'about_you', e.subject_id is not distinct from caller, 'old_due_on', e.old_due_on, 'new_due_on', e.new_due_on,
        'refusal_reason', case when e.subject_id = caller then e.refusal_reason end, 'created_at', e.created_at
      ) order by e.created_at, e.id)
      from public.team_task_events as e
      left join public.units as u on u.id = e.unit_id
      where e.actor_id = caller or e.subject_id = caller
    ), '[]'::jsonb),
    -- Pedidos de troca de equipe (#607): de onde, para onde (nulo = qualquer outra), situação e datas.
    'team_swap_requests', coalesce((
      select jsonb_agg(jsonb_build_object(
        'from_team', f.name, 'to_team', t.name, 'status', r.status, 'created_at', r.created_at, 'closed_at', r.closed_at
      ) order by r.created_at, r.id)
      from public.team_swap_requests as r
      join public.units as f on f.id = r.from_team_id
      left join public.units as t on t.id = r.to_team_id
      where r.profile_id = caller
    ), '[]'::jsonb),
    -- Novidades marcadas como lidas (#307): o título e quando.
    'news_reads', coalesce((
      select jsonb_agg(jsonb_build_object('title', n.title, 'read_at', r.read_at) order by r.read_at, n.id)
      from public.news_reads as r
      join public.news as n on n.id = r.news_id
      where r.profile_id = caller
    ), '[]'::jsonb),
    -- Mensagens diretas (ADR 0023): as visíveis na caixa, cifradas; o app decifra o texto e o nome do outro.
    'messages', coalesce((
      select jsonb_agg(jsonb_build_object(
        'id', m.id, 'from_me', m.sender_id is not distinct from caller, 'other_id', cp.peer_id,
        'other_name_enc', o.display_name_enc, 'body_enc', m.body_enc, 'created_at', m.created_at, 'read_at', m.read_at,
        'erased', m.erased_at is not null
      ) order by m.created_at, m.id)
      from public.conversation_participants as cp
      join public.messages as m on m.conversation_id = cp.conversation_id and m.created_at > app.message_cutoff()
      left join public.profiles as o on o.id = cp.peer_id
      where cp.profile_id = caller
        and not exists (select 1 from public.message_hidden as h where h.message_id = m.id and h.profile_id = caller)
    ), '[]'::jsonb),
    -- Quem a pessoa bloqueou. Quem a bloqueou não aparece em lugar nenhum.
    'blocked_members', coalesce((
      select jsonb_agg(jsonb_build_object('id', b.blocked_id, 'name_enc', o.display_name_enc, 'created_at', b.created_at)
        order by b.created_at, b.blocked_id)
      from public.message_blocks as b
      join public.profiles as o on o.id = b.blocked_id
      where b.blocker_id = caller
    ), '[]'::jsonb),
    'message_reports', coalesce((
      select jsonb_agg(jsonb_build_object(
        'about', case when r.message_id is null then 'conversation' else 'message' end,
        'reason', r.reason, 'status', r.status, 'created_at', r.created_at
      ) order by r.created_at, r.id)
      from public.message_reports as r
      where r.reporter_id = caller
    ), '[]'::jsonb),
    -- Medalhas recebidas (#34), inclusive as revogadas.
    'badges', coalesce((
      select jsonb_agg(jsonb_build_object(
        'name', b.name, 'unit', u.name, 'seq', a.seq, 'reason', a.reason, 'awarded_at', a.awarded_at,
        'revoked_at', a.revoked_at, 'revoked_reason', a.revoked_reason, 'shown', a.shown, 'position', a.position
      ) order by a.awarded_at, a.id)
      from public.profile_badges as a
      join public.badges as b on b.id = a.badge_id
      join public.units as u on u.id = b.scope_unit_id
      where a.profile_id = caller
    ), '[]'::jsonb),
    -- Medalhas que a pessoa concedeu: só o nome da medalha e a data, sem ids nem quem recebeu.
    'badges_granted', coalesce((
      select jsonb_agg(jsonb_build_object('name', b.name, 'awarded_at', a.awarded_at) order by a.awarded_at, a.id)
      from public.profile_badges as a
      join public.badges as b on b.id = a.badge_id
      where a.awarded_by = caller
    ), '[]'::jsonb),
    -- Atividades (#527): as que respondeu ou recebeu sozinha. A origem sai do alvo; sem ids de terceiros.
    'activities', coalesce((
      select jsonb_agg(jsonb_build_object(
        'title', a.title, 'origin', case when a.house_key is not null then 'house' when u.parent_id is null then 'national' when exists (select 1 from public.unit_types as y where y.id = u.type_id and y.key = 'region') then 'region' else 'state' end,
        'due_on', a.due_on, 'status', coalesce(r.status, 'todo'), 'refusal_reason', r.refusal_reason,
        'delivered_at', r.delivered_at, 'approved_at', r.approved_at, 'course', c.activity_id is not null,
        'return_reason', r.return_reason
      ) order by a.created_at, a.id)
      from public.activities as a
      join public.units as u on u.id = a.unit_id
      left join public.activity_courses as c on c.activity_id = a.id
      left join public.activity_responses as r on r.activity_id = a.id and r.profile_id = caller
      where a.assignee_id = caller or r.profile_id = caller
    ), '[]'::jsonb),
    'activities_created', coalesce((
      select jsonb_agg(jsonb_build_object('title', a.title, 'due_on', a.due_on, 'status', a.status, 'created_at', a.created_at,
          'course', case when c.activity_id is not null then jsonb_build_object('format', c.format, 'audience', c.audience,
            'url', c.url, 'place', c.place, 'starts_at', c.starts_at, 'ends_at', c.ends_at) end)
        order by a.created_at, a.id)
      from public.activities as a
      left join public.activity_courses as c on c.activity_id = a.id
      where a.created_by = caller
    ), '[]'::jsonb),
    'activity_events', coalesce((
      select jsonb_agg(jsonb_build_object(
        'event', e.event, 'actor', coalesce(e.actor_id = caller, false), 'subject', coalesce(e.subject_id = caller, false),
        'old_due_on', e.old_due_on, 'new_due_on', e.new_due_on, 'reason', e.reason, 'created_at', e.created_at
      ) order by e.id)
      from public.activity_events as e
      where e.actor_id = caller or e.subject_id = caller
    ), '[]'::jsonb),
    -- Links das redes (#742): os que a pessoa mandou e ainda não foram apagados; o servidor decifra.
    'activity_links', coalesce((
      select jsonb_agg(jsonb_build_object('activity_id', l.activity_id, 'network', l.network, 'url_enc', l.url_enc,
          'updated_at', l.updated_at) order by l.activity_id, l.network)
      from public.activity_response_links as l
      where l.profile_id = caller
    ), '[]'::jsonb)
  );
end;
$$;
