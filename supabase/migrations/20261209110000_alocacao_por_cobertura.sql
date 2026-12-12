-- Alocação pela cobertura e movimentação em lote (#528, ADR 0020 §4, §5 e §7).
--
-- 1. `app.tg_join_state_unit` (gatilho do perfil) passa a mandar a pessoa para a região que cobre o seu distrito ou
--    município, ou para o estado se nenhuma cobre. Age no cadastro e em toda troca de município ou distrito, e só sobre
--    quem está no estado ou numa região: quem está em equipe continua nela (a equipe pode ficar mista, §7). Cada
--    mudança de um vínculo que existia grava `member_moved`.
-- 2. `public.set_region_coverage` ganha `p_team_decisions` e `p_dry_run` e devolve um resumo:
--    - trava o estado (`pg_advisory_xact_lock`), para duas gravações no mesmo estado entrarem em fila;
--    - só grava a cobertura e o evento quando a lista de áreas muda;
--    - equipe regional com todos os membros numa outra unidade passa para ela (`team_moved`);
--    - equipe que ficaria mista pede decisão (PT409 sem ela): subir para o estado ou ficar numa região do estado,
--      e aí quem não é coberto por ela sai da equipe e vai para a sua área. A que já era mista só aparece no aviso;
--    - quem está no estado ou numa região vai para a unidade da sua área (`member_moved`, histórico com `moved`);
--    - com `p_dry_run`, faz tudo, devolve o resumo e desfaz (a prévia da tela).

-- ---------------------------------------------------------------------------------------
-- Eventos novos e restrições do audit_log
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
  'region_coverage_changed', 'team_moved'
));

-- `team_moved`: `target_id` é a equipe; `from_unit_id` e `to_unit_id`, o pai antigo e o novo.
alter table public.audit_log drop constraint audit_log_units_only_for_moves;
alter table public.audit_log add constraint audit_log_units_only_for_moves
  check ((from_unit_id is null and to_unit_id is null) or event in ('member_moved', 'region_coverage_changed', 'team_moved'));

