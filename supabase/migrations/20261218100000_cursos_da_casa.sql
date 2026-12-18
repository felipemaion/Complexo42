-- Cursos da casa (#740, ADR 0026). O curso é uma atividade de casa coletiva (ADR 0021) com uma linha de detalhes em
-- `activity_courses`. Os detalhes não têm leitura direta, porque o link da aula online só aparece perto do horário. A
-- abertura (`audience`) entra em `activity_reaches`, e os chamadores que leem linhas de atividade são recriados a partir
-- da última versão de cada um.

-- 1. Detalhes do curso ------------------------------------------------------------------------------

create table public.activity_courses (
  activity_id uuid primary key references public.activities (id) on delete cascade,
  format text not null check (format in ('video', 'online', 'in_person')),
  audience text not null check (audience in ('house', 'unit', 'state', 'national')),
  url text check (url is null or (char_length(url) <= 300 and url ~ '^https://[^[:space:]]+$')),
  place text check (place is null or char_length(place) between 3 and 120),
  starts_at timestamptz,
  ends_at timestamptz,
  updated_at timestamptz not null default now(),
  constraint activity_courses_fields_by_format check (case format
    when 'video' then url is not null and place is null and starts_at is null and ends_at is null
    when 'online' then url is not null and place is null and starts_at is not null and ends_at is not null
    else url is null and place is not null and starts_at is not null and ends_at is not null
  end),
  constraint activity_courses_time_order check (
    ends_at is null or (ends_at > starts_at and ends_at <= starts_at + interval '12 hours'))
);

comment on table public.activity_courses is
  'Detalhes do curso da casa (ADR 0026). Sem leitura direta: o link da aula online sai só pelas funções, na janela.';

alter table public.activity_courses enable row level security;
revoke all on public.activity_courses from public, anon, authenticated;

-- A trilha ganha a edição do curso, sem texto livre (lista recriada da última versão, 20261212180000).
alter table public.activity_events drop constraint activity_events_event_check;
alter table public.activity_events add constraint activity_events_event_check check (event in (
  'activity_created', 'activity_due_changed', 'activity_closed', 'activity_cancelled',
  'response_started', 'response_delivered', 'response_returned', 'response_approved', 'response_refused',
  'course_updated'));

-- 2. Regras do curso (fonte única) --------------------------------------------------------------------

-- Os valores de abertura que o líder pode escolher hoje. Espelhada em `config/` (teste compara). Ampliar para `state`
-- ou `national` pede antes a revisão de privacidade do ADR 0026 §3.
create function app.course_audiences()
returns text[]
language sql
immutable
set search_path = ''
as $$
  select array['house', 'unit'];
$$;

-- Hosts aceitos por tipo. Espelhada em `config/` (teste compara).
create function app.course_link_hosts(p_format text)
returns text[]
language sql
immutable
set search_path = ''
as $$
  select case p_format
    when 'video' then array['youtube.com', 'www.youtube.com', 'm.youtube.com', 'youtu.be']
    when 'online' then array['meet.google.com']
    else array[]::text[]
  end;
$$;

-- Só https, sem espaço, até 300 caracteres e host da lista. Depois do host só vem porta, "/", "?", "#" ou o fim: um "@"
-- (usuário no endereço) ou um sufixo (host parecido) não passam.
create function app.course_link_ok(p_format text, p_url text)
returns boolean
language sql
immutable
set search_path = ''
as $$
  select coalesce(
    char_length(p_url) <= 300 and p_url ~ '^https://[^[:space:]]+$'
      and lower(substring(p_url from '^https://([A-Za-z0-9.-]+)(?::[0-9]+)?(?:[/?#]|$)')) = any (app.course_link_hosts(p_format)),
    false);
$$;

-- Tipo, abertura, link, local e horário coerentes; o prazo contra o início fica no gatilho (§3 abaixo).
create function app.check_course(p_format text, p_audience text, p_url text, p_place text, p_starts timestamptz, p_ends timestamptz)
returns void
language plpgsql
stable
set search_path = ''
as $$
begin
  if p_format is null or p_format not in ('video', 'online', 'in_person')
     or p_audience is null or not (p_audience = any (app.course_audiences()))
     or (p_format in ('video', 'online') and not app.course_link_ok(p_format, p_url))
     or (p_format = 'in_person' and p_url is not null)
     or (p_format = 'in_person' and p_place is null)
     or (p_format <> 'in_person' and p_place is not null)
     or (p_format = 'video' and (p_starts is not null or p_ends is not null))
     or (p_format <> 'video' and (p_starts is null or p_ends is null or p_ends <= p_starts
       or p_ends > p_starts + interval '12 hours')) then
    raise exception 'curso inválido' using errcode = 'invalid_parameter_value';
  end if;
  -- O local segue a regra do título: 3 a 120 caracteres, sem controle nem inversão de direção.
  if p_format = 'in_person' then
    perform app.check_team_text(p_place, null, 0);
  end if;
end;
$$;

-- A abertura do curso; nula na atividade comum.
create function app.course_audience(p_activity uuid)
returns text
language sql
stable
security definer
set search_path = ''
as $$
  select c.audience from public.activity_courses as c where c.activity_id = p_activity;
$$;

-- Obrigatório para quem lê: toda atividade comum (sem abertura) e, no curso, só para quem é da casa de origem, qualquer
-- que seja a abertura (quem respondeu ao aberto e o viu fechar continua optativo).
create function app.course_required(p_house text, p_audience text, p_person uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select p_audience is null or app.open_house_of(p_person) is not distinct from p_house;
$$;

-- O link na janela (ADR 0026 §5): o vídeo sempre; a aula online de 30 min antes do início até 15 min depois do fim;
-- quem edita, sempre. Hora do banco. Toda leitura que devolve curso passa por aqui.
create function app.course_link_visible(p_format text, p_url text, p_starts timestamptz, p_ends timestamptz, p_editor boolean)
returns text
language sql
stable
set search_path = ''
as $$
  select case
    when p_editor or p_format = 'video' then p_url
    when p_format = 'online' and now() between p_starts - interval '30 minutes' and p_ends + interval '15 minutes' then p_url
  end;
$$;

-- 3. Quem recebe, com a abertura ---------------------------------------------------------------------

-- `house` (ou atividade comum): como antes. `unit`: qualquer casa na unidade ou abaixo. `state`: o estado acima da
-- unidade. `national`: todos.
create function app.activity_reaches(p_unit uuid, p_house text, p_assignee uuid, p_person uuid, p_audience text)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select app.is_active_profile(p_person)
    and (p_assignee is null or p_assignee = p_person)
    and (p_house is null or coalesce(p_audience, 'house') <> 'house' or app.open_house_of(p_person) = p_house)
    and case coalesce(p_audience, 'house')
      when 'national' then true
      when 'state' then app.person_under(p_person, coalesce((
        select s.id
        from public.units as u
        join public.units as s on u.path operator(extensions.<@) s.path
        join public.unit_types as t on t.id = s.type_id
        where u.id = p_unit and t.key = 'state'
        limit 1), p_unit))
      else app.person_under(p_person, p_unit)
    end;
$$;

-- A de quatro argumentos continua para quem não lida com curso (atribuir a uma pessoa, listar a casa).
create or replace function app.activity_reaches(p_unit uuid, p_house text, p_assignee uuid, p_person uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select app.activity_reaches(p_unit, p_house, p_assignee, p_person, null::text);
$$;

revoke execute on function app.activity_reaches(uuid, text, uuid, uuid, text), app.course_audiences(), app.course_link_hosts(text),
  app.course_link_ok(text, text), app.check_course(text, text, text, text, timestamptz, timestamptz),
  app.course_link_visible(text, text, timestamptz, timestamptz, boolean) from public, anon;
grant execute on function app.activity_reaches(uuid, text, uuid, uuid, text), app.course_audiences(), app.course_link_hosts(text),
  app.course_link_ok(text, text), app.check_course(text, text, text, text, timestamptz, timestamptz),
  app.course_link_visible(text, text, timestamptz, timestamptz, boolean) to authenticated;
-- De uso interno: só as funções `security definer` acima as chamam (a abertura de qualquer atividade não sai pela API).
revoke execute on function app.course_audience(uuid), app.course_required(text, text, uuid) from public, anon, authenticated;

-- 4. Prazo não fica antes do dia do início, por qualquer caminho (ADR 0026 §2) ---------------------------

create function app.tg_course_due_after_start()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  starts timestamptz;
  due date;
begin
  if tg_table_name = 'activities' then
    select c.starts_at into starts from public.activity_courses as c where c.activity_id = new.id;
    due := new.due_on;
  else
    starts := new.starts_at;
    select a.due_on into due from public.activities as a where a.id = new.activity_id;
  end if;
  if starts is not null and due < (starts at time zone 'America/Sao_Paulo')::date then
    raise exception 'o prazo não pode ficar antes do dia do curso' using errcode = 'invalid_parameter_value';
  end if;
  return new;
end;
$$;

revoke execute on function app.tg_course_due_after_start() from public, anon, authenticated;

create trigger activities_course_due_after_start
  before update of due_on on public.activities
  for each row execute function app.tg_course_due_after_start();

create trigger activity_courses_due_after_start
  before insert or update of starts_at on public.activity_courses
  for each row execute function app.tg_course_due_after_start();


-- Ler (linha a linha): a última versão (20261212180000), com a abertura do curso.
create or replace function app.can_see_activity(p_activity uuid, p_unit uuid, p_house text, p_assignee uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select app.is_active_member() and (
    app.activity_reaches(p_unit, p_house, p_assignee, (select auth.uid()), app.course_audience(p_activity))
    or exists (
      select 1
      from public.units as u
      join app.my_scopes() as s on u.path operator(extensions.<@) s.unit_path
      where u.id = p_unit and s.role in ('monitor', 'manager'))
    or (p_house is not null and exists (
      select 1
      from public.role_assignments as r
      join public.units as ru on ru.id = r.unit_id
      join public.units as u on u.path operator(extensions.<@) ru.path
      where r.profile_id = (select auth.uid()) and r.revoked_at is null and r.role = 'house_coordinator'
        and r.house_key = p_house and u.id = p_unit))
    or exists (select 1 from public.activity_responses as a where a.activity_id = p_activity and a.profile_id = (select auth.uid()))
  );
$$;

-- Responder: a última versão (20261212180000), com a abertura do curso.
create or replace function app.lock_my_activity(p_activity uuid)
returns public.activities
language plpgsql
security definer
set search_path = ''
as $$
declare
  activity public.activities;
begin
  select * into activity from public.activities as a where a.id = p_activity for share;
  if activity.id is null or not coalesce(app.is_active_member(), false)
     or not app.activity_reaches(activity.unit_id, activity.house_key, activity.assignee_id, (select auth.uid()),
       app.course_audience(activity.id)) then
    raise exception 'atividade indisponível' using errcode = 'insufficient_privilege';
  end if;
  if activity.status <> 'open' then
    raise exception 'a atividade está encerrada' using errcode = 'invalid_parameter_value';
  end if;
  return activity;
end;
$$;

-- Ler (em lote): a última versão (20261212230000), com a abertura; o par vira trio (unidade, casa, abertura).
create or replace function app.my_visible_activities()
returns setof uuid
language sql
stable
security definer
set search_path = ''
as $$
  with me as materialized (select (select auth.uid()) as id where app.is_active_member()),
  reached as materialized (
    select d.unit_id, d.house_key, d.audience
    from me, (
      select distinct a.unit_id, a.house_key, c.audience
      from public.activities as a
      left join public.activity_courses as c on c.activity_id = a.id
      where a.assignee_id is null or a.assignee_id = (select auth.uid())) as d
    where app.activity_reaches(d.unit_id, d.house_key, null, me.id, d.audience)),
  scoped as materialized (
    select u.id
    from public.units as u
    where exists (select 1 from app.my_scopes() as s where s.role in ('monitor', 'manager') and u.path operator(extensions.<@) s.unit_path)),
  led as materialized (
    select distinct r.house_key, u.id as unit_id
    from public.role_assignments as r
    join public.units as ru on ru.id = r.unit_id
    join public.units as u on u.path operator(extensions.<@) ru.path
    where r.profile_id = (select auth.uid()) and r.revoked_at is null and r.role = 'house_coordinator')
  select a.id
  from me, public.activities as a
  left join public.activity_courses as c on c.activity_id = a.id
  join reached as x on x.unit_id = a.unit_id and x.house_key is not distinct from a.house_key
    and x.audience is not distinct from c.audience
  where a.assignee_id is null or a.assignee_id = me.id
  union
  select a.id from me, public.activities as a where a.unit_id in (select s.id from scoped as s)
  union
  select a.id from me, public.activities as a join led as l on l.unit_id = a.unit_id and l.house_key = a.house_key
  union
  select r.activity_id from me, public.activity_responses as r where r.profile_id = me.id;
$$;

-- Minhas tarefas: a última versão (20261216700000), com o curso aberto e se ele é obrigatório para quem lê.
drop function public.my_activities();
create function public.my_activities()
returns table (id uuid, title text, description text, due_on date, status text, origin text, individual boolean, response_status text,
  course boolean, required boolean)
language sql
stable
security definer
set search_path = ''
as $$
  select a.id, a.title, a.description, a.due_on, a.status,
    case when a.house_key is not null then 'house' when u.parent_id is null then 'national' when exists (select 1 from public.unit_types as y where y.id = u.type_id and y.key = 'region') then 'region' else 'state' end,
    a.assignee_id is not null, r.status,
    c.activity_id is not null, app.course_required(a.house_key, c.audience, (select auth.uid()))
  from public.activities as a
  join public.units as u on u.id = a.unit_id
  left join public.activity_courses as c on c.activity_id = a.id
  left join public.activity_responses as r on r.activity_id = a.id and r.profile_id = (select auth.uid())
  where (select app.is_active_member())
    and a.status <> 'cancelled'
    and coalesce(r.status, '') <> 'refused'
    and (r.profile_id is not null
      or (a.status = 'open' and app.activity_reaches(a.unit_id, a.house_key, a.assignee_id, (select auth.uid()), c.audience)))
  order by coalesce(r.status, '') = 'approved', a.due_on, a.created_at
  limit 200;
$$;
revoke execute on function public.my_activities() from public, anon;
grant execute on function public.my_activities() to authenticated;

-- Atividades dos membros da equipe: a última versão (20261216720000), com o curso aberto. O curso optativo (de outra
-- casa) não vira pendência para quem conduz a equipe: só aparece depois que o membro responde, com `required` falso.
drop function public.team_member_activities(uuid);
create function public.team_member_activities(p_team uuid)
returns table (profile_id uuid, activity_id uuid, title text, due_on date, origin text, house_key text, response_status text,
  required boolean)
language sql
stable
security definer
set search_path = ''
as $$
  select m.profile_id, a.id, a.title, a.due_on,
    case when a.house_key is not null then 'house' when u.parent_id is null then 'national'
      when exists (select 1 from public.unit_types as y where y.id = u.type_id and y.key = 'region') then 'region' else 'state' end,
    a.house_key, r.status, app.course_required(a.house_key, c.audience, m.profile_id)
  from public.unit_members as m
  join public.units as team on team.id = m.unit_id and team.status = 'active'
  cross join public.activities as a
  join public.units as u on u.id = a.unit_id
  left join public.activity_courses as c on c.activity_id = a.id
  left join public.activity_responses as r on r.activity_id = a.id and r.profile_id = m.profile_id
  where (select app.can_run_team(p_team))
    and m.unit_id = p_team and m.left_at is null and m.profile_id <> (select auth.uid()) and app.is_active_profile(m.profile_id)
    and a.status <> 'cancelled'
    and (r.profile_id is not null or (a.status = 'open' and app.activity_reaches(a.unit_id, a.house_key, a.assignee_id, m.profile_id, c.audience)
      and app.course_required(a.house_key, c.audience, m.profile_id)))
  order by coalesce(r.status, '') = 'approved', a.due_on, a.title
  limit 1000;
$$;
revoke execute on function public.team_member_activities(uuid) from public, anon;
grant execute on function public.team_member_activities(uuid) to authenticated;

-- "Baixar meus dados": a última versão (20261216700000), com os campos do curso.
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
        'delivered_at', r.delivered_at, 'approved_at', r.approved_at, 'course', c.activity_id is not null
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
        'old_due_on', e.old_due_on, 'new_due_on', e.new_due_on, 'created_at', e.created_at
      ) order by e.id)
      from public.activity_events as e
      where e.actor_id = caller or e.subject_id = caller
    ), '[]'::jsonb)
  );
