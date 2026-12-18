-- Conferência manual de foto e @ pelos links das redes (#742, ADR 0027). A atividade da casa pede os links de algumas
-- redes; a pessoa os manda cifrados e só entrega com todos; quem confirma (líder da casa ou gestor nacional) os lê, com
-- registro e o limite do ADR 0010; devolve com motivo de lista fechada; os links somem na aprovação, no encerramento e
-- no cancelamento. Nada é buscado nem processado no servidor.

-- 1. Listas espelhadas da config ---------------------------------------------------------------------------------

-- As chaves das redes (`instance.linkChecks.networks`) e os motivos da devolução (`instance.linkChecks.returnReasons`).
-- Um teste compara com a config.
create function app.link_check_networks()
returns text[]
language sql
immutable
set search_path = ''
as $$ select array['youtube', 'instagram', 'tiktok', 'kwai', 'x'] $$;

create function app.link_return_reasons()
returns text[]
language sql
immutable
set search_path = ''
as $$ select array['photo_differs', 'handle_differs', 'link_broken', 'other'] $$;

-- Sem repetição (o CHECK não aceita subconsulta).
create function app.no_repeats(p_values text[])
returns boolean
language sql
immutable
set search_path = ''
as $$ select cardinality(p_values) = (select count(distinct v) from unnest(p_values) as v) $$;

-- 2. Tabelas ---------------------------------------------------------------------------------------------------

create table public.activity_link_checks (
  activity_id uuid primary key references public.activities (id) on delete cascade,
  networks text[] not null,
  updated_at timestamptz not null default now(),
  constraint activity_link_checks_networks check (
    cardinality(networks) between 1 and 5
    and networks <@ app.link_check_networks()
    and app.no_repeats(networks))
);
comment on table public.activity_link_checks is
  'A atividade da casa pede os links destas redes (ADR 0027 §1). Sem leitura direta: só pelas funções.';

create table public.activity_response_links (
  activity_id uuid not null,
  profile_id uuid not null,
  network text not null check (network = any (app.link_check_networks())),
  -- O link do perfil na rede, cifrado com o contexto `activity_id:profile_id:network` (ADR 0003 e 0027 §2).
  url_enc text not null constraint activity_response_links_url_enc_format check (app.is_encrypted_value(url_enc, 2048)),
  updated_at timestamptz not null default now(),
  primary key (activity_id, profile_id, network),
  constraint activity_response_links_response_fk foreign key (activity_id, profile_id)
    references public.activity_responses (activity_id, profile_id) on delete cascade
);
comment on table public.activity_response_links is
  'Os links das redes que a pessoa mandou (ADR 0027 §2). Dado pessoal cifrado; some na aprovação, no encerramento, no '
  'cancelamento e com a resposta. Sem leitura direta: só pelas funções.';

alter table public.activity_link_checks enable row level security;
alter table public.activity_response_links enable row level security;
revoke all on public.activity_link_checks, public.activity_response_links from public, anon, authenticated;

-- O motivo da devolução: na resposta (a pessoa vê) e no evento (a trilha). Lista fechada, sem texto livre.
alter table public.activity_responses add column return_reason text
  check (return_reason is null or return_reason = any (app.link_return_reasons()));
alter table public.activity_responses add constraint activity_responses_return_reason_only_doing
  check (return_reason is null or status = 'doing');
alter table public.activity_events add column reason text
  check (reason is null or (event = 'response_returned' and reason = any (app.link_return_reasons())));

-- A leitura dos links vai ao `audit_log` (ADR 0027 §4, como `contact_viewed` no ADR 0010), com a atividade.
alter table public.audit_log add column activity_id uuid;
alter table public.audit_log add constraint audit_log_activity_only_for_links
  check ((event = 'activity_links_viewed') = (activity_id is not null));
-- A lista de eventos parte da versão mais recente (20261216730000).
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
  'activity_links_viewed'
));

-- 3. Regras nas tabelas ------------------------------------------------------------------------------------------

