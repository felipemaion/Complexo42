-- O coordenador de casa da região é também monitor da região (#582, parte do #540).
--
-- O `house_coordinator` numa unidade do tipo `region` (a "incubadora") conta como `monitor` dessa unidade,
-- derivado aqui, sem linha nova em `role_assignments`: o papel vale enquanto a linha do coordenador de casa
-- estiver ativa e a unidade for uma região. Fora disso (estado, raiz nacional) ele continua só com a casa.
-- Monitor não concede papel (`app.can_grant_role` pede manager), então o derivado também não.
--
-- 1. `app.effective_scopes(pessoa)`: os papéis de escopo da pessoa, com o derivado. Fonte única.
-- 2. `app.my_scopes()` lê dela; `has_scope_over`, `has_area_scope_over`, `can_manage_unit` e a RLS seguem.
-- 3. As três leituras diretas de `role_assignments` passam por ela: `member_map`, `lock_coordination` e o
--    gatilho que solta as missões ao revogar (agora também na revogação do coordenador de casa da região).

-- ---------------------------------------------------------------------------------------
-- 1. Os escopos efetivos
-- ---------------------------------------------------------------------------------------
create function app.effective_scopes(p_person uuid)
returns table (assignment_id uuid, unit_id uuid, unit_path extensions.ltree, role text)
language sql
stable
security definer
set search_path = ''
as $$
  select r.id, u.id, u.path,
         case when r.role = 'house_coordinator' then 'monitor' else r.role end
  from public.role_assignments as r
  join public.units as u on u.id = r.unit_id
  join public.unit_types as ty on ty.id = u.type_id
  where r.profile_id = p_person
    and r.revoked_at is null
    and (
      r.role in ('monitor', 'manager', 'spokesperson')
      or (r.role = 'house_coordinator' and ty.key = 'region')
    );
$$;
comment on function app.effective_scopes(uuid) is
  'Papéis de escopo de uma pessoa: monitor, manager e porta-voz, mais monitor da região para o coordenador de casa de uma unidade region (#582). Sem a guarda de membro ativo.';
revoke execute on function app.effective_scopes(uuid) from public, anon, authenticated;

create or replace function app.my_scopes()
returns table (unit_id uuid, unit_path extensions.ltree, role text)
language sql
stable
security definer
set search_path = ''
as $$
  select s.unit_id, s.unit_path, s.role
  from app.effective_scopes((select auth.uid())) as s
  where app.is_active_member();
$$;

-- ---------------------------------------------------------------------------------------
-- 2. Dono de missão: trava a linha de onde vem o papel (a do coordenador de casa, no derivado)
-- ---------------------------------------------------------------------------------------
create or replace function app.lock_coordination(p_team uuid, p_person uuid)
returns boolean
language plpgsql
security definer
set search_path = ''
as $$
begin
  perform 1
  from public.role_assignments as r
  where r.revoked_at is null
    and r.id in (
      select s.assignment_id
      from app.effective_scopes(p_person) as s
      join public.units as team on team.id = p_team
      where s.role in ('monitor', 'manager') and team.path operator(extensions.<@) s.unit_path
    )
  for share of r;
  return found;
end;
$$;

-- ---------------------------------------------------------------------------------------
-- 3. Revogar solta as missões que ficaram sem papel
-- ---------------------------------------------------------------------------------------
create or replace function app.tg_role_assignments_release_missions()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  item record;
begin
  -- O coordenador de casa só dava dono de missão quando a unidade era região.
  if old.role = 'house_coordinator' and not exists (
    select 1 from public.units as u join public.unit_types as ty on ty.id = u.type_id
    where u.id = old.unit_id and ty.key = 'region'
  ) then
    return null;
  end if;
  for item in
    update public.team_missions as t set owner_id = null
    from public.units as team, public.units as scope
    where t.owner_id = old.profile_id and t.status = 'open' and team.id = t.unit_id and scope.id = old.unit_id
      and team.path operator(extensions.<@) scope.path
      and not exists (select 1 from public.unit_members as m
        where m.unit_id = t.unit_id and m.profile_id = old.profile_id and m.left_at is null)
      and not exists (select 1 from app.effective_scopes(old.profile_id) as s
        where s.role in ('monitor', 'manager') and team.path operator(extensions.<@) s.unit_path)
    returning t.id, t.unit_id
  loop
    perform app.log_team_event(item.unit_id, item.id, null, 'mission_owner_changed');
  end loop;
  return null;
end;
$$;

drop trigger role_assignments_release_missions on public.role_assignments;
create trigger role_assignments_release_missions
  after update of revoked_at on public.role_assignments
  for each row when (old.revoked_at is null and new.revoked_at is not null
    and old.role in ('monitor', 'manager', 'house_coordinator'))
  execute function app.tg_role_assignments_release_missions();

-- ---------------------------------------------------------------------------------------
-- 4. A porta do mapa
-- ---------------------------------------------------------------------------------------
create or replace function public.member_map(p_map text)
returns table (area_code integer, band text)
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  day date;
  kind text;
begin
  if coalesce(current_setting('request.method', true), '') in ('GET', 'HEAD') then
    raise exception 'use POST' using errcode = 'insufficient_privilege';
  end if;
  if (select auth.uid()) is null or not app.is_active_member() then
    raise exception 'sem permissão' using errcode = 'insufficient_privilege';
  end if;
  if not exists (
    select 1 from app.my_scopes() as s where s.role in ('monitor', 'manager')
  ) then
    raise exception 'sem permissão' using errcode = 'insufficient_privilege';
  end if;
  if p_map is null or p_map not in ('rmsp', 'sp') then
    raise exception 'mapa inválido' using errcode = 'invalid_parameter_value';
  end if;
  kind := case p_map when 'rmsp' then 'municipality' else 'district' end;
  day := app.member_map_refresh();
  return query
  with areas as (
    select m.code as code from public.municipalities as m where p_map = 'rmsp' and m.metro_region = 'rmsp'
    union all
    select d.code from public.districts as d where p_map = 'sp' and d.municipality_code = 3550308
  ),
  scoped as (
    select u.id from public.units as u where app.has_scope_over(u.path, array['monitor', 'manager'])
  ),
  sums as (
    select c.area_code as code, sum(c.people) as n
    from public.member_map_counts as c
    where c.counted_on = day and c.area_kind = kind and c.unit_id in (select s.id from scoped as s)
    group by c.area_code
  )
  select a.code, app.member_map_band(coalesce(s.n, 0))
  from areas as a left join sums as s on s.code = a.code
  order by a.code;
end;
$$;