end;
$$;

-- 5. Ler os cursos ("Minha casa") ----------------------------------------------------------------------

-- Os cursos que alcançam quem lê (abertos), os que já respondeu e os que edita. O link passa pela janela, e só sai a
-- quem o curso ainda alcança ou a quem edita.
create function public.house_courses()
returns table (id uuid, unit_id uuid, unit_name text, house_key text, title text, description text, due_on date, status text,
  format text, audience text, url text, place text, starts_at timestamptz, ends_at timestamptz, required boolean,
  response_status text, can_edit boolean)
language sql
stable
security definer
set search_path = ''
as $$
  with me as materialized (select (select auth.uid()) as id where app.is_active_member())
  select a.id, a.unit_id, u.name, a.house_key, a.title, a.description, a.due_on, a.status,
    c.format, c.audience,
    case when x.reaches or x.edits then app.course_link_visible(c.format, c.url, c.starts_at, c.ends_at, x.edits) end,
    c.place, c.starts_at, c.ends_at, x.required, r.status, x.edits
  from me
  cross join public.activity_courses as c
  join public.activities as a on a.id = c.activity_id
  join public.units as u on u.id = a.unit_id
  left join public.activity_responses as r on r.activity_id = a.id and r.profile_id = me.id
  cross join lateral (
    select a.status = 'open' and app.activity_reaches(a.unit_id, a.house_key, null, me.id, c.audience) as reaches,
      app.can_publish_activity(a.unit_id, a.house_key) as edits,
      app.course_required(a.house_key, c.audience, me.id) as required
  ) as x
  where a.status <> 'cancelled' and (x.reaches or x.edits or r.profile_id is not null)
  order by x.required desc, a.status <> 'open', a.due_on, a.created_at
  limit 200;
