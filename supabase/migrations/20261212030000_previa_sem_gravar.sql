-- Prévia do mapa do estado sem gravar (#555). Medido com 50 mil perfis em SP e 740 áreas trocadas entre duas regiões:
-- a prévia (`set_state_coverage`, `p_dry_run`) levava ~3 s, e ~97% disso eram as escritas da realocação que a prévia
-- desfaz depois (50 mil UPDATEs e INSERTs em `unit_members`, 50 mil INSERTs em `audit_log`) e os gatilhos e chaves
-- estrangeiras por linha dessas escritas. O SELECT de quem muda levava ~0,1 s; `region_members`, ~0,06 s.
-- 1. `app.state_member_moves(estado)`: quem está no estado ou numa região e para onde vai (a regra de antes, igual).
--    `region_is_drawn` é calculado uma vez por região, e não por vínculo.
-- 2. `app.reallocate_state`: na prévia, só conta quem muda (sem as escritas, sem os gatilhos e sem o desfazer);
--    no Salvar, grava como antes. O resumo é o mesmo nos dois (supabase/tests/state_coverage_preview.test.sql).
--    As equipes (poucas linhas) continuam gravando na prévia, como antes: a contagem das pessoas depende delas.

create function app.state_member_moves(p_state uuid)
returns table (link_id uuid, profile_id uuid, from_unit uuid, to_unit uuid)
language sql
stable
security definer
set search_path = ''
as $$
  -- Quem está no estado ou numa região vai para a unidade da sua área. Sem área coberta: quem está numa região que
  -- nunca teve área fica nela; os outros vão para o estado (inclusive quem está numa região esvaziada, #541).
  with homes as (
    select u.id, u.id = p_state or app.region_is_drawn(u.id) as goes_to_state
    from public.units as u
    join public.unit_types as t on t.id = u.type_id
    where u.id = p_state or (u.parent_id = p_state and not t.is_team)
  )
  select m.id, m.profile_id, m.unit_id,
         coalesce(cd.unit_id, cm.unit_id, case when h.goes_to_state then p_state else h.id end)
  from public.unit_members as m
  join homes as h on h.id = m.unit_id
  join public.profiles as p on p.id = m.profile_id
    and p.state_code = (select s.state_code from public.units as s where s.id = p_state)
  left join public.unit_coverage as cd on cd.district_code = p.district_code
  left join public.unit_coverage as cm on cm.municipality_code = p.municipality_code and cm.district_code is null
  where m.left_at is null;
$$;
revoke execute on function app.state_member_moves(uuid) from public, anon, authenticated;
comment on function app.state_member_moves(uuid) is
  'Vínculos abertos no estado e nas regiões dele, com a unidade de destino pela área (#541). Base da prévia e do Salvar (#555).';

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

  -- Quem está no estado ou numa região vai para a unidade da sua área (app.state_member_moves). A prévia só conta: o
  -- resumo depende das contagens, e `region_members` sai da área de cada pessoa, não do vínculo gravado (#555).
  if p_dry_run then
    select count(*)::integer, count(*) filter (where v.to_unit = state_unit)::integer into moved, moved_to_state
    from app.state_member_moves(state_unit) as v
    where v.to_unit <> v.from_unit;
  else
    with closed as (
      update public.unit_members as x set left_at = now(), left_reason = 'moved'
      from app.state_member_moves(state_unit) as v where x.id = v.link_id and v.to_unit <> v.from_unit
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
  end if;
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
