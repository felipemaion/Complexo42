-- Cobertura do estado inteiro numa gravação só (#541): o mapa pinta várias regiões na mesma sessão e salva tudo de uma vez.
--
-- 1. `app.apply_region_coverage` vira três partes, sem mudar o que faz:
--    - `app.mixed_team_ids(estado)`: as equipes que já eram mistas antes da mudança (não pedem decisão de novo);
--    - `app.write_region_coverage(região, municípios, distritos)`: grava a lista de áreas da região;
--    - `app.reallocate_state(estado, mistas_antes, decisões, prévia)`: move equipes e pessoas e monta o resumo.
--    `set_region_coverage` continua chamando `apply_region_coverage`, que agora só junta as três.
-- 2. `app.check_coverage_areas` e `app.check_team_decisions`: a validação de entrada, a mesma nas duas funções públicas.
-- 3. `public.set_state_coverage(estado, regiões, decisões, prévia)`: `p_regions` = { região: { municipalities, districts } }.
--    Mesma trava por UF e mesmas regras de `set_region_coverage`: grava as áreas de todas as regiões do pedido e realoca
--    uma vez, numa transação só, com uma prévia única. Cada região tem de ser filha do estado e o chamador tem de poder
--    redesenhá-la (`app.can_set_coverage`: manager do estado ou acima). Uma área em duas regiões do pedido é erro.

-- ---------------------------------------------------------------------------------------
-- 1. As partes de apply_region_coverage
-- ---------------------------------------------------------------------------------------
create function app.mixed_team_ids(p_state uuid)
returns uuid[]
language sql
stable
security definer
set search_path = ''
as $$
  select coalesce(array_agg(r.team_id), '{}')
  from app.regional_team_targets(p_state) as r
  where cardinality(r.targets) > 1;
$$;
revoke execute on function app.mixed_team_ids(uuid) from public, anon, authenticated;

create function app.write_region_coverage(p_region uuid, p_municipalities integer[], p_districts integer[])
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  caller uuid := (select auth.uid());
  is_changed boolean;
  lost record;
begin
  -- Só grava (e audita) se a lista mudou.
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
  if not is_changed then
    return;
  end if;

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
end;
$$;
revoke execute on function app.write_region_coverage(uuid, integer[], integer[]) from public, anon, authenticated;

-- As regras da realocação estão em 20261211100000_regiao_nao_desenhada.sql (#528); aqui só mudaram de lugar.
create function app.reallocate_state(p_state uuid, p_mixed_before uuid[], p_team_decisions jsonb, p_dry_run boolean)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  caller uuid := (select auth.uid());
  state_unit uuid := p_state;
  region_uf char(2) := (select u.state_code from public.units as u where u.id = p_state);
  handled uuid[] := '{}';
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
  -- As equipes regionais do estado.
  for team in select * from app.regional_team_targets(state_unit) loop
    handled := handled || team.team_id;
    decision := (p_team_decisions ->> team.team_id::text)::uuid;
    -- As decisões válidas: o estado ou uma região DO ESTADO que cobre integrante. Quem não é coberto conta como do
    -- estado, ou da própria região quando ela não está desenhada; na região não desenhada, ficar nela também é opção.
    fallback := case when app.region_is_drawn(team.parent_id) then state_unit else team.parent_id end;
    options := to_jsonb(array(
      select distinct x from unnest(array[state_unit, fallback] || team.targets) as x
      where x = state_unit or x = fallback or app.coverage_state_of(x) is not distinct from region_uf
      order by 1));

    if decision is not null then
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
                                           'decision_required', not (team.team_id = any (p_mixed_before)),
                                           'targets', options);
      if not (team.team_id = any (p_mixed_before)) then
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

  -- Quem está no estado ou numa região vai para a unidade da sua área. Sem área coberta: quem está numa região não
  -- desenhada fica nela; os outros vão para o estado.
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
    'members_moved', members_moved,
    'teams_moved', teams_moved,
    'mixed_teams', mixed,
    -- Quantos membros do estado (com vínculo aberto) cada região e o próprio estado passam a ter, pela área.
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
revoke execute on function app.reallocate_state(uuid, uuid[], jsonb, boolean) from public, anon, authenticated;

create or replace function app.apply_region_coverage(
  p_region uuid, p_municipalities integer[], p_districts integer[], p_team_decisions jsonb, p_dry_run boolean
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  state_unit uuid := (select u.parent_id from public.units as u where u.id = p_region);
  mixed_before uuid[] := app.mixed_team_ids(state_unit);
  reallocation jsonb;
begin
  perform app.write_region_coverage(p_region, p_municipalities, p_districts);
  reallocation := app.reallocate_state(state_unit, mixed_before, p_team_decisions, p_dry_run);
  return jsonb_build_object('areas', (select count(*) from public.unit_coverage as c where c.unit_id = p_region))
         || reallocation;
end;
$$;

-- ---------------------------------------------------------------------------------------
-- 2. A validação de entrada (a mesma nas duas funções públicas)
-- ---------------------------------------------------------------------------------------
create function app.check_coverage_areas(p_state_code char(2), p_municipalities integer[], p_districts integer[])
returns void
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
  if array_position(p_municipalities, null) is not null or array_position(p_districts, null) is not null
     or cardinality(p_municipalities) + cardinality(p_districts) > app.coverage_max_areas() then
    raise exception 'coverage_area_invalid' using errcode = 'PT422';
  end if;

  if exists (
       select 1 from unnest(p_municipalities) as a (code)
       left join public.municipalities as m on m.code = a.code
       where m.code is null or m.state_code <> p_state_code)
     or exists (
       select 1 from unnest(p_districts) as a (code)
       left join public.districts as d on d.code = a.code
       left join public.municipalities as m on m.code = d.municipality_code
       where d.code is null or m.state_code <> p_state_code) then
    raise exception 'coverage_area_invalid' using errcode = 'PT422';
  end if;
end;
$$;
revoke execute on function app.check_coverage_areas(char, integer[], integer[]) from public, anon, authenticated;

create function app.check_team_decisions(p_team_decisions jsonb)
returns void
language plpgsql
immutable
set search_path = ''
as $$
declare
  uuid_pattern constant text := '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$';
begin
  if jsonb_typeof(p_team_decisions) <> 'object'
     or exists (select 1 from jsonb_each(p_team_decisions) as e
                where e.key !~ uuid_pattern or jsonb_typeof(e.value) <> 'string' or e.value #>> '{}' !~ uuid_pattern) then
    raise exception 'team_decision_invalid' using errcode = 'PT422';
  end if;
end;
$$;
revoke execute on function app.check_team_decisions(jsonb) from public, anon, authenticated;

create or replace function public.set_region_coverage(
  p_region uuid,
  p_municipalities integer[],
  p_districts integer[],
  p_team_decisions jsonb default '{}'::jsonb,
  p_dry_run boolean default false
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  region_state char(2);
  municipalities integer[] := coalesce(p_municipalities, '{}');
  districts integer[] := coalesce(p_districts, '{}');
  decisions jsonb := coalesce(p_team_decisions, '{}'::jsonb);
  summary jsonb;
begin
  if not app.can_set_coverage(p_region) then
    raise exception 'forbidden' using errcode = '42501';
  end if;

  region_state := app.coverage_state_of(p_region);
  if region_state is null then
    raise exception 'coverage_unit_invalid' using errcode = 'PT422';
  end if;

  perform app.check_coverage_areas(region_state, municipalities, districts);
  perform app.check_team_decisions(decisions);

  -- Uma gravação por estado de cada vez: as contagens e as áreas perdidas saem do estado atual, não de um velho.
  perform pg_advisory_xact_lock(hashtext('region_coverage:' || region_state));

  begin
    summary := app.apply_region_coverage(p_region, municipalities, districts, decisions, p_dry_run);
    if p_dry_run then
      raise exception 'dry_run' using errcode = 'PTDRY';
    end if;
  exception when sqlstate 'PTDRY' then
    null;  -- a prévia: o resumo fica, as mudanças do bloco são desfeitas
  end;

  return summary;
end;
$$;

-- ---------------------------------------------------------------------------------------
-- 3. Várias regiões do estado numa gravação só
-- ---------------------------------------------------------------------------------------
create function public.set_state_coverage(
  p_state uuid,
  p_regions jsonb,
  p_team_decisions jsonb default '{}'::jsonb,
  p_dry_run boolean default false
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  state_uf char(2) := (select u.state_code from public.units as u where u.id = p_state);
  decisions jsonb := coalesce(p_team_decisions, '{}'::jsonb);
  uuid_pattern constant text := '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$';
  entry record;
  areas jsonb;
  regions uuid[] := '{}';
  municipalities integer[];
  districts integer[];
  all_municipalities integer[] := '{}';
  all_districts integer[] := '{}';
  mixed_before uuid[];
  region uuid;
  summary jsonb;
begin
  -- Pedido vazio ou malformado: erro antes de tudo (uma prévia vazia revelaria as contagens do estado sem autorizar nada).
  if jsonb_typeof(p_regions) is distinct from 'object' or p_regions = '{}'::jsonb
     or exists (select 1 from jsonb_object_keys(p_regions) as k where k !~ uuid_pattern) then
    raise exception 'coverage_unit_invalid' using errcode = 'PT422';
  end if;

  for entry in select e.key::uuid as id, e.value from jsonb_each(p_regions) as e loop
    if not app.can_set_coverage(entry.id) then
      raise exception 'forbidden' using errcode = '42501';
    end if;
    if state_uf is null
       or (select u.parent_id from public.units as u where u.id = entry.id) is distinct from p_state
       or app.coverage_state_of(entry.id) is distinct from state_uf then
      raise exception 'coverage_unit_invalid' using errcode = 'PT422';
    end if;

    areas := coalesce(entry.value -> 'municipalities', '[]') || coalesce(entry.value -> 'districts', '[]');
    if jsonb_typeof(entry.value) is distinct from 'object'
       or jsonb_typeof(coalesce(entry.value -> 'municipalities', '[]')) <> 'array'
       or jsonb_typeof(coalesce(entry.value -> 'districts', '[]')) <> 'array'
       or exists (select 1 from jsonb_array_elements(areas) as x where x::text !~ '^[0-9]{1,9}$') then
      raise exception 'coverage_area_invalid' using errcode = 'PT422';
    end if;
    municipalities := array(select distinct x::integer
                            from jsonb_array_elements_text(coalesce(entry.value -> 'municipalities', '[]')) as x);
    districts := array(select distinct x::integer
                       from jsonb_array_elements_text(coalesce(entry.value -> 'districts', '[]')) as x);
    -- Uma área fica em uma região só: no mesmo pedido, ela não pode ir para duas.
    if all_municipalities && municipalities or all_districts && districts then
      raise exception 'coverage_area_duplicated' using errcode = 'PT422';
    end if;
    all_municipalities := all_municipalities || municipalities;
    all_districts := all_districts || districts;
    regions := regions || entry.id;
  end loop;

  perform app.check_coverage_areas(state_uf, all_municipalities, all_districts);
  perform app.check_team_decisions(decisions);

  -- A mesma trava de set_region_coverage: uma gravação por estado de cada vez.
  perform pg_advisory_xact_lock(hashtext('region_coverage:' || state_uf));

  begin
    mixed_before := app.mixed_team_ids(p_state);
    foreach region in array regions loop
      perform app.write_region_coverage(
        region,
        array(select x::integer from jsonb_array_elements_text(coalesce(p_regions -> region::text -> 'municipalities', '[]')) as x),
        array(select x::integer from jsonb_array_elements_text(coalesce(p_regions -> region::text -> 'districts', '[]')) as x));
    end loop;
    summary := jsonb_build_object('regions', (
                 select jsonb_agg(jsonb_build_object('unit', r.id, 'areas',
                                    (select count(*) from public.unit_coverage as c where c.unit_id = r.id))
                                  order by r.path)
                 from public.units as r where r.id = any (regions)))
               || app.reallocate_state(p_state, mixed_before, decisions, p_dry_run);
    if p_dry_run then
      raise exception 'dry_run' using errcode = 'PTDRY';
    end if;
  exception when sqlstate 'PTDRY' then
    null;  -- a prévia: o resumo fica, as mudanças do bloco são desfeitas
  end;

  return summary;
end;
$$;
comment on function public.set_state_coverage(uuid, jsonb, jsonb, boolean) is
  'Grava as áreas de várias regiões do estado e realoca uma vez (#541). Só manager do estado ou acima; p_dry_run é a prévia.';
revoke execute on function public.set_state_coverage(uuid, jsonb, jsonb, boolean) from public, anon;
grant execute on function public.set_state_coverage(uuid, jsonb, jsonb, boolean) to authenticated;