$$;

revoke execute on function public.house_courses() from public, anon;
grant execute on function public.house_courses() to authenticated;

-- 6. Criar e editar (só o líder da casa de origem, na unidade do papel) ----------------------------------

create function public.create_course(p_unit uuid, p_house text, p_title text, p_description text, p_due date,
  p_format text, p_audience text, p_url text, p_place text, p_starts timestamptz, p_ends timestamptz)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  new_id uuid;
begin
  if p_house is null or not coalesce(app.can_publish_activity(p_unit, p_house), false) then
    raise exception 'sem permissão para criar curso aqui' using errcode = 'insufficient_privilege';
  end if;
  perform app.check_course(p_format, p_audience, btrim(p_url), btrim(p_place), p_starts, p_ends);
  -- A atividade sai pela função de sempre: permissão, texto, unidade, trava do papel e o evento `activity_created`.
  new_id := public.create_activity(p_unit, p_house, null, p_title, p_description, p_due, null);
  insert into public.activity_courses (activity_id, format, audience, url, place, starts_at, ends_at)
  values (new_id, p_format, p_audience, btrim(p_url), btrim(p_place), p_starts, p_ends);
  return new_id;
end;
$$;

-- A ordem das duas escritas evita que o gatilho do prazo compare o valor novo de uma com o antigo da outra: se o início
-- recua (ou deixa de existir), muda o curso primeiro; se avança, muda o prazo primeiro.
create function public.update_course(p_activity uuid, p_title text, p_description text, p_due date,
  p_format text, p_audience text, p_url text, p_place text, p_starts timestamptz, p_ends timestamptz)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  activity public.activities;
  course public.activity_courses;
  course_first boolean;
