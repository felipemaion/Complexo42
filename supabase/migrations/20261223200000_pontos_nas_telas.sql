-- Pontos nas telas (#32, #36, ADR 0006): o padrão do curso passa a 10, a troca do valor vai à trilha das atividades e as
-- leituras das telas devolvem o valor, a medalha e o que quem olha pode fazer. As funções recriadas partem da última versão.

-- 1. Padrões provisórios (até a confirmação do produto): 10 no curso, 0 na atividade. Espelhados em `config/` (teste compara).
create or replace function app.default_activity_points(p_course boolean)
returns integer
language sql
immutable
set search_path = ''
as $$ select case when p_course then 10 else 0 end $$;

-- 2. A troca do valor na trilha -----------------------------------------------------------------------------------------

alter table public.activity_events add column old_points integer, add column new_points integer;
alter table public.activity_events drop constraint activity_events_event_check;
alter table public.activity_events add constraint activity_events_event_check check (event in (
  'activity_created', 'activity_due_changed', 'activity_closed', 'activity_cancelled',
  'response_started', 'response_delivered', 'response_returned', 'response_approved', 'response_refused',
  'course_updated', 'activity_points_changed'));
alter table public.activity_events add constraint activity_events_points_check check (
  num_nonnulls(old_points, new_points) = case when event = 'activity_points_changed' then 2 else 0 end);

create or replace function public.set_activity_points(p_activity uuid, p_points integer)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  activity public.activities;
begin
  activity := app.lock_managed_activity(p_activity);
  perform app.check_activity_points(p_points);
  if activity.status <> 'open' then
    raise exception 'a atividade está encerrada' using errcode = 'invalid_parameter_value';
  end if;
  if exists (select 1 from public.activity_responses as r where r.activity_id = p_activity) then
    raise exception 'com respostas, os pontos ficam fixos' using errcode = 'invalid_parameter_value';
  end if;
  if p_points <> activity.points then
    update public.activities set points = p_points where id = p_activity;
    insert into public.activity_events (activity_id, unit_id, event, actor_id, subject_id, old_points, new_points)
    values (p_activity, activity.unit_id, 'activity_points_changed', (select auth.uid()), activity.assignee_id, activity.points, p_points);
  end if;
end;
$$;

-- O valor ainda pode mudar? A mesma condição de `set_activity_points`, para a tela não oferecer o que o banco recusa.
create function app.activity_points_open(p_activity uuid, p_status text)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select p_status = 'open' and not exists (select 1 from public.activity_responses as r where r.activity_id = p_activity);
$$;
revoke execute on function app.activity_points_open(uuid, text) from public, anon, authenticated;

-- A edição do curso leva o valor na mesma transação.
drop function public.update_course(uuid, text, text, date, text, text, text, text, timestamptz, timestamptz);
create function public.update_course(p_activity uuid, p_title text, p_description text, p_due date,
  p_format text, p_audience text, p_url text, p_place text, p_starts timestamptz, p_ends timestamptz,
  p_points integer default null)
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

  -- Nulo ou igual ao atual: nada muda, então com resposta ainda se edita o resto.
  if p_points <> activity.points then
    perform public.set_activity_points(p_activity, p_points);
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

revoke execute on function public.update_course(uuid, text, text, date, text, text, text, text, timestamptz, timestamptz, integer) from public, anon;
grant execute on function public.update_course(uuid, text, text, date, text, text, text, text, timestamptz, timestamptz, integer) to authenticated;

-- 3. O valor e a medalha nas leituras -------------------------------------------------------------------------------------

drop function public.my_activities();
create function public.my_activities()
returns table (id uuid, title text, description text, due_on date, status text, origin text, individual boolean, response_status text,
  course boolean, required boolean, link_networks text[], points integer, badge_name text)
language sql
stable
security definer
set search_path = ''
as $$
  select a.id, a.title, a.description, a.due_on, a.status,
    case when a.house_key is not null then 'house' when u.parent_id is null then 'national' when exists (select 1 from public.unit_types as y where y.id = u.type_id and y.key = 'region') then 'region' else 'state' end,
    a.assignee_id is not null, r.status,
    c.activity_id is not null, app.course_required(a.house_key, c.audience, (select auth.uid())), l.networks, a.points, b.name
  from public.activities as a
  join public.units as u on u.id = a.unit_id
  left join public.activity_courses as c on c.activity_id = a.id
  left join public.activity_link_checks as l on l.activity_id = a.id
  left join public.badges as b on b.id = a.badge_id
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

drop function public.managed_activities(uuid);
create function public.managed_activities(p_activity uuid default null)
returns table (id uuid, title text, description text, due_on date, status text, origin text, house_key text, unit_name text,
  delivered integer, approved integer, can_manage boolean, points integer, points_editable boolean)
language plpgsql
stable
security definer
set search_path = ''
as $$
#variable_conflict use_column
declare
  me uuid := (select auth.uid());
  root_manager boolean;
  watch_all boolean;
begin
  -- Saída cedo (#639): quem não publica em lugar nenhum não cuida nem aprova nada.
  if not app.is_activity_staff() then
    return;
  end if;
  root_manager := exists (
    select 1 from app.my_scopes() as s join public.units as u on u.id = s.unit_id where u.parent_id is null and s.role = 'manager');
  watch_all := app.watches_everyone();
  return query
  with acts as materialized (select a.* from public.activities as a where p_activity is null or a.id = p_activity),
  combos as materialized (select * from app.my_activity_combos()),
  led as materialized (select * from app.my_led_people()),
  people as materialized (select v as profile_id from app.my_visible_people() as v),
  answers as (
    select r.activity_id, r.status,
      root_manager or c.publishes or (l.profile_id is not null and (a.house_key is null or l.house_key = a.house_key)) as approves,
      watch_all or c.publishes or p.profile_id is not null as sees
    from acts as a
    join combos as c on c.unit_id = a.unit_id and c.house_key is not distinct from a.house_key
    join public.activity_responses as r on r.activity_id = a.id and r.profile_id <> me
    left join led as l on l.profile_id = r.profile_id
    left join people as p on p.profile_id = r.profile_id
  ),
  counts as (
    select x.activity_id,
      (count(*) filter (where x.status = 'delivered' and x.approves))::integer as delivered,
      (count(*) filter (where x.status = 'approved' and x.sees))::integer as approved,
      bool_or(x.approves) as approves
    from answers as x
    group by x.activity_id
  )
  select a.id, a.title, a.description, a.due_on, a.status,
    case when a.house_key is not null then 'house' when u.parent_id is null then 'national' when exists (select 1 from public.unit_types as y where y.id = u.type_id and y.key = 'region') then 'region' else 'state' end,
    a.house_key, u.name, coalesce(n.delivered, 0), coalesce(n.approved, 0), c.manages, a.points,
    c.manages and app.activity_points_open(a.id, a.status)
  from acts as a
  join public.units as u on u.id = a.unit_id
  join combos as c on c.unit_id = a.unit_id and c.house_key is not distinct from a.house_key
  left join counts as n on n.activity_id = a.id
  where c.manages or (a.status <> 'cancelled' and coalesce(n.approves, false))
  order by a.status <> 'open', coalesce(n.delivered, 0) = 0, a.due_on, a.created_at
  limit 200;
end;
$$;

revoke execute on function public.managed_activities(uuid) from public, anon;
grant execute on function public.managed_activities(uuid) to authenticated;

drop function public.house_courses();
create function public.house_courses()
returns table (id uuid, unit_id uuid, unit_name text, house_key text, title text, description text, due_on date, status text,
  format text, audience text, url text, place text, starts_at timestamptz, ends_at timestamptz, required boolean,
  response_status text, can_edit boolean, points integer, badge_name text, points_editable boolean)
language sql
stable
security definer
set search_path = ''
as $$
  with me as materialized (select (select auth.uid()) as id where app.is_active_member())
  select a.id, a.unit_id, u.name, a.house_key, a.title, a.description, a.due_on, a.status,
    c.format, c.audience,
    case when x.reaches or x.edits then app.course_link_visible(c.format, c.url, c.starts_at, c.ends_at, x.edits) end,
    c.place, c.starts_at, c.ends_at, x.required, r.status, x.edits,
    a.points, b.name, x.edits and app.activity_points_open(a.id, a.status)
  from me
  cross join public.activity_courses as c
  join public.activities as a on a.id = c.activity_id
  join public.units as u on u.id = a.unit_id
  left join public.badges as b on b.id = a.badge_id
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

-- 4. O extrato: quanto resta de cada lançamento e o que quem olha alcança ----------------------------------------------------

drop function public.person_points(uuid, bigint, integer);
create function public.person_points(p_person uuid, p_before bigint default null, p_limit integer default 50)
returns table (id bigint, points integer, reason text, elective boolean, house_key text, title text, adjusts_id bigint,
  adjustment_reason text, can_adjust boolean, created_at timestamptz, remaining integer)
language sql
stable
security definer
set search_path = ''
as $$
  select l.id, l.points, l.reason, l.elective, l.house_key, a.title, l.adjusts_id, l.adjustment_reason,
    l.reason <> 'adjustment' and x.adjustable, l.created_at,
    case when l.reason <> 'adjustment' then
      (l.points + coalesce((select sum(j.points) from public.points_ledger as j where j.adjusts_id = l.id), 0))::integer end
  from public.points_ledger as l
  cross join lateral (select app.can_adjust_points(l.profile_id, l.unit_id) as adjustable) as x
  left join public.activities as a on a.id = l.activity_id
  where l.profile_id = p_person
    and (p_before is null or l.id < p_before)
    and ((select app.can_see_points(p_person)) or x.adjustable or app.leads_points(l.house_key, l.unit_id))
  order by l.id desc
  limit least(greatest(coalesce(p_limit, 50), 1), 200);
$$;

revoke execute on function public.person_points(uuid, bigint, integer) from public, anon;
grant execute on function public.person_points(uuid, bigint, integer) to authenticated;

-- `own` (a própria pessoa), `full` (monitor ou gestor nomeado acima dela), `partial` (só alguns lançamentos: os da casa que
-- lidera ou os que pode corrigir) ou nulo, a mesma resposta para "não existe" e "não pode". Só conforto: cada leitura confere.
create function public.points_access(p_person uuid)
returns text
language sql
stable
security definer
set search_path = ''
as $$
  select case
    when not app.is_active_member() then null
    when p_person = (select auth.uid()) then 'own'
    when app.can_see_points(p_person) then 'full'
    when exists (select 1 from public.points_ledger as l
      where l.profile_id = p_person and (app.leads_points(l.house_key, l.unit_id) or app.can_adjust_points(l.profile_id, l.unit_id))) then 'partial'
  end;
$$;

revoke execute on function public.points_access(uuid) from public, anon;
grant execute on function public.points_access(uuid) to authenticated;

-- 5. O limite da medalha por pontos (#36) aparece na tela dela; `badges` libera a leitura coluna a coluna ---------------------
grant select (rule_params) on public.badges to authenticated;
