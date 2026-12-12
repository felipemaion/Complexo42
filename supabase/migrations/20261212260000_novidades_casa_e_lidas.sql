-- Área de novidades (ADR 0022, #307): alcance de casa, validade obrigatória e "marcar como lida".
--  1. `news.house_key`: nula é a unidade inteira; preenchida, só quem é daquela casa (vínculo aceito) e tem vínculo na
--     unidade ou abaixo. Publica a de casa só o líder daquela casa NAQUELA unidade (o mesmo do ADR 0021).
--  2. Validade obrigatória: 14 dias por padrão, 90 no máximo, contados da publicação. As que já existem: sem validade,
--     publicação + 90 dias; com mais de 90, ficam em 90.
--  3. `news_reads`: quem marcou qual novidade como lida e quando. A pessoa lê só as próprias linhas; grava só
--     `mark_news_read`, que confere se ela vê a novidade. Sem `audit_log` (ruído e dado de comportamento).
--  4. `unread_news()`: as não lidas que a pessoa vê, as mais novas primeiro, até 5 (a área da tela inicial).
--  5. Arquivar e a lista de gestão: o gestor com escopo sobre a unidade (moderação) e, na de casa, o líder que a publica.
--  6. `export_own_data` passa a incluir as leituras (o resto é a cópia da definição de 20261212210000).

-- ---------------------------------------------------------------------------------------
-- 1. Casa e validade
-- ---------------------------------------------------------------------------------------
alter table public.news add column house_key text references public.houses (key) on delete restrict;
create index news_house_key_idx on public.news (house_key) where house_key is not null;

update public.news set expires_at = published_at + interval '90 days' where expires_at is null;
update public.news set expires_at = published_at + interval '90 days' where expires_at > published_at + interval '90 days';
alter table public.news alter column expires_at set not null;
alter table public.news add constraint news_expires_window
  check (expires_at > published_at and expires_at <= published_at + interval '90 days');

comment on table public.news is
  'Novidades da tela inicial (#307, ADR 0022): título, texto curto, link https opcional, por unidade e, opcionalmente, por casa; validade de até 90 dias. Só `publish_news` e `archive_news` escrevem.';

-- Quem vê: o membro ativo da unidade ou de baixo e, na de casa, quem é daquela casa.
create function app.sees_news(p_unit uuid, p_house text)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select app.sees_news_unit(p_unit)
    and (p_house is null or app.open_house_of((select auth.uid())) = p_house);
$$;

comment on function app.sees_news(uuid, text) is
  'Vê a novidade: membro ativo da unidade ou de baixo; na de casa, também da casa (vínculo aceito) (ADR 0022).';

revoke execute on function app.sees_news(uuid, text) from public, anon;
grant execute on function app.sees_news(uuid, text) to authenticated;

drop policy news_select on public.news;
create policy news_select on public.news
  for select to authenticated
  using (archived_at is null and expires_at > now() and app.sees_news(unit_id, house_key));

grant select (house_key) on public.news to authenticated;

-- Pode cuidar da novidade (arquivar, ver na gestão): o gestor com escopo sobre a unidade e, na de casa, o líder dela.
create function app.manages_news(p_unit_path extensions.ltree, p_unit uuid, p_house text)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select app.has_scope_over(p_unit_path, array['manager'])
    or (p_house is not null and app.can_publish_activity(p_unit, p_house));
$$;

revoke execute on function app.manages_news(extensions.ltree, uuid, text) from public, anon, authenticated;

-- ---------------------------------------------------------------------------------------
-- 2. Publicar (com casa e validade), arquivar e a lista de gestão
-- ---------------------------------------------------------------------------------------
drop function public.publish_news(uuid, text, text, text, timestamptz);
create function public.publish_news(
  p_unit uuid, p_title text, p_body text, p_link text default null, p_expires_at timestamptz default null,
  p_house text default null
)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  caller uuid := (select auth.uid());
  unit_path extensions.ltree;
  title_clean text := btrim(p_title);
  body_clean text := btrim(p_body);
  link_clean text := nullif(btrim(p_link), '');
  expires timestamptz := coalesce(p_expires_at, now() + interval '14 days');
  new_id uuid;
begin
  if caller is null then
    raise exception 'sem sessão' using errcode = 'insufficient_privilege';
  end if;
  select u.path into unit_path from public.units as u where u.id = p_unit and u.status = 'active';
  -- Unidade que não existe e unidade fora do escopo respondem igual: não revela a árvore.
  if unit_path is null
     or (p_house is null and not app.has_scope_over(unit_path, array['manager']))
     or (p_house is not null and not app.can_publish_activity(p_unit, p_house)) then
    raise exception 'sem permissão para publicar nesta unidade' using errcode = 'insufficient_privilege';
  end if;
  if title_clean is null or char_length(title_clean) not between 1 and 80
     or body_clean is null or char_length(body_clean) not between 1 and 280
     or title_clean ~ '[<>]' or body_clean ~ '[<>]' then
    raise exception 'título ou texto inválido' using errcode = 'invalid_parameter_value';
  end if;
  if link_clean is not null and (
       char_length(link_clean) > 300
       or link_clean !~* '^https://([a-z0-9]([a-z0-9-]*[a-z0-9])?\.)+[a-z]{2,}(:[0-9]{1,5})?(/[^[:space:]<>"]*)?$'
     ) then
    raise exception 'link inválido: só https com domínio' using errcode = 'invalid_parameter_value';
  end if;
  if expires <= now() or expires > now() + interval '90 days' then
    raise exception 'a validade precisa estar entre agora e 90 dias' using errcode = 'invalid_parameter_value';
  end if;

  insert into public.news (unit_id, house_key, title, body, link, published_by, expires_at)
  values (p_unit, p_house, title_clean, body_clean, link_clean, caller, expires)
  returning id into new_id;
  insert into public.audit_log (actor_id, event, target_id) values (caller, 'news_published', new_id);
  return new_id;
end;
$$;

comment on function public.publish_news(uuid, text, text, text, timestamptz, text) is
  'Publica uma novidade: na unidade inteira, o gestor com escopo; numa casa, o líder dela na unidade. Validade de 14 dias por padrão, até 90. Grava news_published com o id, sem o texto (#307, ADR 0022).';

revoke execute on function public.publish_news(uuid, text, text, text, timestamptz, text) from public, anon;
grant execute on function public.publish_news(uuid, text, text, text, timestamptz, text) to authenticated;

-- Idempotente: arquivar de novo não muda nada nem grava de novo.
create or replace function public.archive_news(p_id uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  caller uuid := (select auth.uid());
  unit_path extensions.ltree;
  unit uuid;
  house text;
  was_archived timestamptz;
begin
  if caller is null then
    raise exception 'sem sessão' using errcode = 'insufficient_privilege';
  end if;
  select u.path, n.unit_id, n.house_key, n.archived_at into unit_path, unit, house, was_archived
  from public.news as n join public.units as u on u.id = n.unit_id
  where n.id = p_id
  for update of n;
  if unit_path is null or not app.manages_news(unit_path, unit, house) then
    raise exception 'sem permissão para arquivar esta novidade' using errcode = 'insufficient_privilege';
  end if;
  if was_archived is null then
    update public.news set archived_at = now(), archived_by = caller where id = p_id;
    insert into public.audit_log (actor_id, event, target_id) values (caller, 'news_archived', p_id);
  end if;
end;
$$;

comment on function public.archive_news(uuid) is
  'Arquiva a novidade (some da tela inicial): o gestor com escopo sobre a unidade e, na de casa, o líder dela. Grava news_archived com o id (#307, ADR 0022).';

drop function public.list_managed_news();
create function public.list_managed_news()
returns table (
  id uuid, unit_id uuid, unit_name text, house_key text, title text, published_at timestamptz, expires_at timestamptz
)
language sql
stable
security definer
set search_path = ''
as $$
  select n.id, n.unit_id, u.name, n.house_key, n.title, n.published_at, n.expires_at
  from public.news as n
  join public.units as u on u.id = n.unit_id
  where n.archived_at is null
    and n.expires_at > now()
    and app.manages_news(u.path, n.unit_id, n.house_key)
  order by n.published_at desc, n.id
  limit 50;
$$;

comment on function public.list_managed_news() is
  'Novidades no ar que a pessoa pode arquivar (gestor da unidade ou de cima; líder da casa), as mais novas primeiro (#307, ADR 0022).';

revoke execute on function public.list_managed_news() from public, anon;
grant execute on function public.list_managed_news() to authenticated;

-- ---------------------------------------------------------------------------------------
-- 3. Lidas
-- ---------------------------------------------------------------------------------------
create table public.news_reads (
  profile_id uuid not null references public.profiles (id) on delete cascade,
  news_id uuid not null references public.news (id) on delete cascade,
  read_at timestamptz not null default now(),
  primary key (profile_id, news_id)
);

comment on table public.news_reads is
  'Quem marcou qual novidade como lida (#307, ADR 0022). A pessoa lê só as próprias linhas; grava só `mark_news_read`.';

create index news_reads_news_id_idx on public.news_reads (news_id);

alter table public.news_reads enable row level security;
create policy news_reads_select on public.news_reads
  for select to authenticated
  using (profile_id = (select auth.uid()));

revoke all on public.news_reads from public, anon, authenticated;
grant select on public.news_reads to authenticated;

-- Idempotente. O que a pessoa não vê (de outra casa, arquivado, vencido ou inexistente) responde igual.
create function public.mark_news_read(p_id uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  caller uuid := (select auth.uid());
begin
  if caller is null then
    raise exception 'sem sessão' using errcode = 'insufficient_privilege';
  end if;
  if not exists (
    select 1 from public.news as n
    where n.id = p_id and n.archived_at is null and n.expires_at > now() and app.sees_news(n.unit_id, n.house_key)
  ) then
    raise exception 'news_unavailable' using errcode = 'PT422';
  end if;
  insert into public.news_reads (profile_id, news_id) values (caller, p_id) on conflict do nothing;
end;
$$;

comment on function public.mark_news_read(uuid) is
  'Marca como lida uma novidade que a pessoa vê; idempotente; PT422 news_unavailable para o resto (#307, ADR 0022).';

revoke execute on function public.mark_news_read(uuid) from public, anon;
grant execute on function public.mark_news_read(uuid) to authenticated;

-- Com os direitos de quem chama: a RLS de `news` e de `news_reads` decide o que entra.
create function public.unread_news()
returns table (id uuid, unit_id uuid, title text, body text, link text, published_at timestamptz, expires_at timestamptz)
language sql
stable
security invoker
set search_path = ''
as $$
  select n.id, n.unit_id, n.title, n.body, n.link, n.published_at, n.expires_at
  from public.news as n
  where not exists (select 1 from public.news_reads as r where r.news_id = n.id and r.profile_id = (select auth.uid()))
  order by n.published_at desc, n.id
  limit 5;
$$;

comment on function public.unread_news() is
  'As novidades que a pessoa vê e ainda não marcou como lidas, as mais novas primeiro, até 5 (a área da tela inicial, ADR 0022).';

revoke execute on function public.unread_news() from public, anon;
grant execute on function public.unread_news() to authenticated;

-- ---------------------------------------------------------------------------------------
-- 4. Exportação (LGPD): `export_own_data` passa a incluir as leituras. O resto é a cópia da definição de
-- 20261212210000_pedido_de_troca_de_equipe.sql; os grants de `create or replace` continuam.
-- ---------------------------------------------------------------------------------------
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
    ), '[]'::jsonb),
    'contact_views', coalesce((
      select jsonb_agg(jsonb_build_object(
        'viewer_id', a.actor_id,
        'viewer_name_enc', p.display_name_enc,
        'kind', a.reason,
        'viewed_at', a.created_at
      ) order by a.created_at, a.id)
      from public.audit_log as a
      left join public.profiles as p on p.id = a.actor_id
      where a.target_id = caller
        and a.event = 'contact_viewed'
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
    'team_tasks', coalesce((
      select jsonb_agg(jsonb_build_object(
        'team', u.name, 'mission', t.title, 'title', k.title, 'description', k.description, 'due_on', k.due_on,
        'status', k.status, 'created_at', k.created_at, 'delivered_at', k.delivered_at, 'approved_at', k.approved_at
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
        'title', a.title, 'origin', case when a.house_key is not null then 'house' when u.parent_id is null then 'national' else 'state' end,
        'due_on', a.due_on, 'status', coalesce(r.status, 'todo'), 'refusal_reason', r.refusal_reason,
        'delivered_at', r.delivered_at, 'approved_at', r.approved_at
      ) order by a.created_at, a.id)
      from public.activities as a
      join public.units as u on u.id = a.unit_id
      left join public.activity_responses as r on r.activity_id = a.id and r.profile_id = caller
      where a.assignee_id = caller or r.profile_id = caller
    ), '[]'::jsonb),
    'activities_created', coalesce((
      select jsonb_agg(jsonb_build_object('title', a.title, 'due_on', a.due_on, 'status', a.status, 'created_at', a.created_at)
        order by a.created_at, a.id)
      from public.activities as a
      where a.created_by = caller
    ), '[]'::jsonb),
    'activity_events', coalesce((
      select jsonb_agg(jsonb_build_object(
        'event', e.event, 'actor', coalesce(e.actor_id = caller, false), 'subject', coalesce(e.subject_id = caller, false),
        'old_due_on', e.old_due_on, 'new_due_on', e.new_due_on, 'created_at', e.created_at
      ) order by e.id)
      from public.activity_events as e
      where e.actor_id = caller or e.subject_id = caller
    ), '[]'::jsonb)
  );
end;
$$;