begin
  select * into activity from public.activities as a where a.id = p_activity for update;
  select * into course from public.activity_courses as c where c.activity_id = p_activity for update;
  if activity.id is null or course.activity_id is null or not coalesce(app.can_publish_activity(activity.unit_id, activity.house_key), false) then
    raise exception 'sem permissão neste curso' using errcode = 'insufficient_privilege';
  end if;
  -- O papel fica travado até o fim: uma revogação concorrente espera.
  perform 1 from public.role_assignments as r
  where r.profile_id = (select auth.uid()) and r.unit_id = activity.unit_id and r.revoked_at is null for share;
  if not app.can_publish_activity(activity.unit_id, activity.house_key) then
    raise exception 'sem permissão neste curso' using errcode = 'insufficient_privilege';
  end if;
  if activity.status <> 'open' then
    raise exception 'o curso está encerrado' using errcode = 'invalid_parameter_value';
  end if;
  perform app.check_team_text(p_title, p_description, 500);
  if p_due is null then
    raise exception 'o curso precisa de prazo' using errcode = 'invalid_parameter_value';
  end if;
  perform app.check_course(p_format, p_audience, btrim(p_url), btrim(p_place), p_starts, p_ends);

  course_first := p_starts is null or (course.starts_at is not null and p_starts <= course.starts_at);
  if course_first then
    update public.activity_courses
    set format = p_format, audience = p_audience, url = btrim(p_url), place = btrim(p_place), starts_at = p_starts,
      ends_at = p_ends, updated_at = now()
    where activity_id = p_activity;
  end if;
  update public.activities set title = btrim(p_title), description = nullif(btrim(p_description), ''), due_on = p_due
  where id = p_activity;
  if not course_first then
    update public.activity_courses
    set format = p_format, audience = p_audience, url = btrim(p_url), place = btrim(p_place), starts_at = p_starts,
      ends_at = p_ends, updated_at = now()
    where activity_id = p_activity;
  end if;

  if p_due <> activity.due_on then
    perform app.log_activity_event(p_activity, activity.unit_id, 'activity_due_changed', null, activity.due_on, p_due);
  end if;
  -- Só quando algo além do prazo mudou: salvar sem mudança não vai à trilha.
  if (btrim(p_title), nullif(btrim(p_description), ''), p_format, p_audience, btrim(p_url), btrim(p_place), p_starts, p_ends)
     is distinct from (activity.title, activity.description, course.format, course.audience, course.url, course.place,
       course.starts_at, course.ends_at) then
    perform app.log_activity_event(p_activity, activity.unit_id, 'course_updated');
  end if;
end;
$$;

revoke execute on function public.create_course(uuid, text, text, text, date, text, text, text, text, timestamptz, timestamptz),
  public.update_course(uuid, text, text, date, text, text, text, text, timestamptz, timestamptz) from public, anon;
grant execute on function public.create_course(uuid, text, text, text, date, text, text, text, text, timestamptz, timestamptz),
  public.update_course(uuid, text, text, date, text, text, text, text, timestamptz, timestamptz) to authenticated;
