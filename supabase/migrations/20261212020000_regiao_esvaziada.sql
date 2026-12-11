-- Região esvaziada (#541, decisão de 11/12/2026): a regra da região não desenhada (#528) passa a valer só para a
-- região que NUNCA teve área. Esvaziar uma região que já teve área devolve os moradores dela à unidade do estado, e a
-- prévia mostra quantos voltam.
-- 1. `units.coverage_first_set_at`: quando a região ganhou a primeira área. Preenchida pelo banco (gatilho em
--    `unit_coverage`) e nunca apagada; serve de marca e de auditoria. A prévia (`p_dry_run`) desfaz tudo, inclusive ela.
-- 2. Backfill pelo `audit_log` (`region_coverage_changed`): o primeiro evento em que a região ficou com área ou perdeu
--    área. Região com área hoje e sem evento (semente): a hora desta migration.
-- 3. `app.region_is_drawn` passa a ser "já teve área": a marca, ou área agora.
-- 4. `app.reallocate_state` devolve também `members_to_state` (dos que mudam, quantos vão para o estado). O resto não muda.

alter table public.units add column coverage_first_set_at timestamptz;
comment on column public.units.coverage_first_set_at is
  'Quando a região ganhou a primeira área (unit_coverage). Nunca é apagada: região que já teve área não volta a ser "não desenhada" (#541).';

update public.units as u
set coverage_first_set_at = coalesce(
  (select min(a.created_at) from public.audit_log as a
   where a.event = 'region_coverage_changed'
     and ((a.to_unit_id = u.id and a.item_count > 0) or a.from_unit_id = u.id)),
  now())
where exists (select 1 from public.unit_coverage as c where c.unit_id = u.id)
   or exists (select 1 from public.audit_log as a
              where a.event = 'region_coverage_changed'
                and ((a.to_unit_id = u.id and a.item_count > 0) or a.from_unit_id = u.id));

-- Uma vez por instrução, com as linhas novas: grava a marca só de quem ainda não tem.
create function app.mark_coverage_first_set()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  update public.units as u
  set coverage_first_set_at = now()
  where u.coverage_first_set_at is null
    and u.id in (select distinct n.unit_id from new_rows as n);
  return null;
end;
$$;
revoke execute on function app.mark_coverage_first_set() from public, anon, authenticated;

create trigger unit_coverage_first_set
after insert on public.unit_coverage
referencing new table as new_rows
for each statement execute function app.mark_coverage_first_set();

create or replace function app.region_is_drawn(p_region uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (select 1 from public.units as u where u.id = p_region and u.coverage_first_set_at is not null)
      or exists (select 1 from public.unit_coverage as c where c.unit_id = p_region);
$$;
comment on function app.region_is_drawn(uuid) is
  'A região já teve área (coverage_first_set_at) ou tem agora. Só a que nunca teve não perde equipes nem pessoas para o estado (#528, #541).';

create or replace function app.reallocate_state(p_state uuid, p_mixed_before uuid[], p_team_decisions jsonb, p_dry_run boolean)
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
  members_to_state integer := 0;
  moved_to_state integer;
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
          returning to_unit_id
        )
        select count(*)::integer, count(*) filter (where to_unit_id = state_unit)::integer into moved, moved_to_state from logged;
        members_moved := members_moved + moved;
        members_to_state := members_to_state + moved_to_state;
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

  -- Quem está no estado ou numa região vai para a unidade da sua área. Sem área coberta: quem está numa região que
  -- nunca teve área fica nela; os outros vão para o estado (inclusive quem está numa região esvaziada, #541).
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
    returning to_unit_id
  )
  select count(*)::integer, count(*) filter (where to_unit_id = state_unit)::integer into moved, moved_to_state from logged;
  members_moved := members_moved + moved;
  members_to_state := members_to_state + moved_to_state;

  return jsonb_build_object(
    'members_moved', members_moved,
    -- Dos que mudam, quantos voltam para a unidade do estado (área sem região, ou região esvaziada).
    'members_to_state', members_to_state,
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