-- Curso e pedido de links não convivem na mesma atividade (ADR 0027 §1), nos dois sentidos.
create function app.tg_course_xor_link_check()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if (tg_table_name = 'activity_courses' and exists (select 1 from public.activity_link_checks as l where l.activity_id = new.activity_id))
     or (tg_table_name = 'activity_link_checks' and exists (select 1 from public.activity_courses as c where c.activity_id = new.activity_id)) then
    raise exception 'curso não pede links das redes' using errcode = 'invalid_parameter_value';
  end if;
  return new;
end;
$$;
create trigger activity_courses_xor_link_check before insert on public.activity_courses
  for each row execute function app.tg_course_xor_link_check();
create trigger activity_link_checks_xor_course before insert on public.activity_link_checks
  for each row execute function app.tg_course_xor_link_check();

-- Entregar exige um link por rede pedida; sair de "fazendo" limpa o motivo da devolução (ADR 0027 §3 e §4).
create function app.tg_response_links_on_delivery()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  wanted text[];
begin
  if new.status = 'delivered' and old.status is distinct from 'delivered' then
    select l.networks into wanted from public.activity_link_checks as l where l.activity_id = new.activity_id;
    if wanted is not null and exists (
      select 1 from unnest(wanted) as w(network)
      where not exists (
        select 1 from public.activity_response_links as r
        where r.activity_id = new.activity_id and r.profile_id = new.profile_id and r.network = w.network)) then
      raise exception 'mande o link de cada rede pedida antes de entregar' using errcode = 'invalid_parameter_value';
    end if;
  end if;
  if new.status <> 'doing' then
    new.return_reason := null;
  end if;
  return new;
end;
$$;
create trigger activity_responses_links_on_delivery before update of status on public.activity_responses
  for each row execute function app.tg_response_links_on_delivery();

-- Guarda mínima (ADR 0027 §5): na aprovação somem os links da resposta; no encerramento e no cancelamento, os da
-- atividade inteira.
create function app.tg_response_links_on_approval()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  delete from public.activity_response_links where activity_id = new.activity_id and profile_id = new.profile_id;
  return null;
end;
$$;
create trigger activity_responses_links_on_approval after update of status on public.activity_responses
  for each row when (new.status = 'approved' and old.status is distinct from 'approved')
  execute function app.tg_response_links_on_approval();

create function app.tg_activity_links_on_close()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  delete from public.activity_response_links where activity_id = new.id;
  return null;
end;
$$;
create trigger activities_links_on_close after update of status on public.activities
  for each row when (new.status in ('closed', 'cancelled') and old.status = 'open')
  execute function app.tg_activity_links_on_close();

revoke execute on function app.tg_course_xor_link_check(), app.tg_response_links_on_delivery(), app.tg_response_links_on_approval(),
  app.tg_activity_links_on_close(), app.no_repeats(text[]) from public, anon, authenticated;

-- 4. O pedido ----------------------------------------------------------------------------------------------------

-- O líder que cuida da atividade da casa pede (ou deixa de pedir, com nulo ou vazio) os links de algumas redes. As redes
-- ficam fixas depois da primeira resposta (ADR 0027 §1).
create function public.set_activity_link_check(p_activity uuid, p_networks text[])
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  activity public.activities;
begin
  -- A trava `for update` da atividade espera o `for share` de quem começa (`lock_my_activity`): a conferência de
  -- respostas abaixo não corre com a primeira resposta.
  activity := app.lock_managed_activity(p_activity);
  if activity.house_key is null or activity.status <> 'open' then
    raise exception 'só a atividade aberta de uma casa pede links' using errcode = 'invalid_parameter_value';
  end if;
  if exists (select 1 from public.activity_courses as c where c.activity_id = p_activity) then
    raise exception 'curso não pede links das redes' using errcode = 'invalid_parameter_value';
  end if;
  if exists (select 1 from public.activity_responses as r where r.activity_id = p_activity) then
    raise exception 'com respostas, as redes ficam fixas' using errcode = 'invalid_parameter_value';
  end if;
  if coalesce(cardinality(p_networks), 0) = 0 then
    delete from public.activity_link_checks where activity_id = p_activity;
    return;
  end if;
  if array_position(p_networks, null) is not null or not (p_networks <@ app.link_check_networks()) or not app.no_repeats(p_networks) then
    raise exception 'redes inválidas' using errcode = 'invalid_parameter_value';
  end if;
  insert into public.activity_link_checks (activity_id, networks) values (p_activity, p_networks)
  on conflict (activity_id) do update set networks = excluded.networks, updated_at = now();
