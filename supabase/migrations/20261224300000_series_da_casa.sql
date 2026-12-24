-- Séries da casa (#605, ADR 0029 §1 a §3 e §5). A série é da pessoa no vínculo de casa: trocar de casa abre outro
-- vínculo, que começa na primeira série. A única tabela é a dos eventos; a série atual é a do último.
--
-- 1. Quem muda: o líder da casa da pessoa, numa unidade que a alcança, ou o gestor da Nacional; nunca a própria.
--    O motivo é de lista fechada. Com ciclo em andamento, rebaixar e sair da primeira série valem; subir das outras, não.
--    O líder de casa tem série como qualquer membro: quem a muda é um líder da mesma casa em nível acima ou a Nacional.
-- 2. Quem vê: a própria pessoa e quem pode mudar. Monitor, colegas e outras casas não, nem pelo audit_log.
--
-- As chaves espelham `series` da `config/` (tests/series-config.test.ts compara).
--
-- Erros: C8101 há ciclo em andamento.

create function app.series_levels()
returns text[]
language sql
immutable
set search_path = ''
as $$
  select array['d', 'c', 'b', 'a'];
$$;

create function app.series_houses()
returns text[]
language sql
immutable
set search_path = ''
as $$
  select array['atenas'];
$$;

create function app.series_reasons()
returns text[]
language sql
immutable
set search_path = ''
as $$
  select array['trail_done', 'direct_entry', 'criteria_met', 'missed_deliveries', 'missed_module', 'other'];
$$;

create table public.series_events (
  id bigint generated always as identity primary key,
  house_member_id uuid not null references public.house_members (id) on delete cascade,
  from_level text not null check (from_level = any (app.series_levels())),
  to_level text not null check (to_level = any (app.series_levels())),
  reason text not null check (reason = any (app.series_reasons())),
  actor_id uuid,
  created_at timestamptz not null default now(),
  constraint series_events_level_changes check (from_level <> to_level)
);

comment on table public.series_events is
  'Mudanças de série no vínculo de casa (ADR 0029). A série atual é o to_level do último; sem evento, a primeira. Só por função.';

create index series_events_house_member_idx on public.series_events (house_member_id, id desc);

alter table public.series_events enable row level security;
revoke all on public.series_events from public, anon, authenticated;

create function app.series_of(p_house_member uuid)
returns text
language sql
stable
security definer
set search_path = ''
as $$
  select coalesce(
    (select e.to_level from public.series_events as e where e.house_member_id = p_house_member order by e.id desc limit 1),
    (app.series_levels())[1]);
$$;

create function app.can_manage_series(p_person uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select app.is_active_member() and p_person is not null and p_person <> (select auth.uid())
    -- Sem o aceite da versão vigente do termo, a pessoa não tem dado de série gravado nem lido por outro.
    and app.is_member_profile(p_person)
    and (app.manages_root() or (
      app.leads_person(p_person, null)
      -- A série de quem lidera a casa: só um líder da mesma casa em nível acima (ou a Nacional), nunca um do mesmo nível.
      and not exists (
        select 1
        from public.role_assignments as t
        join public.units as tu on tu.id = t.unit_id
        where t.profile_id = p_person and t.revoked_at is null and t.role = 'house_coordinator'
          and t.house_key = app.open_house_of(p_person)
          and not exists (
            select 1
            from public.role_assignments as c
            join public.units as cu on cu.id = c.unit_id
            where c.profile_id = (select auth.uid()) and c.revoked_at is null and c.role = 'house_coordinator'
              and c.house_key = t.house_key and tu.path operator(extensions.<@) cu.path and tu.path operator(extensions.<>) cu.path))));
$$;

revoke execute on function app.series_levels(), app.series_houses(), app.series_reasons() from public, anon, authenticated;
revoke execute on function app.series_of(uuid) from public, anon, authenticated;
revoke execute on function app.can_manage_series(uuid) from public, anon;
grant execute on function app.can_manage_series(uuid) to authenticated;

-- ---------------------------------------------------------------------------------------
-- Mudar a série
-- ---------------------------------------------------------------------------------------
-- A mudança de série leva a casa (versão anterior: #702).
alter table public.audit_log
  drop constraint audit_log_house_key_by_event,
  add constraint audit_log_house_key_by_event check (
    case
      when event = 'house_accepted' then house_key is not null and target_id = actor_id
      when event in ('house_changed', 'house_ended', 'series_changed')
        then house_key is not null and target_id is not null and actor_id is not null
      else house_key is null
    end
  ) not valid;

-- O motivo da mudança é de lista fechada (versão anterior: 20261223250000).
alter table public.audit_log drop constraint audit_log_reason_by_event;
alter table public.audit_log add constraint audit_log_reason_by_event check (
  case
    when event in ('access_granted', 'access_blocked') then coalesce(reason in ('manual', 'import'), false)
    when event = 'house_accepted' then coalesce(reason in ('self', 'questionnaire'), false)
    when event = 'house_changed' then coalesce(reason in ('self', 'coordination'), false)
    when event = 'contact_viewed' then coalesce(reason in ('whatsapp', 'social', 'email'), false)
    when event = 'member_blocked' then reason is null or reason in ('impersonation', 'conduct', 'other')
    when event = 'allowlist_imported' then reason is null or reason = 'manual'
    when event = 'contact_revoked' then coalesce(reason in ('owner', 'left_team', 'team_archived'), false)
    when event = 'cycle_window_set' then coalesce(reason in ('registration:auto', 'registration:open', 'registration:closed',
                                                         'swap:auto', 'swap:open', 'swap:closed'), false)
    when event = 'cycle_dates_changed' then reason is null or reason ~ (
      '^start:(\d{4}-\d{2}-\d{2}|-)>(\d{4}-\d{2}-\d{2}|-);end:(\d{4}-\d{2}-\d{2}|-)>(\d{4}-\d{2}-\d{2}|-)$')
    when event = 'reported_conversation_opened' then coalesce(reason in ('harassment', 'threat', 'spam', 'other'), false)
    when event = 'message_report_resolved' then coalesce(reason in ('action_taken', 'dismissed'), false)
    when event = 'badge_not_granted' then coalesce(reason = 'publisher_cannot_grant', false)
    when event = 'points_adjusted' then coalesce(reason in ('error', 'fraud', 'duplicate'), false)
    when event = 'relocation_requested' then
      coalesce(reason in ('house_balance', 'team_size', 'proximity', 'person_asked', 'other'), false)
    when event = 'series_changed' then coalesce(reason in ('trail_done', 'direct_entry', 'criteria_met', 'missed_deliveries',
      'missed_module', 'other'), false)
    else reason is null
  end
);

alter table public.audit_log drop constraint audit_log_event_check;
alter table public.audit_log add constraint audit_log_event_check check (event in (
  'contact_viewed', 'role_granted', 'role_revoked', 'member_moved', 'logo_approved',
  'export', 'badge_granted', 'badge_revoked', 'submission_approved',
  'submission_rejected', 'points_adjusted', 'account_deleted',
  'allowlist_imported', 'access_granted', 'access_blocked', 'data_exported',
  'house_accepted', 'questionnaire_consented', 'consent_accepted',
  'member_blocked', 'member_unblocked',
  'house_analysis_requested', 'house_analysis_resolved',
  'questionnaire_access_granted', 'questionnaire_access_revoked',
  'questionnaire_result_viewed', 'house_changed',
  'house_window_opened', 'house_window_closed',
  'skill_suggestion_decided', 'skill_reactivated',
  'skills_searched',
  'skill_created', 'skill_renamed', 'skill_moved', 'skill_deactivated', 'skill_merged', 'skill_group_renamed',
  'members_attached_to_state',
  'news_published', 'news_archived',
  'academy_approved', 'academy_refused',
  'people_searched_by_name', 'people_searched_by_email',
  'badge_created', 'badge_image_changed',
  'cohort_candidates_read',
  'region_coverage_changed', 'team_moved',
  'region_created',
  'contact_requested', 'contact_granted', 'contact_refused', 'contact_revoked',
  'cycle_created', 'cycle_started', 'cycle_closed', 'cycle_reopened', 'cycle_dates_changed', 'cycle_window_set',
  'team_swap_requested', 'team_swap_cancelled', 'team_swap_approved', 'team_swap_moved', 'team_swap_refused',
  'team_swap_expired', 'team_swap_closed',
  'reported_conversation_opened', 'message_report_resolved',
  -- `house_ended` é da #702 (20261216600000): repetido aqui para esta lista, posterior, não o apagar.
  'house_ended', 'badge_not_granted',
  -- #742: leitura dos links das redes de uma resposta (ADR 0027 §4).
  'activity_links_viewed', 'member_relocated',
  -- #753: o pedido de remanejamento.
  'relocation_requested', 'relocation_request_approved', 'relocation_request_refused', 'relocation_request_cancelled',
  'relocation_request_expired', 'relocation_request_closed',
  -- #701: quem esperava só o cadastro abrir entrou (só a quantidade).
  'registration_released',
  -- #605: mudança de série.
  'series_changed'
));

create function public.set_series(p_person uuid, p_level text, p_reason text)
returns void
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  link record;
  current_level text;
  from_at integer;
  to_at integer;
  allowed boolean;
begin
  if not app.can_manage_series(p_person) then
    raise exception 'sem permissão' using errcode = 'insufficient_privilege';
  end if;

  select h.id, h.house_key into link
  from public.house_members as h
  where h.profile_id = p_person and h.left_at is null and h.accepted_at is not null
  for update;
  if link.id is null or not link.house_key = any (app.series_houses()) then
    raise exception 'pessoa sem casa com séries' using errcode = 'invalid_parameter_value';
  end if;

  current_level := app.series_of(link.id);
  from_at := array_position(app.series_levels(), current_level);
  to_at := array_position(app.series_levels(), p_level);
  allowed := coalesce(case
    when to_at = from_at then false
    when to_at < from_at then p_reason in ('missed_deliveries', 'missed_module', 'other')
    when from_at = 1 and to_at = 2 then p_reason = 'trail_done'
    -- Ingresso direto: só para quem nunca saiu da primeira série neste vínculo (quem foi rebaixado volta pela C).
    when from_at = 1 and to_at = 3 then p_reason = 'direct_entry'
      and not exists (select 1 from public.series_events as e where e.house_member_id = link.id)
    when from_at > 1 and to_at = from_at + 1 then p_reason = 'criteria_met'
    else false
  end, false);
  if not allowed then
    raise exception 'mudança de série inválida' using errcode = 'invalid_parameter_value';
  end if;

  -- Rebaixar vale a qualquer momento, e sair da primeira série também, porque ela é fora do ciclo. Subir de C, B ou A, só
  -- entre ciclos (decisão de 24/12).
  if from_at > 1 and to_at > from_at and exists (select 1 from public.cycles as c where c.status = 'running') then
    raise exception 'há um ciclo em andamento' using errcode = 'C8101';
  end if;

  insert into public.series_events (house_member_id, from_level, to_level, reason, actor_id)
  values (link.id, current_level, p_level, p_reason, (select auth.uid()));

  insert into public.audit_log (actor_id, event, target_id, house_key, reason)
  values ((select auth.uid()), 'series_changed', p_person, link.house_key, p_reason);
end;
$$;

comment on function public.set_series(uuid, text, text) is
  'Muda a série de p_person (ADR 0029 §2): só o líder da casa dela ou o gestor da Nacional, nunca a própria; audita.';

revoke execute on function public.set_series(uuid, text, text) from public, anon;
grant execute on function public.set_series(uuid, text, text) to authenticated;

-- ---------------------------------------------------------------------------------------
-- Ler
-- ---------------------------------------------------------------------------------------
-- A própria série; nenhuma linha sem casa aceita ou em casa sem séries.
create function public.my_series()
returns table (level text)
language sql
stable
security definer
set search_path = ''
as $$
  select app.series_of(h.id)
  from public.house_members as h
  where app.is_active_member()
    and h.profile_id = (select auth.uid()) and h.left_at is null and h.accepted_at is not null
    and h.house_key = any (app.series_houses());
$$;

-- Na lista da casa (`house_members_in` já recorta por papel e território), a série das pessoas que o leitor pode mudar, e a dele mesmo.
create function public.house_series_in(p_house text, p_unit uuid)
returns table (profile_id uuid, level text, can_change boolean)
language sql
stable
security definer
set search_path = ''
as $$
  select m.profile_id, app.series_of(h.id), app.can_manage_series(m.profile_id)
  from public.house_members_in(p_house, p_unit) as m
  join public.house_members as h on h.profile_id = m.profile_id and h.left_at is null and h.accepted_at is not null
  where p_house = any (app.series_houses())
    and (m.profile_id = (select auth.uid()) or app.can_manage_series(m.profile_id));
$$;

revoke execute on function public.my_series() from public, anon;
grant execute on function public.my_series() to authenticated;
revoke execute on function public.house_series_in(text, uuid) from public, anon;
grant execute on function public.house_series_in(text, uuid) to authenticated;

-- ---------------------------------------------------------------------------------------
-- audit_log: `series_changed` só para a própria pessoa e quem pode mudar (20261223260000 é a versão anterior)
-- ---------------------------------------------------------------------------------------
create or replace function app.can_read_audit(event text, target uuid, actor uuid default null, house text default null)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select (
      app.is_onboarding_member()
      and (
        (event in ('house_accepted', 'questionnaire_consented') and actor is not null and actor = (select auth.uid()))
        or (event in ('house_changed', 'house_ended') and target = (select auth.uid()))
      )
    )
    or (
      app.is_active_member()
      and (
        (event = 'allowlist_imported' and app.manages_root())
        or (event in ('house_window_opened', 'house_window_closed') and app.manages_root())
        -- Denúncias de mensagem (ADR 0023): só a nacional, e nunca quem foi denunciado.
        or (event in ('reported_conversation_opened', 'message_report_resolved') and app.manages_root()
            and not app.message_report_about_caller(target))
        or (event in ('cycle_created', 'cycle_started', 'cycle_closed', 'cycle_reopened', 'cycle_dates_changed',
                      'cycle_window_set', 'registration_released') and app.manages_root())
        or (event in ('house_analysis_requested', 'house_analysis_resolved') and app.manages_root())
        -- Série (ADR 0029 §3): a própria pessoa e quem pode mudar. Monitor e gestor de estado ou região, não.
        or (event = 'series_changed' and (target = (select auth.uid()) or app.can_manage_series(target)))
        or (
          event in ('house_analysis_requested', 'house_analysis_resolved')
          and target is not null
          and app.has_questionnaire_delegation_over(target)
        )
        or (event in ('questionnaire_access_granted', 'questionnaire_access_revoked', 'questionnaire_result_viewed') and app.manages_root())
        or (
          target is not null
          and event not in ('house_analysis_requested', 'house_analysis_resolved',
                            'questionnaire_access_granted', 'questionnaire_access_revoked',
                            'questionnaire_result_viewed',
                            -- Pedido de contato (#534): a coordenação não sabe quem pediu, liberou ou recusou.
                            'contact_requested', 'contact_granted', 'contact_refused', 'contact_revoked',
                            'reported_conversation_opened', 'message_report_resolved', 'series_changed')
          and app.follows_member(target)
        )
        or (
          event = 'house_accepted'
          and target is not null
          and house is not null
          and house = app.open_house_of(target)
          and app.is_house_coordinator_of((select auth.uid()), target)
        )
      )
    );
$$;

-- ---------------------------------------------------------------------------------------
-- Exportação: a de 20261223700000 mais `series`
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
        'kind', case when a.event = 'activity_links_viewed' then 'activity_links' else a.reason end,
        'viewed_at', a.created_at
      ) order by a.created_at, a.id)
      from public.audit_log as a
      left join public.profiles as p on p.id = a.actor_id
      where a.target_id = caller
        and a.event in ('contact_viewed', 'activity_links_viewed')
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

notify pgrst, 'reload schema';