-- ---------------------------------------------------------------------------------------
-- 1. Alocação no perfil
-- ---------------------------------------------------------------------------------------
-- A unidade de território "solta" (não é equipe): a do estado ou uma região logo abaixo dele.
create function app.is_territory_slot(p_unit uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (
    select 1
    from public.units as u
    join public.unit_types as t on t.id = u.type_id
    left join public.units as p on p.id = u.parent_id
    where u.id = p_unit
      and (u.state_code is not null or (not t.is_team and p.state_code is not null))
  );
$$;
revoke execute on function app.is_territory_slot(uuid) from public, anon, authenticated;

create or replace function app.tg_join_state_unit()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  target uuid;
  open_unit uuid;
begin
  if tg_op = 'UPDATE'
     and new.municipality_code is not distinct from old.municipality_code
     and new.district_code is not distinct from old.district_code then
    return null;
  end if;
  if new.state_code is null then
    return null;
  end if;

  target := coalesce(
    app.covering_unit(new.municipality_code, new.district_code),
    (select u.id from public.units as u where u.state_code = new.state_code and u.status = 'active'));
  if target is null then
    return null;
  end if;

  select m.unit_id into open_unit
  from public.unit_members as m
  where m.profile_id = new.id and m.left_at is null;

  -- Equipe (ou qualquer unidade que não seja o estado ou uma região): a pessoa fica onde está (ADR 0020 §7).
  if open_unit = target or (open_unit is not null and not app.is_territory_slot(open_unit)) then
    return null;
  end if;

  if open_unit is not null then
    update public.unit_members
    set left_at = now(), left_reason = 'moved'
    where profile_id = new.id and left_at is null;
    insert into public.audit_log (actor_id, event, target_id, from_unit_id, to_unit_id)
    values ((select auth.uid()), 'member_moved', new.id, open_unit, target);
  end if;

  insert into public.unit_members (unit_id, profile_id) values (target, new.id);
  return null;
end;
$$;

-- Também o distrito: ele decide a região quando a capital está dividida.
drop trigger profiles_join_state_unit on public.profiles;
create trigger profiles_join_state_unit
  after insert or update of municipality_code, district_code on public.profiles
  for each row execute function app.tg_join_state_unit();

-- ---------------------------------------------------------------------------------------
-- 2. Equipes regionais do estado e as unidades das áreas dos seus membros
-- ---------------------------------------------------------------------------------------
create function app.regional_team_targets(p_state uuid)
returns table (team_id uuid, parent_id uuid, targets uuid[])
language sql
stable
security definer
set search_path = ''
as $$
  select u.id, u.parent_id,
         array_agg(distinct coalesce(app.covering_unit(p.municipality_code, p.district_code), p_state))
  from public.units as u
  join public.unit_types as t on t.id = u.type_id and t.is_team
  join public.units as r on r.id = u.parent_id and r.parent_id = p_state
  join public.unit_members as m on m.unit_id = u.id and m.left_at is null
  join public.profiles as p on p.id = m.profile_id
  where u.status = 'active'
  group by u.id, u.parent_id;
$$;
revoke execute on function app.regional_team_targets(uuid) from public, anon, authenticated;

-- Muda a equipe de pai (com um `slug` livre no pai novo) e registra.
create function app.move_team(p_team uuid, p_from uuid, p_to uuid, p_actor uuid)
returns void
language sql
security definer
set search_path = ''
as $$
  update public.units set parent_id = p_to, slug = app.team_slug(name, p_to) where id = p_team;
  insert into public.audit_log (actor_id, event, target_id, from_unit_id, to_unit_id)
  values (p_actor, 'team_moved', p_team, p_from, p_to);
$$;
revoke execute on function app.move_team(uuid, uuid, uuid, uuid) from public, anon, authenticated;

-- ---------------------------------------------------------------------------------------
-- 3. Aplicar uma cobertura nova (a pública valida, trava e faz a prévia)
-- ---------------------------------------------------------------------------------------
create function app.apply_region_coverage(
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
      -- Decisão só para equipe mista, e só para o estado ou uma região ativa dele.
      if cardinality(team.targets) < 2
         or not (decision = state_unit or app.coverage_state_of(decision) is not distinct from region_uf) then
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
revoke execute on function app.apply_region_coverage(uuid, integer[], integer[], jsonb, boolean)
  from public, anon, authenticated;

-- ---------------------------------------------------------------------------------------
-- 4. A função pública (nova assinatura)
-- ---------------------------------------------------------------------------------------
drop function public.set_region_coverage(uuid, integer[], integer[]);

create function public.set_region_coverage(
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
  uuid_pattern constant text := '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$';
  summary jsonb;
begin
  if not app.can_set_coverage(p_region) then
    raise exception 'forbidden' using errcode = '42501';
  end if;

  region_state := app.coverage_state_of(p_region);
  if region_state is null then
    raise exception 'coverage_unit_invalid' using errcode = 'PT422';
  end if;

  if array_position(municipalities, null) is not null or array_position(districts, null) is not null
     or cardinality(municipalities) + cardinality(districts) > app.coverage_max_areas() then
    raise exception 'coverage_area_invalid' using errcode = 'PT422';
  end if;

  if exists (
       select 1 from unnest(municipalities) as a (code)
       left join public.municipalities as m on m.code = a.code
       where m.code is null or m.state_code <> region_state)
     or exists (
       select 1 from unnest(districts) as a (code)
       left join public.districts as d on d.code = a.code
       left join public.municipalities as m on m.code = d.municipality_code
       where d.code is null or m.state_code <> region_state) then
    raise exception 'coverage_area_invalid' using errcode = 'PT422';
  end if;

  if jsonb_typeof(decisions) <> 'object'
     or exists (select 1 from jsonb_each(decisions) as e
                where e.key !~ uuid_pattern or jsonb_typeof(e.value) <> 'string' or e.value #>> '{}' !~ uuid_pattern) then
    raise exception 'team_decision_invalid' using errcode = 'PT422';
  end if;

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
comment on function public.set_region_coverage(uuid, integer[], integer[], jsonb, boolean) is
  'Grava as áreas da região e move membros e equipes (#528). Só manager do estado ou acima; p_dry_run é a prévia.';
revoke execute on function public.set_region_coverage(uuid, integer[], integer[], jsonb, boolean) from public, anon;
grant execute on function public.set_region_coverage(uuid, integer[], integer[], jsonb, boolean) to authenticated;
