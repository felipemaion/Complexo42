-- Desempenho das leituras de atividades (#639, #633). A regra não muda: as políticas e as duas leituras de quem cuida
-- passam a calcular o escopo de quem chama UMA vez por consulta, em vez de chamar uma função por linha.
-- `can_see_activity` e `can_see_response` ficam como a regra linha a linha, e o pgTAP `atividades_equivalencia` confere
-- que as duas formas dão o mesmo resultado (o padrão de `can_view_profile` e `visible_profile_ids`, #414).

-- Publica ou aprova em algum lugar? Gestor de estado ou da Nacional, ou coordenador de casa. Sem olhar o status da
-- unidade: o coordenador de uma unidade arquivada continua aprovando, então a tela também o deixa entrar.
create function app.is_activity_staff()
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select app.is_active_member() and (
    exists (
      select 1 from public.role_assignments as r
      where r.profile_id = (select auth.uid()) and r.revoked_at is null and r.role = 'house_coordinator')
    or exists (
      select 1
      from app.my_scopes() as s
      join public.units as u on u.id = s.unit_id
      join public.unit_types as t on t.id = u.type_id
      where s.role = 'manager' and t.key in ('national', 'state')));
$$;

create function public.activity_staff()
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select app.is_activity_staff();
$$;

-- As atividades que a pessoa lê (a regra de `can_see_activity`). "Quem recebe" continua em `activity_reaches`, chamada uma
-- vez por par (unidade, casa), não por linha.
create function app.my_visible_activities()
returns setof uuid
language sql
stable
security definer
set search_path = ''
as $$
  with me as materialized (select (select auth.uid()) as id where app.is_active_member()),
  reached as materialized (
    select d.unit_id, d.house_key
    from me, (select distinct unit_id, house_key from public.activities where assignee_id is null or assignee_id = (select auth.uid())) as d
    where app.activity_reaches(d.unit_id, d.house_key, null, me.id)),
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
  join reached as x on x.unit_id = a.unit_id and x.house_key is not distinct from a.house_key
  where a.assignee_id is null or a.assignee_id = me.id
  union
  select a.id from me, public.activities as a where a.unit_id in (select s.id from scoped as s)
  union
  select a.id from me, public.activities as a join led as l on l.unit_id = a.unit_id and l.house_key = a.house_key
  union
  select r.activity_id from me, public.activity_responses as r where r.profile_id = me.id;
$$;

-- Os pares (unidade, casa) das atividades e o que a pessoa faz em cada um, pelas mesmas funções da escrita.
create function app.my_activity_combos()
returns table (unit_id uuid, house_key text, publishes boolean, manages boolean)
language sql
stable
security definer
set search_path = ''
as $$
  select d.unit_id, d.house_key, app.can_publish_activity(d.unit_id, d.house_key), app.can_manage_activity(d.unit_id, d.house_key)
  from (select distinct unit_id, house_key from public.activities) as d
  where app.is_activity_staff();
$$;

-- As pessoas das casas que a pessoa coordena (`leads_person` em conjunto). Uma casa aberta por pessoa: uma linha cada.
create function app.my_led_people()
returns table (profile_id uuid, house_key text)
language sql
stable
security definer
set search_path = ''
as $$
  select distinct h.profile_id, h.house_key
  from public.role_assignments as r
  join public.units as u on u.id = r.unit_id
  join public.house_members as h on h.house_key = r.house_key and h.left_at is null and h.accepted_at is not null
  where app.is_active_member() and r.profile_id = (select auth.uid()) and r.revoked_at is null and r.role = 'house_coordinator'
    and (u.parent_id is null or exists (
      select 1
      from public.unit_members as m
      join public.units as mu on mu.id = m.unit_id
      where m.profile_id = h.profile_id and m.left_at is null and mu.path operator(extensions.<@) u.path));
$$;

-- Monitor ou gestor da raiz lê as respostas de todos; nas outras unidades, as de quem é membro abaixo.
create function app.watches_everyone()
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (
    select 1 from app.my_scopes() as s join public.units as u on u.id = s.unit_id
    where u.parent_id is null and s.role in ('monitor', 'manager'));
$$;

-- As pessoas cujas respostas a pessoa lê por coordenar a casa delas ou por monitorar a unidade delas.
create function app.my_visible_people()
returns setof uuid
language sql
stable
security definer
set search_path = ''
as $$
  select l.profile_id from app.my_led_people() as l
  union
  select m.profile_id
  from app.my_scopes() as s
  join public.units as u on u.path operator(extensions.<@) s.unit_path
  join public.unit_members as m on m.unit_id = u.id and m.left_at is null
  where s.role in ('monitor', 'manager');
$$;

create function app.my_published_activities()
returns setof uuid
language sql
stable
security definer
set search_path = ''
as $$
  select a.id
  from app.my_activity_combos() as c
  join public.activities as a on a.unit_id = c.unit_id and a.house_key is not distinct from c.house_key
  where c.publishes;
$$;

create function app.my_managed_activity_ids()
returns setof uuid
language sql
stable
security definer
set search_path = ''
as $$
  select a.id
  from app.my_activity_combos() as c
  join public.activities as a on a.unit_id = c.unit_id and a.house_key is not distinct from c.house_key
  where c.manages;
$$;

drop policy activities_select on public.activities;
create policy activities_select on public.activities for select to authenticated
  using (id in (select app.my_visible_activities()));

drop policy activity_responses_select on public.activity_responses;
create policy activity_responses_select on public.activity_responses for select to authenticated
  using (
    (select app.is_active_member())
    and (profile_id = (select auth.uid())
      or (select app.watches_everyone())
      or activity_id in (select app.my_published_activities())
      or profile_id in (select app.my_visible_people()))
  );

drop policy activity_events_select on public.activity_events;
create policy activity_events_select on public.activity_events for select to authenticated
  using (
    (select app.is_active_member())
    and (actor_id = (select auth.uid()) or subject_id = (select auth.uid()) or activity_id in (select app.my_managed_activity_ids()))
  );

create or replace function public.managed_activities(p_activity uuid default null)
returns table (id uuid, title text, description text, due_on date, status text, origin text, house_key text, unit_name text,
  delivered integer, approved integer, can_manage boolean)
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
    case when a.house_key is not null then 'house' when u.parent_id is null then 'national' else 'state' end,
    a.house_key, u.name, coalesce(n.delivered, 0), coalesce(n.approved, 0), c.manages
  from acts as a
  join public.units as u on u.id = a.unit_id
  join combos as c on c.unit_id = a.unit_id and c.house_key is not distinct from a.house_key
  left join counts as n on n.activity_id = a.id
  where c.manages or (a.status <> 'cancelled' and coalesce(n.approves, false))
  order by a.status <> 'open', coalesce(n.delivered, 0) = 0, a.due_on, a.created_at
  limit 200;
end;
$$;

create or replace function public.activity_queue(p_activity uuid)
returns table (profile_id uuid, display_name_enc text, status text, refusal_reason text, delivered_at timestamptz,
  approved_at timestamptz, can_approve boolean, can_return boolean)
language plpgsql
stable
security definer
set search_path = ''
as $$
#variable_conflict use_column
declare
  me uuid := (select auth.uid());
  activity public.activities;
  root_manager boolean;
  watch_all boolean;
  publishes boolean;
begin
  -- Saída cedo (#639). Além de quem publica, o monitor e o gestor de região também leem a fila (sem aprovar).
  if not (app.is_activity_staff() or exists (select 1 from app.my_scopes() as s where s.role in ('monitor', 'manager'))) then
    return;
  end if;
  select * into activity from public.activities as a where a.id = p_activity;
  if activity.id is null then
    return;
  end if;
  root_manager := exists (
    select 1 from app.my_scopes() as s join public.units as u on u.id = s.unit_id where u.parent_id is null and s.role = 'manager');
  watch_all := app.watches_everyone();
  publishes := app.can_publish_activity(activity.unit_id, activity.house_key);
  return query
  with led as materialized (select * from app.my_led_people()),
  people as materialized (select v as profile_id from app.my_visible_people() as v)
  select r.profile_id, p.display_name_enc, r.status, r.refusal_reason, r.delivered_at, r.approved_at,
    k.ok and activity.status <> 'cancelled', k.ok and activity.status = 'open'
  from public.activity_responses as r
  join public.profiles as p on p.id = r.profile_id
  left join led as l on l.profile_id = r.profile_id
  left join people as s on s.profile_id = r.profile_id
  cross join lateral (
    select r.status = 'delivered'
      and (root_manager or publishes or (l.profile_id is not null and (activity.house_key is null or l.house_key = activity.house_key))) as ok
  ) as k
  where r.activity_id = activity.id and r.profile_id <> me and (watch_all or publishes or s.profile_id is not null)
  order by r.status <> 'delivered', r.updated_at
  limit 500;
end;
$$;

revoke execute on function app.is_activity_staff(), app.my_visible_activities(), app.my_activity_combos(), app.my_led_people(),
  app.watches_everyone(), app.my_visible_people(), app.my_published_activities(), app.my_managed_activity_ids(),
  public.activity_staff() from public, anon;
grant execute on function app.is_activity_staff(), app.my_visible_activities(), app.my_activity_combos(), app.my_led_people(),
  app.watches_everyone(), app.my_visible_people(), app.my_published_activities(), app.my_managed_activity_ids(),
  public.activity_staff() to authenticated;
