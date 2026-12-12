-- Região ainda não desenhada (#528): o primeiro Salvar de uma região esvaziava as outras regiões do estado sem área.
-- As equipes delas subiam para o estado (e não voltavam) e as pessoas diretas também subiam.
--
-- Uma região sem nenhuma linha em `unit_coverage` é "não desenhada". Na realocação de `app.apply_region_coverage`:
-- 1. Equipe sob região não desenhada: quem não é coberto conta como da própria região da equipe (não do estado), então
--    ela só se move se algum integrante for coberto por outra região (todos cobertos pela mesma: muda). Todos
--    descobertos: fica. Parte coberta: equipe mista; as opções são o estado, a própria região e as que cobrem. Escolher
--    o estado ou a própria região não tira ninguém da equipe.
-- 2. Pessoa direto numa região não desenhada vai para `coalesce(cobertura, unidade atual)`, não para o estado.
-- 3. `targets[]` (opções da prévia) e `region_members` seguem a mesma regra. A prévia (`p_dry_run`) usa a mesma função.

create function app.region_is_drawn(p_region uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (select 1 from public.unit_coverage as c where c.unit_id = p_region);
$$;
comment on function app.region_is_drawn(uuid) is
  'A região já tem alguma área em unit_coverage. Sem área, ela não perde equipes nem pessoas para o estado (#528).';
revoke execute on function app.region_is_drawn(uuid) from public, anon, authenticated;

-- Quem não é coberto por região conta como do estado, ou da própria região da equipe quando ela não está desenhada.
create or replace function app.regional_team_targets(p_state uuid)
returns table (team_id uuid, parent_id uuid, targets uuid[])
language sql
stable
security definer
set search_path = ''
as $$
  select u.id, u.parent_id,
         array_agg(distinct coalesce(app.covering_unit(p.municipality_code, p.district_code),
                                     case when app.region_is_drawn(u.parent_id) then p_state else u.parent_id end))
  from public.units as u
  join public.unit_types as t on t.id = u.type_id and t.is_team
  join public.units as r on r.id = u.parent_id and r.parent_id = p_state
  join public.unit_members as m on m.unit_id = u.id and m.left_at is null
  join public.profiles as p on p.id = m.profile_id
  where u.status = 'active'
  group by u.id, u.parent_id;
$$;
revoke execute on function app.regional_team_targets(uuid) from public, anon, authenticated;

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
  options jsonb;
  members_moved integer := 0;
  teams_moved integer := 0;
  moved integer;
  pending integer := 0;
  mixed jsonb := '[]';
  fallback uuid;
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
    -- As decisões válidas, com a mesma regra da checagem abaixo: o estado ou uma região DO ESTADO que cobre integrante.
    -- Quem não é coberto conta como do estado, ou da própria região quando ela não está desenhada. O estado continua
    -- opção nos dois casos (a equipe sobe e ninguém sai); na região não desenhada, ficar nela também é opção.
    fallback := case when app.region_is_drawn(team.parent_id) then state_unit else team.parent_id end;
    options := to_jsonb(array(
      select distinct x from unnest(array[state_unit, fallback] || team.targets) as x
      where x = state_unit or x = fallback or app.coverage_state_of(x) is not distinct from region_uf
      order by 1));

    if decision is not null then
      -- Decisão só para equipe mista, e só para o estado ou uma região DO ESTADO que cobre algum integrante (senão esvaziaria
      -- a equipe, ou a levaria para outro estado quando uma integrante se mudou).
      if cardinality(team.targets) < 2
         or not (decision = state_unit or decision = fallback
                 or (decision = any (team.targets) and app.coverage_state_of(decision) is not distinct from region_uf)) then
        raise exception 'team_decision_invalid' using errcode = 'PT422';
      end if;
      if decision <> team.parent_id then
        perform app.move_team(team.team_id, team.parent_id, decision, caller);
        teams_moved := teams_moved + 1;
      end if;
      -- Ficar no estado ou na própria região (não desenhada) não tira ninguém da equipe.
      if decision not in (state_unit, fallback) then
        with leaving as (
          select m.id as link_id, m.profile_id,
                 coalesce(app.covering_unit(p.municipality_code, p.district_code), fallback) as to_unit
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
      mixed := mixed || jsonb_build_object('team', team.team_id, 'decision_required', false, 'decided', decision,
                                           'targets', options);
    elsif cardinality(team.targets) = 1 then
      if team.targets[1] <> team.parent_id then
        perform app.move_team(team.team_id, team.parent_id, team.targets[1], caller);
        teams_moved := teams_moved + 1;
      end if;
    else
      mixed := mixed || jsonb_build_object('team', team.team_id,
                                           'decision_required', not (team.team_id = any (mixed_before)),
                                           'targets', options);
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

  -- 3.3 Quem está no estado ou numa região vai para a unidade da sua área. Sem área coberta: quem está numa região
  -- não desenhada fica nela; os outros vão para o estado.
  with moving as (
    select m.id as link_id, m.profile_id, m.unit_id as from_unit,
           coalesce(cd.unit_id, cm.unit_id,
                    case when u.id <> state_unit and not app.region_is_drawn(u.id) then u.id else state_unit end) as to_unit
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
    'mixed_teams', mixed,
    -- Quantos membros do estado (com vínculo aberto) cada região e o próprio estado passam a ter, pela área. Sem área
    -- coberta, quem está numa região não desenhada (direto ou numa equipe dela) conta para ela; os outros, para o estado.
    'region_members', (
      select coalesce(jsonb_agg(jsonb_build_object('unit', r.id, 'members', coalesce(n.members, 0)) order by r.path), '[]')
      from public.units as r
      join public.unit_types as rt on rt.id = r.type_id
      left join (
        select coalesce(cd.unit_id, cm.unit_id,
                        case when home.id is not null and not app.region_is_drawn(home.id) then home.id else state_unit end) as unit_id,
               count(distinct p.id)::integer as members
        from public.profiles as p
        join public.unit_members as m on m.profile_id = p.id and m.left_at is null
        join public.units as mu on mu.id = m.unit_id
        left join public.units as home on home.parent_id = state_unit and home.id in (mu.id, mu.parent_id)
          and not exists (select 1 from public.unit_types as ht where ht.id = home.type_id and ht.is_team)
        left join public.unit_coverage as cd on cd.district_code = p.district_code
        left join public.unit_coverage as cm on cm.municipality_code = p.municipality_code and cm.district_code is null
        where p.state_code = region_uf
        group by 1
      ) as n on n.unit_id = r.id
      where r.id = state_unit or (r.parent_id = state_unit and r.status = 'active' and not rt.is_team)));
end;
$$;

