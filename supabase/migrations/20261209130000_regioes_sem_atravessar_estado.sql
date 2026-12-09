-- Regiões não atravessam estado (#528, revisão do #531).
--
-- 1. Decisão sobre equipe mista: além de cobrir algum integrante, a região tem de ser do estado da equipe. Sem isso, uma
--    integrante que se mudou para outro estado tornava a região de lá uma decisão válida.
-- 2. `app.team_accepts`: a equipe de região ainda sem áreas só aceita gente do estado da região.
-- 3. `add_team_members` e `remove_team_member` tomam a trava compartilhada do estado da pessoa, a mesma da gravação da
--    cobertura: não abrem nem fecham vínculo no meio de uma movimentação em lote. Tomam-na antes de travar a equipe, a
--    mesma ordem da gravação (trava do estado, depois a equipe), para não haver deadlock.
-- As funções são as vigentes (20261209120000), copiadas, com só essas mudanças.

create or replace function app.team_accepts(p_team uuid, p_profile uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select coalesce((
    select case
             when r.parent_id is null then true
             when r.state_code is not null then p.state_code = r.state_code
             when exists (select 1 from public.unit_coverage as c where c.unit_id = r.id)
               then app.covering_unit(p.municipality_code, p.district_code) is not distinct from r.id
             else p.state_code = (select s.state_code from public.units as s where s.id = r.parent_id)
           end
    from public.units as t
    join public.units as r on r.id = t.parent_id
    cross join public.profiles as p
    where t.id = p_team and p.id = p_profile), false);
$$;

create or replace function public.add_team_members(p_team uuid, p_profiles uuid[], p_max integer default null)
returns table (profile_id uuid, added boolean)
language plpgsql
security definer
set search_path = ''
as $$
#variable_conflict use_column
declare
  caller uuid := (select auth.uid());
  pid uuid;
  current_unit uuid;
  open_count integer;
  cap integer := app.team_max_members();
begin
  if caller is null or p_team is null or not app.is_active_member() or not app.can_manage_unit(p_team) then
    raise exception 'sem permissão para mexer nesta equipe' using errcode = 'insufficient_privilege';
  end if;
  -- Espera a gravação da cobertura dos estados das pessoas, se houver uma em curso (#528). Vem ANTES de travar a equipe:
  -- a gravação segura a exclusiva e atualiza a equipe (`move_team`); na ordem inversa, as duas se esperariam (40P01).
  -- Em ordem crescente; as compartilhadas não conflitam entre si.
  perform pg_advisory_xact_lock_shared(hashtext('region_coverage:' || x.state_code))
  from (select distinct p.state_code from public.profiles as p where p.id = any (p_profiles) order by 1) as x;
  -- Trava a equipe ANTES de conferir se está ativa: sem isso, um `archive_team` concorrente passa entre a checagem e a trava.
  perform 1 from public.units as u where u.id = p_team for update;
  if not exists (
    select 1 from public.units as u join public.unit_types as t on t.id = u.type_id
    where u.id = p_team and t.is_team and u.status = 'active'
  ) then
    raise exception 'equipe inválida' using errcode = 'invalid_parameter_value';
  end if;
  if p_profiles is null or cardinality(p_profiles) > 200 or (p_max is not null and p_max < 1) then
    raise exception 'lista de pessoas inválida' using errcode = 'invalid_parameter_value';
  end if;

  for pid in select distinct x from unnest(p_profiles) as x where x is not null order by x loop
    profile_id := pid;
    added := false;
    perform 1 from public.profiles as p where p.id = pid for update;

    if pid <> caller and app.can_view_profile(pid) and app.team_accepts(p_team, pid) then
      current_unit := null;
      select m.unit_id into current_unit
      from public.unit_members as m
      where m.profile_id = pid and m.left_at is null;

      if current_unit = p_team then
        added := true;
      elsif current_unit is null or app.can_manage_unit(current_unit) then
        select count(*) into open_count from public.unit_members as m where m.unit_id = p_team and m.left_at is null;
        if open_count < least(coalesce(p_max, cap), cap) then
          update public.unit_members as m set left_at = now(), left_reason = 'moved' where m.profile_id = pid and m.left_at is null;
          insert into public.unit_members (unit_id, profile_id) values (p_team, pid);
          insert into public.audit_log (actor_id, event, target_id, from_unit_id, to_unit_id)
          values (caller, 'member_moved', pid, current_unit, p_team);
          added := true;
        end if;
      end if;
    end if;
    return next;
  end loop;
end;
$$;

create or replace function public.remove_team_member(p_team uuid, p_profile uuid)
returns boolean
language plpgsql
security definer
set search_path = ''
as $$
declare
  caller uuid := (select auth.uid());
  state_unit uuid;
begin
  if caller is null or p_team is null or p_profile is null or not app.is_active_member() or not app.can_manage_unit(p_team) then
    raise exception 'sem permissão para mexer nesta equipe' using errcode = 'insufficient_privilege';
  end if;
  -- Espera a gravação da cobertura do estado da pessoa, se houver uma em curso (#528), antes de travar a equipe (ver
  -- `add_team_members`).
  perform pg_advisory_xact_lock_shared(hashtext('region_coverage:' || p.state_code))
  from public.profiles as p where p.id = p_profile;
  perform 1 from public.units as u where u.id = p_team for update;
  if not exists (
    select 1 from public.units as u join public.unit_types as t on t.id = u.type_id
    where u.id = p_team and t.is_team and u.status = 'active'
  ) then
    raise exception 'equipe inválida' using errcode = 'invalid_parameter_value';
  end if;
  perform 1 from public.profiles as p where p.id = p_profile for update;
  if not exists (select 1 from public.unit_members as m where m.unit_id = p_team and m.profile_id = p_profile and m.left_at is null) then
    return false;
  end if;
  update public.unit_members as m set left_at = now(), left_reason = 'removed' where m.unit_id = p_team and m.profile_id = p_profile and m.left_at is null;
  -- Volta para a unidade da sua área: a região que a cobre, ou o estado (#528).
  select coalesce(app.covering_unit(p.municipality_code, p.district_code), u.id) into state_unit
  from public.profiles as p
  left join public.units as u on u.state_code = p.state_code and u.status = 'active'
  where p.id = p_profile;
  if state_unit is not null then
    insert into public.unit_members (unit_id, profile_id) values (state_unit, p_profile);
  end if;
  insert into public.audit_log (actor_id, event, target_id, from_unit_id, to_unit_id)
  values (caller, 'member_moved', p_profile, p_team, state_unit);
  return true;
end;
$$;

create or replace function app.apply_region_coverage(
  p_region uuid, p_municipalities integer[], p_districts integer[], p_team_decisions jsonb, p_dry_run boolean
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  caller uuid := (select auth.uid());
  state_unit uuid := (select u.parent_id from public.units as u where u.id = p_region);
  region_uf char(2) := (select u.state_code from public.units as u
                        where u.id = (select r.parent_id from public.units as r where r.id = p_region));
  mixed_before uuid[];
  handled uuid[] := '{}';
  is_changed boolean;
  lost record;
  team record;
  decision uuid;
  members_moved integer := 0;
  teams_moved integer := 0;
  moved integer;
  pending integer := 0;
  mixed jsonb := '[]';
begin
  select coalesce(array_agg(r.team_id), '{}') into mixed_before
  from app.regional_team_targets(state_unit) as r where cardinality(r.targets) > 1;

  -- 3.1 A cobertura (só se a lista mudou).
  is_changed := exists (
      select 1 from public.unit_coverage as c
      where c.unit_id = p_region
        and not ((c.district_code is null and c.municipality_code = any (p_municipalities))
              or (c.district_code is not null and c.district_code = any (p_districts))))
    or exists (
      select 1 from unnest(p_municipalities) as a (code)
      where not exists (select 1 from public.unit_coverage as c
                        where c.unit_id = p_region and c.district_code is null and c.municipality_code = a.code))
    or exists (
      select 1 from unnest(p_districts) as a (code)
      where not exists (select 1 from public.unit_coverage as c
                        where c.unit_id = p_region and c.district_code = a.code));

  if is_changed then
    for lost in
      select c.unit_id, count(*)::integer as areas
      from public.unit_coverage as c
      where c.unit_id <> p_region
        and ((c.district_code is null and c.municipality_code = any (p_municipalities))
          or (c.district_code is not null and c.district_code = any (p_districts)))
      group by c.unit_id
    loop
      insert into public.audit_log (actor_id, event, from_unit_id, to_unit_id, item_count)
      values (caller, 'region_coverage_changed', lost.unit_id, p_region, lost.areas);
    end loop;

    delete from public.unit_coverage as c
    where (c.unit_id = p_region
           and not ((c.district_code is null and c.municipality_code = any (p_municipalities))
                 or (c.district_code is not null and c.district_code = any (p_districts))))
       or (c.unit_id <> p_region
           and ((c.district_code is null and c.municipality_code = any (p_municipalities))
             or (c.district_code is not null and c.district_code = any (p_districts))));

    insert into public.unit_coverage (unit_id, municipality_code)
    select p_region, a.code
    from (select distinct unnest(p_municipalities) as code) as a
    where not exists (select 1 from public.unit_coverage as c
                      where c.unit_id = p_region and c.district_code is null and c.municipality_code = a.code);

    insert into public.unit_coverage (unit_id, municipality_code, district_code)
    select p_region, d.municipality_code, d.code
    from public.districts as d
    where d.code = any (p_districts)
      and not exists (select 1 from public.unit_coverage as c where c.unit_id = p_region and c.district_code = d.code);

    insert into public.audit_log (actor_id, event, to_unit_id, item_count)
    values (caller, 'region_coverage_changed', p_region,
            (select count(*)::integer from public.unit_coverage as c where c.unit_id = p_region));
  end if;

  -- 3.2 As equipes regionais do estado.
  for team in select * from app.regional_team_targets(state_unit) loop
    handled := handled || team.team_id;
    decision := (p_team_decisions ->> team.team_id::text)::uuid;

    if decision is not null then
      -- Decisão só para equipe mista, e só para o estado ou uma região DO ESTADO que cobre algum integrante (senão esvaziaria
      -- a equipe, ou a levaria para outro estado quando uma integrante se mudou).
      if cardinality(team.targets) < 2
         or not (decision = state_unit
                 or (decision = any (team.targets) and app.coverage_state_of(decision) is not distinct from region_uf)) then
        raise exception 'team_decision_invalid' using errcode = 'PT422';
      end if;
      if decision <> team.parent_id then
        perform app.move_team(team.team_id, team.parent_id, decision, caller);
        teams_moved := teams_moved + 1;
      end if;
      if decision <> state_unit then
        with leaving as (
          select m.id as link_id, m.profile_id,
                 coalesce(app.covering_unit(p.municipality_code, p.district_code), state_unit) as to_unit
          from public.unit_members as m
          join public.profiles as p on p.id = m.profile_id
          where m.unit_id = team.team_id and m.left_at is null
        ), closed as (
          update public.unit_members as x set left_at = now(), left_reason = 'moved'
          from leaving as l where x.id = l.link_id and l.to_unit <> decision
          returning l.profile_id, l.to_unit
        ), opened as (
          insert into public.unit_members (unit_id, profile_id) select c.to_unit, c.profile_id from closed as c
          returning profile_id
        ), logged as (
          insert into public.audit_log (actor_id, event, target_id, from_unit_id, to_unit_id)
          select caller, 'member_moved', c.profile_id, team.team_id, c.to_unit from closed as c
          returning 1
        )
        select count(*)::integer into moved from logged;
        members_moved := members_moved + moved;
      end if;
      mixed := mixed || jsonb_build_object('team', team.team_id, 'decision_required', false, 'decided', decision);
    elsif cardinality(team.targets) = 1 then
      if team.targets[1] <> team.parent_id then
        perform app.move_team(team.team_id, team.parent_id, team.targets[1], caller);
        teams_moved := teams_moved + 1;
      end if;
    else
      mixed := mixed || jsonb_build_object('team', team.team_id,
                                           'decision_required', not (team.team_id = any (mixed_before)));
      if not (team.team_id = any (mixed_before)) then
        pending := pending + 1;
      end if;
    end if;
  end loop;

  if exists (select 1 from jsonb_object_keys(p_team_decisions) as k where not (k::uuid = any (handled))) then
    raise exception 'team_decision_invalid' using errcode = 'PT422';
  end if;
  if pending > 0 and not p_dry_run then
    raise exception 'mixed_team_decision_required' using errcode = 'PT409';
  end if;

  -- 3.3 Quem está no estado ou numa região vai para a unidade da sua área.
  with moving as (
    select m.id as link_id, m.profile_id, m.unit_id as from_unit,
           coalesce(cd.unit_id, cm.unit_id, state_unit) as to_unit
    from public.unit_members as m
    join public.units as u on u.id = m.unit_id
    join public.unit_types as t on t.id = u.type_id
    join public.profiles as p on p.id = m.profile_id and p.state_code = region_uf
    left join public.unit_coverage as cd on cd.district_code = p.district_code
    left join public.unit_coverage as cm on cm.municipality_code = p.municipality_code and cm.district_code is null
    where m.left_at is null
      and (u.id = state_unit or (u.parent_id = state_unit and not t.is_team))
  ), closed as (
    update public.unit_members as x set left_at = now(), left_reason = 'moved'
    from moving as v where x.id = v.link_id and v.to_unit <> v.from_unit
    returning v.profile_id, v.from_unit, v.to_unit
  ), opened as (
    insert into public.unit_members (unit_id, profile_id) select c.to_unit, c.profile_id from closed as c
    returning profile_id
  ), logged as (
    insert into public.audit_log (actor_id, event, target_id, from_unit_id, to_unit_id)
    select caller, 'member_moved', c.profile_id, c.from_unit, c.to_unit from closed as c
    returning 1
  )
  select count(*)::integer into moved from logged;
  members_moved := members_moved + moved;

  return jsonb_build_object(
    'areas', (select count(*) from public.unit_coverage as c where c.unit_id = p_region),
    'members_moved', members_moved,
    'teams_moved', teams_moved,
    'mixed_teams', mixed);
end;
$$;
