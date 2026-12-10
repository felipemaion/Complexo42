-- Tela da coordenação estadual (#528, PR 4a): criar região e uma prévia que a tela consiga mostrar.
--
-- 1. `public.create_region(estado, nome)`: cria a região logo abaixo de um estado. Só o manager com escopo sobre o
--    estado (o estadual ou o nacional), a mesma regra de `app.can_set_coverage`; monitor e coordenador regional não.
--    O nome é aparado (2 a 80 caracteres, sem caractere de controle); o slug é único entre as regiões do estado.
--    Grava `region_created` no `audit_log` (quem criou e a região).
-- 2. `app.apply_region_coverage` (a vigente, de 20261209130000, copiada) devolve também:
--    - em cada equipe mista, `targets`: as decisões válidas, com a mesma regra da checagem (o estado, ou uma região DO
--      ESTADO que cobre algum integrante). A tela só oferece o que o banco aceita;
--    - `region_members`: quantos membros do estado cada região ativa e o próprio estado passam a ter, pela área.
--    Na prévia (`p_dry_run`), tudo é calculado dentro do bloco desfeito por `set_region_coverage`: nada fica gravado.

-- ---------------------------------------------------------------------------------------
-- 1. Criar região
-- ---------------------------------------------------------------------------------------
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
  'region_created'
));

create function public.create_region(p_state uuid, p_name text)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  caller uuid := (select auth.uid());
  clean text := btrim(p_name);
  state_path extensions.ltree;
  region_type uuid;
  new_id uuid;
begin
  select u.path into state_path from public.units as u
  where u.id = p_state and u.state_code is not null and u.status = 'active';
  if state_path is null then
    raise exception 'region_parent_invalid' using errcode = 'PT422';
  end if;
  if caller is null or not app.is_active_member() or not app.has_scope_over(state_path, array['manager']) then
    raise exception 'forbidden' using errcode = '42501';
  end if;
  if clean is null or char_length(clean) not between 2 and 80 or clean ~ '[[:cntrl:]­​-‏‪-‮⁠-⁤⁦-⁩﻿]' then
    raise exception 'region_name_invalid' using errcode = 'PT422';
  end if;
  select t.id into region_type from public.unit_types as t where t.key = 'region';
  if region_type is null then
    raise exception 'region_parent_invalid' using errcode = 'PT422';
  end if;
  -- Trava o estado: duas criações com o mesmo nome não disputam o mesmo slug.
  perform 1 from public.units as u where u.id = p_state for update;
  insert into public.units (type_id, parent_id, slug, name, path)
  values (region_type, p_state, app.team_slug(clean, p_state), clean, 'x'::extensions.ltree)
  returning id into new_id;
  insert into public.audit_log (actor_id, event, target_id) values (caller, 'region_created', new_id);
  return new_id;
end;
$$;
comment on function public.create_region(uuid, text) is
  'Cria a região abaixo do estado (#528). Só manager do estado ou acima; grava region_created no audit_log.';
revoke execute on function public.create_region(uuid, text) from public, anon;
grant execute on function public.create_region(uuid, text) to authenticated;

-- ---------------------------------------------------------------------------------------
-- 2. A prévia com as opções das equipes mistas e os membros por região
-- ---------------------------------------------------------------------------------------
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
    options := to_jsonb(array(
      select distinct x from unnest(state_unit || team.targets) as x
      where x = state_unit or app.coverage_state_of(x) is not distinct from region_uf
      order by 1));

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
    'mixed_teams', mixed,
    -- Quantos membros do estado (com vínculo aberto) cada região e o próprio estado passam a ter, pela área.
    'region_members', (
      select coalesce(jsonb_agg(jsonb_build_object('unit', r.id, 'members', coalesce(n.members, 0)) order by r.path), '[]')
      from public.units as r
      join public.unit_types as rt on rt.id = r.type_id
      left join (
        select coalesce(cd.unit_id, cm.unit_id, state_unit) as unit_id, count(distinct p.id)::integer as members
        from public.profiles as p
        join public.unit_members as m on m.profile_id = p.id and m.left_at is null
        left join public.unit_coverage as cd on cd.district_code = p.district_code
        left join public.unit_coverage as cm on cm.municipality_code = p.municipality_code and cm.district_code is null
        where p.state_code = region_uf
        group by 1
      ) as n on n.unit_id = r.id
      where r.id = state_unit or (r.parent_id = state_unit and r.status = 'active' and not rt.is_team)));
end;
$$;