end;
$$;

-- As redes pedidas, a quem a atividade alcança ou a quem cuida dela. Nulo: não pede links.
create function public.activity_link_networks(p_activity uuid)
returns text[]
language sql
stable
security definer
set search_path = ''
as $$
  select l.networks from public.activity_link_checks as l
  join public.activities as a on a.id = l.activity_id
  where l.activity_id = p_activity
    and (app.can_see_activity(a.id, a.unit_id, a.house_key, a.assignee_id) or app.can_manage_activity_by_id(a.id));
$$;

-- 5. A pessoa manda os links --------------------------------------------------------------------------------------

-- Grava ou troca os links da própria pessoa, já cifrados pelo servidor, só com a resposta em "fazendo". O objeto é
-- `{rede: url_enc}`; uma rede ausente fica como estava.
create function public.set_activity_links(p_activity uuid, p_links jsonb)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  caller uuid := (select auth.uid());
  wanted text[];
  item record;
begin
  perform app.lock_my_activity(p_activity);
  select l.networks into wanted from public.activity_link_checks as l where l.activity_id = p_activity;
  if wanted is null then
    raise exception 'esta atividade não pede links' using errcode = 'invalid_parameter_value';
  end if;
  perform 1 from public.activity_responses as r
  where r.activity_id = p_activity and r.profile_id = caller and r.status = 'doing' for update;
  if not found then
    raise exception 'comece a atividade antes de mandar os links' using errcode = 'invalid_parameter_value';
  end if;
  if p_links is null or jsonb_typeof(p_links) <> 'object' or p_links = '{}'::jsonb then
    raise exception 'links inválidos' using errcode = 'invalid_parameter_value';
  end if;
  for item in select key, value from jsonb_each(p_links) loop
    if not (item.key = any (wanted)) or jsonb_typeof(item.value) <> 'string'
       or not app.is_encrypted_value(item.value #>> '{}', 2048) then
      raise exception 'links inválidos' using errcode = 'invalid_parameter_value';
    end if;
    insert into public.activity_response_links (activity_id, profile_id, network, url_enc)
    values (p_activity, caller, item.key, item.value #>> '{}')
    on conflict (activity_id, profile_id, network) do update set url_enc = excluded.url_enc, updated_at = now();
  end loop;
end;
$$;

-- O que a pessoa vê na própria atividade: as redes pedidas, o motivo da última devolução e os links que mandou.
create function public.my_activity_links(p_activity uuid)
returns jsonb
language sql
stable
security definer
set search_path = ''
as $$
  select jsonb_build_object(
    'networks', l.networks,
    'return_reason', (select r.return_reason from public.activity_responses as r
                      where r.activity_id = p_activity and r.profile_id = (select auth.uid())),
    'links', coalesce((select jsonb_agg(jsonb_build_object('network', x.network, 'url_enc', x.url_enc) order by x.network)
                       from public.activity_response_links as x
                       where x.activity_id = p_activity and x.profile_id = (select auth.uid())), '[]'::jsonb))
  from public.activity_link_checks as l
  join public.activities as a on a.id = l.activity_id
  where l.activity_id = p_activity and app.can_see_activity(a.id, a.unit_id, a.house_key, a.assignee_id);
$$;

-- 6. Quem confirma lê os links -------------------------------------------------------------------------------------

-- A própria pessoa, ou quem pode confirmar a resposta (`app.can_approve_response`: o líder da casa ou o gestor
-- nacional, nunca a própria pessoa). A leitura de outra pessoa vai ao `audit_log` e conta no limite de 60 pessoas
-- distintas por hora, somada a `contact_viewed` (ADR 0010; ADR 0027 §4).
create function public.activity_response_links_for(p_activity uuid, p_person uuid)
returns table (network text, url_enc text)
language plpgsql
security definer
set search_path = ''
as $$
#variable_conflict use_column
declare
  caller uuid := (select auth.uid());
  activity public.activities;
  max_people_per_hour constant integer := 60;
begin
  select * into activity from public.activities as a where a.id = p_activity;
  if caller is null or activity.id is null or p_person is null
     or (p_person <> caller and not coalesce(app.can_approve_response(activity.unit_id, activity.house_key, p_person), false)) then
    raise exception 'sem permissão para ver estes links' using errcode = 'insufficient_privilege';
  end if;
  if p_person <> caller then
    perform pg_advisory_xact_lock(hashtextextended('view_contact:' || caller::text, 0));
    if not exists (
      select 1 from public.audit_log as a
      where a.actor_id = caller and a.event in ('contact_viewed', 'activity_links_viewed') and a.target_id = p_person
        and a.created_at > now() - interval '1 hour'
    ) and (
      select count(distinct a.target_id) from public.audit_log as a
      where a.actor_id = caller and a.event in ('contact_viewed', 'activity_links_viewed')
        and a.created_at > now() - interval '1 hour'
    ) >= max_people_per_hour then
      raise exception 'limite de pessoas vistas por hora atingido' using errcode = 'program_limit_exceeded';
    end if;
    if exists (select 1 from public.activity_response_links as l where l.activity_id = p_activity and l.profile_id = p_person)
       and not exists (
         select 1 from public.audit_log as a
         where a.actor_id = caller and a.event = 'activity_links_viewed' and a.target_id = p_person
           and a.activity_id = p_activity and a.created_at > now() - interval '10 minutes') then
      insert into public.audit_log (actor_id, event, target_id, activity_id) values (caller, 'activity_links_viewed', p_person, p_activity);
    end if;
  end if;
  return query
    select l.network, l.url_enc from public.activity_response_links as l
    where l.activity_id = p_activity and l.profile_id = p_person
    order by array_position(app.link_check_networks(), l.network);
end;
$$;

-- 7. Devolver com motivo -------------------------------------------------------------------------------------------

-- Parte da versão de 20261212180000 (a única), com o motivo da lista fechada na resposta e no evento. Sem motivo,
-- devolve como antes.
create function public.return_activity_response(p_activity uuid, p_person uuid, p_reason text)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  activity public.activities;
begin
  select * into activity from public.activities as a where a.id = p_activity for share;
  if activity.id is null or not coalesce(app.can_approve_response(activity.unit_id, activity.house_key, p_person), false) then
    raise exception 'sem permissão para devolver' using errcode = 'insufficient_privilege';
  end if;
  if p_reason is not null and not (p_reason = any (app.link_return_reasons())) then
    raise exception 'motivo inválido' using errcode = 'invalid_parameter_value';
  end if;
  -- Devolver numa atividade encerrada deixaria a pessoa sem como entregar de novo.
  if activity.status <> 'open' then
    raise exception 'a atividade está encerrada' using errcode = 'invalid_parameter_value';
  end if;
  update public.activity_responses set status = 'doing', delivered_at = null, return_reason = p_reason, updated_at = now()
  where activity_id = p_activity and profile_id = p_person and status = 'delivered';
  if not found then
    raise exception 'não há entrega para devolver' using errcode = 'invalid_parameter_value';
  end if;
  insert into public.activity_events (activity_id, unit_id, event, actor_id, subject_id, reason)
  values (p_activity, activity.unit_id, 'response_returned', (select auth.uid()), p_person, p_reason);
end;
$$;

create or replace function public.return_activity_response(p_activity uuid, p_person uuid)
returns void
language sql
security definer
set search_path = ''
as $$ select public.return_activity_response(p_activity, p_person, null) $$;

revoke execute on function public.set_activity_link_check(uuid, text[]), public.activity_link_networks(uuid),
  public.set_activity_links(uuid, jsonb), public.my_activity_links(uuid), public.activity_response_links_for(uuid, uuid),
  public.return_activity_response(uuid, uuid, text) from public, anon;
revoke execute on function app.link_check_networks(), app.link_return_reasons() from public, anon, authenticated;
grant execute on function public.set_activity_link_check(uuid, text[]), public.activity_link_networks(uuid),
  public.set_activity_links(uuid, jsonb), public.my_activity_links(uuid), public.activity_response_links_for(uuid, uuid),
  public.return_activity_response(uuid, uuid, text) to authenticated;

-- 7. Baixar meus dados: parte da versão mais recente (20261218100000), com os links e os motivos.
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

-- 8. O mesmo limite e a mesma transparência do ADR 0010, nos dois sentidos (revisão do #751) --------------------

-- `view_contact` parte da única versão (20261119210000): as duas contagens do limite de 60 pessoas por hora passam a
-- somar `activity_links_viewed`. O registro de 10 minutos continua só do próprio evento.
create or replace function public.view_contact(p_target uuid, p_kind text)
returns text
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  caller uuid := (select auth.uid());
  max_people_per_hour constant integer := 60;
  result text;
begin
  if caller is null then
    raise exception 'sessão obrigatória' using errcode = 'insufficient_privilege';
  end if;
  if p_kind is null or p_kind not in ('whatsapp', 'social', 'email') then
    raise exception 'tipo de contato inválido' using errcode = 'invalid_parameter_value';
  end if;
  if p_target is null or not app.can_view_contact(p_target, p_kind) then
    raise exception 'sem permissão para ver este contato' using errcode = 'insufficient_privilege';
  end if;

  if p_target <> caller then
    perform pg_advisory_xact_lock(hashtextextended('view_contact:' || caller::text, 0));
    if not exists (
      select 1 from public.audit_log as a
      where a.actor_id = caller
        and a.event in ('contact_viewed', 'activity_links_viewed')
        and a.target_id = p_target
        and a.created_at > now() - interval '1 hour'
    ) and (
      select count(distinct a.target_id) from public.audit_log as a
      where a.actor_id = caller
        and a.event in ('contact_viewed', 'activity_links_viewed')
        and a.created_at > now() - interval '1 hour'
    ) >= max_people_per_hour then
      raise exception 'limite de contatos vistos por hora atingido'
        using errcode = 'program_limit_exceeded';
    end if;
  end if;

  if p_kind = 'whatsapp' then
    select c.whatsapp_enc into result from public.profile_contacts as c where c.profile_id = p_target;
  elsif p_kind = 'social' then
    select c.social_links_enc into result from public.profile_contacts as c where c.profile_id = p_target;
  else
    select u.email::text into result from auth.users as u where u.id = p_target;
  end if;

  if result is not null
     and p_target <> caller
     and not exists (
       select 1 from public.audit_log as a
       where a.actor_id = caller
         and a.event = 'contact_viewed'
         and a.target_id = p_target
         and a.reason = p_kind
         and a.created_at > now() - interval '10 minutes'
     ) then
    insert into public.audit_log (actor_id, event, target_id, reason)
    values (caller, 'contact_viewed', p_target, p_kind);
  end if;
  return result;
end;
$$;

-- Quem acessou o meu contato, agora também quem leu os links das minhas redes numa atividade (tipo `activity_links`).
-- Parte da única versão (20261119210000).
create or replace function public.list_contact_views()
returns table (viewer_id uuid, viewer_name_enc text, kind text, viewed_at timestamptz)
language sql
stable
security definer
set search_path = ''
as $$
  select a.actor_id, p.display_name_enc, case when a.event = 'activity_links_viewed' then 'activity_links' else a.reason end,
    a.created_at
  from public.audit_log as a
  left join public.profiles as p on p.id = a.actor_id
  where a.target_id = (select auth.uid())
    and a.event in ('contact_viewed', 'activity_links_viewed')
  order by a.created_at desc, a.id desc
  limit 200;
$$;
