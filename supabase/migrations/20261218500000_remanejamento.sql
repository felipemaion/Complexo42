-- Remanejamento de pessoas entre regionais e entre estados (#743, ADR 0028, parte 2).
--
-- 1. `profile_region_overrides`: a unidade escolhida pela autoridade, acima da cobertura por município. RLS, sem
--    política e sem acesso direto.
-- 2. `app.override_of`, `app.unit_state_code` e `app.home_unit`.
-- 3. A exceção passa a valer em tudo o que decidia pela cobertura, cada função a partir da última versão: o gatilho do
--    município (20261209120000), `team_accepts` (20261209130000), a área (`coverage_region_of`, 20261209140000), a
--    realocação e a prévia (`state_member_moves`, 20261212030000; `regional_team_targets`, 20261211100000;
--    `reallocate_state`, 20261212040000) e o mapa (`member_map_refresh`, 20261205120000, sem a localização de quem
--    tem exceção). `remove_team_member` (20261209130000) devolve à unidade da exceção.
-- 4. `public.relocate_person`: o manager com escopo na origem e no destino, dentro do estado; a Nacional, entre
--    estados. Ninguém remaneja a si mesmo; papel ativo na origem recusa. A equipe que continua aceitando a pessoa fica;
--    senão, fecha o vínculo (as tarefas abertas seguem `release_team_work`) e abre o novo. Grava `member_relocated`.
-- 5. Arquivar a região apaga as exceções que apontam para ela (`tg_units_archive_with_coverage`, 20261212040000).
-- 6. O aviso da própria pessoa (`my_relocation`) e a exportação (`export_own_data`, 20261218300000), sem quem autorizou.

-- 1. A exceção -------------------------------------------------------------------------------------------------------
create table public.profile_region_overrides (
  profile_id uuid primary key references public.profiles (id) on delete cascade,
  -- Uma região ou um estado ativo (a função confere).
  unit_id uuid not null references public.units (id) on delete cascade,
  set_by uuid references public.profiles (id) on delete set null,
  set_at timestamptz not null default now()
);
create index profile_region_overrides_unit on public.profile_region_overrides (unit_id);
create index profile_region_overrides_set_by on public.profile_region_overrides (set_by) where set_by is not null;
alter table public.profile_region_overrides enable row level security;
revoke all on public.profile_region_overrides from public, anon, authenticated;

-- 2. Os helpers --------------------------------------------------------------------------------------------------------
-- A unidade da exceção, se ainda ativa.
create function app.override_of(p_profile uuid)
returns uuid
language sql
stable
security definer
set search_path = ''
as $$
  select o.unit_id
  from public.profile_region_overrides as o
  join public.units as u on u.id = o.unit_id and u.status = 'active'
  where o.profile_id = p_profile;
$$;

-- A UF de um estado ou de uma região.
create function app.unit_state_code(p_unit uuid)
returns char(2)
language sql
stable
security definer
set search_path = ''
as $$
  select coalesce(u.state_code, app.coverage_state_of(u.id)) from public.units as u where u.id = p_unit;
$$;

-- A unidade da cobertura pelo endereço (região ou, sem região, o estado), ignorando a exceção.
create function app.address_unit(p_profile uuid)
returns uuid
language sql
stable
security definer
set search_path = ''
as $$
  select coalesce(app.covering_unit(p.municipality_code, p.district_code),
                  (select s.id from public.units as s where s.state_code = p.state_code and s.status = 'active'))
  from public.profiles as p
  where p.id = p_profile;
$$;

-- Onde a pessoa atua: a exceção ou a cobertura.
create function app.home_unit(p_profile uuid)
returns uuid
language sql
stable
security definer
set search_path = ''
as $$
  select coalesce(app.override_of(p_profile), app.address_unit(p_profile));
$$;
revoke execute on function app.override_of(uuid), app.unit_state_code(uuid), app.address_unit(uuid), app.home_unit(uuid)
  from public, anon, authenticated;

-- O evento novo.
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
  'region_created',
  'contact_requested', 'contact_granted', 'contact_refused', 'contact_revoked',
  'cycle_created', 'cycle_started', 'cycle_closed', 'cycle_reopened', 'cycle_dates_changed', 'cycle_window_set',
  'team_swap_requested', 'team_swap_cancelled', 'team_swap_approved', 'team_swap_moved', 'team_swap_refused',
  'team_swap_expired', 'team_swap_closed',
  'reported_conversation_opened', 'message_report_resolved',
  -- `house_ended` é da #702 (20261216600000): repetido aqui para esta lista, posterior, não o apagar.
  'house_ended', 'badge_not_granted',
  -- #742: leitura dos links das redes de uma resposta (ADR 0027 §4).
  'activity_links_viewed', 'member_relocated'
));
-- Origem e destino também no remanejamento (a partir de 20261209110000).
alter table public.audit_log drop constraint audit_log_units_only_for_moves;
alter table public.audit_log add constraint audit_log_units_only_for_moves
  check ((from_unit_id is null and to_unit_id is null)
         or event in ('member_moved', 'region_coverage_changed', 'team_moved', 'member_relocated'));

-- 3. A exceção acima da cobertura --------------------------------------------------------------------------------------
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
  -- Espera a gravação da cobertura do estado, se houver uma em curso (#528): não aloca pela cobertura velha.
  perform pg_advisory_xact_lock_shared(hashtext('region_coverage:' || new.state_code));

  -- A exceção do remanejamento (ADR 0028) vem antes da cobertura: mudar de cidade não a desfaz.
  target := coalesce(
    app.override_of(new.id),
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
             -- Com remanejamento (ADR 0028), vale a unidade escolhida: a equipe estadual do estado dela, ou a da região.
             when app.override_of(p.id) is not null then
               case when r.state_code is not null then app.unit_state_code(app.override_of(p.id)) = r.state_code
                    else r.id = app.override_of(p.id) end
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

create or replace function app.coverage_region_of(p_profile uuid)
returns uuid
language sql
stable
security definer
set search_path = ''
as $$
  select coalesce(app.override_of(p.id), app.covering_unit(p.municipality_code, p.district_code), s.id)
  from public.profiles as p
  left join public.units as s on s.state_code = p.state_code and s.status = 'active'
  where p.id = p_profile
    and exists (
      select 1
      from public.unit_members as m
      join public.units as t on t.id = m.unit_id
      join public.unit_types as ty on ty.id = t.type_id and ty.is_team
      join public.units as par on par.id = t.parent_id
      where m.profile_id = p.id
        and m.left_at is null
        and (par.parent_id is null or par.state_code is not null)
    );
$$;

create or replace function app.state_member_moves(p_state uuid)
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
         coalesce(app.override_of(m.profile_id), cd.unit_id, cm.unit_id, case when h.goes_to_state then p_state else h.id end)
  from public.unit_members as m
  join homes as h on h.id = m.unit_id
  join public.profiles as p on p.id = m.profile_id
    and p.state_code = (select s.state_code from public.units as s where s.id = p_state)
  left join public.unit_coverage as cd on cd.district_code = p.district_code
  left join public.unit_coverage as cm on cm.municipality_code = p.municipality_code and cm.district_code is null
  where m.left_at is null;
$$;

create or replace function app.regional_team_targets(p_state uuid)
returns table (team_id uuid, parent_id uuid, targets uuid[])
language sql
stable
security definer
set search_path = ''
as $$
  select u.id, u.parent_id,
         array_agg(distinct coalesce(app.override_of(p.id), app.covering_unit(p.municipality_code, p.district_code),
                                     case when app.region_is_drawn(u.parent_id) then p_state else u.parent_id end))
  from public.units as u
  join public.unit_types as t on t.id = u.type_id and t.is_team
  join public.units as r on r.id = u.parent_id and r.parent_id = p_state
  join public.unit_members as m on m.unit_id = u.id and m.left_at is null
  join public.profiles as p on p.id = m.profile_id
  where u.status = 'active'
  group by u.id, u.parent_id;
$$;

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
  moved_teams jsonb := '[]';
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
        moved_teams := moved_teams || jsonb_build_object('team', team.team_id, 'from', team.parent_id, 'to', decision);
      end if;
      -- Ficar no estado ou na própria região (não desenhada) não tira ninguém da equipe.
      if decision not in (state_unit, fallback) then
        with leaving as (
          select m.id as link_id, m.profile_id,
                 coalesce(app.override_of(p.id), app.covering_unit(p.municipality_code, p.district_code), fallback) as to_unit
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
        moved_teams := moved_teams || jsonb_build_object('team', team.team_id, 'from', team.parent_id, 'to', team.targets[1]);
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
  -- resumo depende das contagens, e `region_members` (só na prévia, #536) sai da área de cada pessoa (#555).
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
    -- Quais equipes mudam de região: de onde e para onde (#536).
    'moved_teams', moved_teams,
    'mixed_teams', mixed)
    -- Quantos membros do estado (com vínculo aberto) cada região e o próprio estado passam a ter, pela área. Só a prévia
    -- mostra; no Salvar seria uma varredura da UF inteira que a tela não lê (#536).
    || case when not p_dry_run then '{}'::jsonb else jsonb_build_object('region_members', (
      select coalesce(jsonb_agg(jsonb_build_object('unit', r.id, 'members', coalesce(n.members, 0)) order by r.path), '[]')
      from public.units as r
      join public.unit_types as rt on rt.id = r.type_id
      left join (
        select coalesce(app.override_of(p.id), cd.unit_id, cm.unit_id,
                        case when home.id is not null and not app.region_is_drawn(home.id) then home.id else state_unit end) as unit_id,
               count(distinct p.id)::integer as members
        from public.profiles as p
        join public.unit_members as m on m.profile_id = p.id and m.left_at is null
        join public.units as mu on mu.id = m.unit_id
        left join public.units as home on home.parent_id = state_unit and home.id in (mu.id, mu.parent_id)
          and not exists (select 1 from public.unit_types as ht where ht.id = home.type_id and ht.is_team)
        left join public.unit_coverage as cd on cd.district_code = p.district_code
        left join public.unit_coverage as cm on cm.municipality_code = p.municipality_code and cm.district_code is null
        where coalesce(app.unit_state_code(app.override_of(p.id)), p.state_code) = region_uf
        group by 1
      ) as n on n.unit_id = r.id
      where r.id = state_unit or (r.parent_id = state_unit and r.status = 'active' and not rt.is_team))) end;
end;
$$;

create or replace function app.member_map_refresh()
returns date
language plpgsql
security definer
set search_path = ''
as $$
declare
  today date := (now() at time zone 'America/Sao_Paulo')::date;
begin
  if exists (select 1 from public.member_map_counts where counted_on = today) then
    return today;
  end if;
  perform pg_advisory_xact_lock(hashtextextended('member_map_refresh', 0));
  if exists (select 1 from public.member_map_counts where counted_on = today) then
    return today;
  end if;
  delete from public.member_map_counts where counted_on <> today;
  insert into public.member_map_counts (counted_on, unit_id, area_kind, area_code, people)
  select today, m.unit_id, 'municipality', p.municipality_code, count(*)
  from public.profiles as p
  join public.unit_members as m on m.profile_id = p.id and m.left_at is null
  where p.access_status = 'active' and p.status = 'active' and p.municipality_code is not null
    and not exists (select 1 from public.profile_region_overrides as o where o.profile_id = p.id)
  group by m.unit_id, p.municipality_code
  union all
  select today, m.unit_id, 'district', p.district_code, count(*)
  from public.profiles as p
  join public.unit_members as m on m.profile_id = p.id and m.left_at is null
  where p.access_status = 'active' and p.status = 'active' and p.municipality_code = 3550308 and p.district_code is not null
    and not exists (select 1 from public.profile_region_overrides as o where o.profile_id = p.id)
  group by m.unit_id, p.district_code;
  return today;
end;
$$;

-- 5. Arquivar a região apaga as exceções -------------------------------------------------------------------------------
create function app.drop_region_overrides(p_unit uuid)
returns void
language sql
security definer
set search_path = ''
as $$
  with gone as (
    delete from public.profile_region_overrides as o where o.unit_id = p_unit returning o.profile_id
  )
  insert into public.audit_log (actor_id, event, target_id, from_unit_id, to_unit_id)
  select (select auth.uid()), 'member_relocated', g.profile_id, p_unit, app.address_unit(g.profile_id)
  from gone as g;
$$;
revoke execute on function app.drop_region_overrides(uuid) from public, anon, authenticated;

-- `security definer`: o gatilho apaga exceções e grava no `audit_log`, que quem atualiza a unidade (a service_role ou
-- uma função da coordenação) não pode tocar direto; as conferências também deixam de depender da RLS de quem chama.
create or replace function app.tg_units_archive_with_coverage()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if new.status = 'archived' and old.status <> 'archived' then
    if exists (select 1 from public.unit_coverage as c where c.unit_id = new.id) then
      raise exception 'region_has_coverage' using errcode = 'PT422';
    end if;
    -- Região (não é equipe e fica logo abaixo de um estado): arquivá-la com gente ou equipe perderia a estrutura.
    if not (select t.is_team from public.unit_types as t where t.id = new.type_id)
       and exists (select 1 from public.units as p where p.id = new.parent_id and p.state_code is not null) then
      if exists (select 1 from public.unit_members as m where m.unit_id = new.id and m.left_at is null) then
        raise exception 'region_has_members' using errcode = 'PT409';
      end if;
      if exists (select 1 from public.units as c where c.parent_id = new.id and c.status = 'active') then
        raise exception 'region_has_teams' using errcode = 'PT409';
      end if;
      -- Remanejados para esta região (ADR 0028 §4): a exceção cai e a área volta a ser a da cobertura.
      perform app.drop_region_overrides(new.id);
    end if;
  end if;
  return new;
end;
$$;

-- 4. Remanejar ---------------------------------------------------------------------------------------------------------
create function public.relocate_person(p_person uuid, p_to uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  caller uuid := (select auth.uid());
  origin uuid;
  origin_path extensions.ltree;
  target public.units%rowtype;
  open_unit uuid;
  blocking text;
begin
  if caller is null or p_person = caller then
    raise exception 'sem permissão' using errcode = 'insufficient_privilege';
  end if;
  -- Uma decisão por pessoa de cada vez.
  perform 1 from public.profiles as p where p.id = p_person for update;
  if not found or not app.is_active_profile(p_person) then
    raise exception 'person_inactive' using errcode = 'invalid_parameter_value';
  end if;
  select m.unit_id into open_unit from public.unit_members as m where m.profile_id = p_person and m.left_at is null for update;
  if open_unit is null then
    raise exception 'person_without_unit' using errcode = 'invalid_parameter_value';
  end if;

  -- O destino: uma região ou um estado ativo, diferente de onde a pessoa atua.
  select u.* into target from public.units as u where u.id = p_to and u.status = 'active';
  if target.id is null or app.unit_state_code(target.id) is null
     or exists (select 1 from public.unit_types as t where t.id = target.type_id and t.is_team) then
    raise exception 'invalid_destination' using errcode = 'invalid_parameter_value';
  end if;
  origin := app.home_unit(p_person);
  if origin = target.id then
    raise exception 'same_unit' using errcode = 'invalid_parameter_value';
  end if;
  select u.path into origin_path from public.units as u where u.id = origin;

  -- Quem: dentro do estado, o manager com escopo na origem e no destino; entre estados, só a Nacional.
  if app.unit_state_code(origin) is distinct from app.unit_state_code(target.id) then
    if not app.manages_root() then
      raise exception 'sem permissão' using errcode = 'insufficient_privilege';
    end if;
  elsif not (app.has_scope_over(origin_path, array['manager']) and app.has_scope_over(target.path, array['manager'])) then
    raise exception 'sem permissão' using errcode = 'insufficient_privilege';
  end if;

  -- Papel ativo na origem (ou abaixo dela): a autoridade revoga antes.
  select r.role into blocking
  from public.role_assignments as r
  join public.units as u on u.id = r.unit_id
  where r.profile_id = p_person and r.revoked_at is null and u.path operator(extensions.<@) origin_path
  order by r.role
  limit 1;
  if blocking is not null then
    raise exception 'role_at_origin:%', blocking using errcode = 'invalid_parameter_value';
  end if;

  -- A exceção: de volta à cobertura, ela cai.
  if target.id = app.address_unit(p_person) then
    delete from public.profile_region_overrides where profile_id = p_person;
  else
    insert into public.profile_region_overrides (profile_id, unit_id, set_by)
    values (p_person, target.id, caller)
    on conflict (profile_id) do update set unit_id = excluded.unit_id, set_by = excluded.set_by, set_at = now();
  end if;

  -- O vínculo: a equipe que continua aceitando a pessoa (`team_accepts`, já com a exceção nova) fica. Senão, sai da
  -- equipe ou do território (as tarefas abertas seguem `release_team_work`) e entra no destino.
  if not (exists (select 1 from public.units as u join public.unit_types as t on t.id = u.type_id
                  where u.id = open_unit and t.is_team)
          and app.team_accepts(open_unit, p_person)) then
    update public.unit_members set left_at = now(), left_reason = 'moved', ended_by = caller
    where profile_id = p_person and left_at is null;
    insert into public.unit_members (unit_id, profile_id) values (target.id, p_person);
  end if;
  insert into public.audit_log (actor_id, event, target_id, from_unit_id, to_unit_id)
  values (caller, 'member_relocated', p_person, origin, target.id);
end;
$$;
revoke execute on function public.relocate_person(uuid, uuid) from public, anon;
grant execute on function public.relocate_person(uuid, uuid) to authenticated;

-- Sair da equipe devolve à unidade onde a pessoa atua (`home_unit`), a partir de 20261209130000.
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
  -- Volta para onde atua: a unidade do remanejamento (ADR 0028) ou a da área, a região que a cobre ou o estado (#528).
  state_unit := app.home_unit(p_profile);
  if state_unit is not null then
    insert into public.unit_members (unit_id, profile_id) values (state_unit, p_profile);
  end if;
  insert into public.audit_log (actor_id, event, target_id, from_unit_id, to_unit_id)
  values (caller, 'member_moved', p_profile, p_team, state_unit);
  return true;
end;
$$;

-- 6. O aviso e a exportação ---------------------------------------------------------------------------------------------
-- O último remanejamento da própria pessoa nos últimos 14 dias: só a regional e a data, sem quem remanejou.
create function public.my_relocation()
returns table (unit_name text, relocated_at timestamptz)
language sql
stable
security definer
set search_path = ''
as $$
  select u.name, a.created_at
  from public.audit_log as a
  join public.units as u on u.id = a.to_unit_id
  where a.target_id = (select auth.uid()) and a.event = 'member_relocated' and a.created_at > now() - interval '14 days'
  order by a.created_at desc, a.id desc
  limit 1;
$$;
revoke execute on function public.my_relocation() from public, anon;
grant execute on function public.my_relocation() to authenticated;

create or replace function public.export_own_data()
returns jsonb
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  caller uuid := (select auth.uid());
  max_per_hour constant integer := 5;
begin
  if caller is null then
    raise exception 'sessão obrigatória' using errcode = 'insufficient_privilege';
  end if;

  perform pg_advisory_xact_lock(hashtextextended('export_own_data:' || caller::text, 0));
  if (
    select count(*) from public.audit_log as a
    where a.actor_id = caller
      and a.event = 'data_exported'
      and a.created_at > now() - interval '1 hour'
  ) >= max_per_hour then
    raise exception 'limite de exportações por hora atingido'
      using errcode = 'program_limit_exceeded';
  end if;

  insert into public.audit_log (actor_id, event, target_id)
  values (caller, 'data_exported', caller);

  return jsonb_build_object(
    'profile', (
      select jsonb_build_object(
        'display_name_enc', p.display_name_enc,
        'municipality_code', p.municipality_code,
        'municipality_name', m.name,
        'state_code', p.state_code,
        'district_code', p.district_code,
        'district_name', d.name,
        'neighborhood_enc', p.neighborhood_enc,
        'status', p.status,
        'access_status', p.access_status,
        'consent_version', p.consent_version,
        'consent_at', p.consent_at,
        'profile_completed_at', p.profile_completed_at,
        'created_at', p.created_at,
        'updated_at', p.updated_at
      )
      from public.profiles as p
      left join public.municipalities as m on m.code = p.municipality_code
      left join public.districts as d on d.code = p.district_code
      where p.id = caller
    ),
    'contact', (
      select jsonb_build_object(
        'whatsapp_enc', c.whatsapp_enc,
        'social_links_enc', c.social_links_enc,
        'updated_at', c.updated_at
      )
      from public.profile_contacts as c
      where c.profile_id = caller
    ),
    'profile_photo', (
      select jsonb_build_object('photo_enc', f.photo_enc, 'updated_at', f.updated_at)
      from public.profile_photos as f
      where f.profile_id = caller
    ),
    'background', (
      select jsonb_build_object(
        'education_level_enc', b.education_level_enc,
        'education_detail_enc', b.education_detail_enc,
        'occupation_enc', b.occupation_enc,
        'updated_at', b.updated_at
      )
      from public.profile_background as b
      where b.profile_id = caller
    ),
    'academy_years', coalesce((
      select jsonb_agg(jsonb_build_object(
        'year_enc', y.year_enc,
        'state', y.state,
        'declared_at', y.declared_at,
        'decided_at', y.decided_at
      ) order by y.declared_at, y.year_hmac)
      from public.profile_academy_years as y
      where y.profile_id = caller
    ), '[]'::jsonb),
    'memberships', coalesce((
      select jsonb_agg(jsonb_build_object(
        'unit_name', u.name,
        'unit_type', t.label,
        'member_role', um.member_role,
        'joined_at', um.joined_at,
        'left_at', um.left_at,
        'left_reason', um.left_reason
      ) order by um.joined_at, um.id)
      from public.unit_members as um
      join public.units as u on u.id = um.unit_id
      join public.unit_types as t on t.id = u.type_id
      where um.profile_id = caller
    ), '[]'::jsonb),
    'house_memberships', coalesce((
      select jsonb_agg(jsonb_build_object(
        'house_key', h.house_key,
        'join_method', h.join_method,
        'consent_version', h.consent_version,
        'joined_at', h.joined_at,
        'accepted_at', h.accepted_at,
        'left_at', h.left_at
      ) order by h.joined_at, h.id)
      from public.house_members as h
      where h.profile_id = caller
    ), '[]'::jsonb),
    'questionnaire_consents', coalesce((
      select jsonb_agg(jsonb_build_object(
        'term_version', q.term_version,
        'consented_at', q.consented_at
      ) order by q.consented_at, q.term_version)
      from public.questionnaire_consents as q
      where q.profile_id = caller
    ), '[]'::jsonb),
    'consent_acceptances', coalesce((
      select jsonb_agg(jsonb_build_object(
        'version', c.version,
        'accepted_at', c.accepted_at
      ) order by c.accepted_at, c.version)
      from public.consent_acceptances as c
      where c.user_id = caller
    ), '[]'::jsonb),
    'roles', coalesce((
      select jsonb_agg(jsonb_build_object(
        'role', r.role,
        'unit_name', u.name,
        'unit_type', t.label,
        'house_key', r.house_key,
        'granted_at', r.granted_at,
        'revoked_at', r.revoked_at
      ) order by r.granted_at, r.id)
      from public.role_assignments as r
      join public.units as u on u.id = r.unit_id
      join public.unit_types as t on t.id = u.type_id
      where r.profile_id = caller
    ), '[]'::jsonb),
    'questionnaire_result', (
      select jsonb_build_object(
        'house_key', r.house_key,
        'totem_enc', r.totem_enc,
        'totem_state', r.totem_state,
        'scores_enc', r.scores_enc,
        'answers_enc', r.answers_enc,
        'term_version', r.term_version,
        'source', r.source,
        'created_at', r.created_at
      )
      from public.questionnaire_results as r
      where r.profile_id = caller
    ),
    'house_analysis_requests', coalesce((
      select jsonb_agg(jsonb_build_object(
        'status', q.status,
        'resolution', q.resolution,
        'term_version', q.term_version,
        'kind', q.kind,
        'tied_axes', q.tied_axes,
        'answers_enc', q.answers_enc,
        'created_at', q.created_at,
        'resolved_at', q.resolved_at
      ) order by q.created_at, q.id)
      from public.house_analysis_requests as q
      where q.profile_id = caller
    ), '[]'::jsonb),
    'questionnaire_access_grants', coalesce((
      select jsonb_agg(jsonb_build_object(
        'unit_name', u.name,
        'unit_type', t.label,
        'granted_at', g.granted_at,
        'revoked_at', g.revoked_at
      ) order by g.granted_at, g.id)
      from public.questionnaire_data_grants as g
      join public.units as u on u.id = g.unit_id
      join public.unit_types as t on t.id = u.type_id
      where g.grantee_id = caller
    ), '[]'::jsonb),
    'skills', coalesce((
      select jsonb_agg(jsonb_build_object('name', s.name, 'category', s.category) order by s.name)
      from public.profile_skills as ps
      join public.skills as s on s.id = ps.skill_id
      where ps.profile_id = caller
    ), '[]'::jsonb),
    'skill_suggestions', coalesce((
      select jsonb_agg(jsonb_build_object(
        'name', q.name,
        'status', q.status,
        'created_at', q.created_at,
        'decided_at', q.decided_at
      ) order by q.created_at, q.id)
      from public.skill_suggestions as q
      where q.profile_id = caller
    ), '[]'::jsonb),
    -- Remanejamentos (ADR 0028 §5): origem, destino e data, sem quem autorizou.
    'relocations', coalesce((
      select jsonb_agg(jsonb_build_object('from_unit', fu.name, 'to_unit', tu.name, 'relocated_at', a.created_at)
                       order by a.created_at, a.id)
      from public.audit_log as a
      left join public.units as fu on fu.id = a.from_unit_id
      left join public.units as tu on tu.id = a.to_unit_id
      where a.target_id = caller and a.event = 'member_relocated'
    ), '[]'::jsonb),
    'audit_events', coalesce((
      select jsonb_agg(jsonb_build_object(
        'event', a.event,
        'reason', a.reason,
        'term_version', a.term_version,
        'house_key', a.house_key,
        'created_at', a.created_at
      ) order by a.created_at, a.id)
      from public.audit_log as a
      where (a.target_id = caller
             or (a.actor_id = caller and a.event in ('house_accepted', 'questionnaire_consented', 'consent_accepted')))
        -- Os pedidos de contato vão em `contact_requests`, do lado de cada um: aqui a recusa e a data dela
        -- chegariam a quem pediu (#534).
        and a.event not in ('contact_requested', 'contact_granted', 'contact_refused', 'contact_revoked')
    ), '[]'::jsonb),
    'contact_views', coalesce((
      select jsonb_agg(jsonb_build_object(
        'viewer_id', a.actor_id,
        'viewer_name_enc', p.display_name_enc,
        'kind', case when a.event = 'activity_links_viewed' then 'activity_links' else a.reason end,
        'viewed_at', a.created_at
      ) order by a.created_at, a.id)
      from public.audit_log as a
      left join public.profiles as p on p.id = a.actor_id
      where a.target_id = caller
        and a.event in ('contact_viewed', 'activity_links_viewed')
    ), '[]'::jsonb),
    -- Pedidos de contato (#534): do lado de quem baixa. A outra ponta não vai (nem id nem nome). Quem pediu vê o
    -- mesmo da tela (recusa silenciosa): pendente (no prazo, pendente ou recusado), liberado (com os tipos) ou não
    -- liberado, e só a data do pedido. O dono vê a situação (o pendente fora do prazo como expirado) e as duas datas.
    'contact_requests', coalesce((
      select jsonb_agg(x.item order by x.created_at, x.id)
      from (
        select r.id, r.created_at, jsonb_build_object(
          'side', 'owner',
          'status', case when r.status = 'pending' and r.created_at <= now() - app.contact_request_window()
                         then 'expired' else r.status end,
          'kinds', to_jsonb(r.kinds),
          'created_at', r.created_at,
          'decided_at', r.decided_at
        ) as item
        from public.contact_requests as r
        where r.owner_id = caller
        union all
        select r.id, r.created_at, jsonb_build_object(
          'side', 'requester',
          'status', case when r.status = 'granted' then 'granted'
                         when r.status in ('pending', 'refused') and r.created_at > now() - app.contact_request_window()
                           then 'pending'
                         else 'not_granted' end,
          'kinds', to_jsonb(case when r.status = 'granted' then r.kinds else '{}'::text[] end),
          'created_at', r.created_at,
          'decided_at', null
        )
        from public.contact_requests as r
        where r.requester_id = caller
      ) as x
    ), '[]'::jsonb),
    'problem_reports', coalesce((
      select jsonb_agg(jsonb_build_object(
        'route', pr.route, 'message', pr.message, 'status', pr.status, 'created_at', pr.created_at
      ) order by pr.created_at, pr.id)
      from public.problem_reports as pr
      where pr.reporter_id = caller
    ), '[]'::jsonb),
    -- Portfólio (#70): o `id` vai para o app decifrar o link (AAD).
    'portfolio_items', coalesce((
      select jsonb_agg(jsonb_build_object(
        'id', pi.id, 'url_enc', pi.url_enc, 'kind', pi.kind, 'title', pi.title, 'created_at', pi.created_at
      ) order by pi.position)
      from public.portfolio_items as pi
      where pi.profile_id = caller
    ), '[]'::jsonb),
    'badge_prefs', coalesce((
      select jsonb_agg(jsonb_build_object('badge_kind', b.badge_kind, 'position', b.position, 'shown', b.shown) order by b.position)
      from public.profile_badge_prefs as b
      where b.profile_id = caller
    ), '[]'::jsonb),
    'team_tasks', coalesce((
      select jsonb_agg(jsonb_build_object(
        'team', u.name, 'mission', t.title, 'title', k.title, 'description', k.description, 'due_on', k.due_on,
        'status', k.status, 'created_at', k.created_at, 'delivered_at', k.delivered_at, 'approved_at', k.approved_at
      ) order by k.created_at, k.id)
      from public.team_tasks as k
      join public.team_missions as t on t.id = k.mission_id
      join public.units as u on u.id = k.unit_id
      where k.assignee_id = caller
    ), '[]'::jsonb),
    'team_missions', coalesce((
      select jsonb_agg(jsonb_build_object(
        'team', u.name, 'title', t.title, 'description', t.description, 'due_on', t.due_on, 'status', t.status,
        'created_at', t.created_at, 'closed_at', t.closed_at
      ) order by t.created_at, t.id)
      from public.team_missions as t
      join public.units as u on u.id = t.unit_id
      where t.owner_id = caller
    ), '[]'::jsonb),
    'team_events', coalesce((
      select jsonb_agg(jsonb_build_object(
        'team', u.name, 'event', e.event, 'by_you', e.actor_id is not distinct from caller,
        'about_you', e.subject_id is not distinct from caller, 'old_due_on', e.old_due_on, 'new_due_on', e.new_due_on,
        'refusal_reason', case when e.subject_id = caller then e.refusal_reason end, 'created_at', e.created_at
      ) order by e.created_at, e.id)
      from public.team_task_events as e
      left join public.units as u on u.id = e.unit_id
      where e.actor_id = caller or e.subject_id = caller
    ), '[]'::jsonb),
    -- Pedidos de troca de equipe (#607): de onde, para onde (nulo = qualquer outra), situação e datas.
    'team_swap_requests', coalesce((
      select jsonb_agg(jsonb_build_object(
        'from_team', f.name, 'to_team', t.name, 'status', r.status, 'created_at', r.created_at, 'closed_at', r.closed_at
      ) order by r.created_at, r.id)
      from public.team_swap_requests as r
      join public.units as f on f.id = r.from_team_id
      left join public.units as t on t.id = r.to_team_id
      where r.profile_id = caller
    ), '[]'::jsonb),
    -- Novidades marcadas como lidas (#307): o título e quando.
    'news_reads', coalesce((
      select jsonb_agg(jsonb_build_object('title', n.title, 'read_at', r.read_at) order by r.read_at, n.id)
      from public.news_reads as r
      join public.news as n on n.id = r.news_id
      where r.profile_id = caller
    ), '[]'::jsonb),
    -- Mensagens diretas (ADR 0023): as visíveis na caixa, cifradas; o app decifra o texto e o nome do outro.
    'messages', coalesce((
      select jsonb_agg(jsonb_build_object(
        'id', m.id, 'from_me', m.sender_id is not distinct from caller, 'other_id', cp.peer_id,
        'other_name_enc', o.display_name_enc, 'body_enc', m.body_enc, 'created_at', m.created_at, 'read_at', m.read_at,
        'erased', m.erased_at is not null
      ) order by m.created_at, m.id)
      from public.conversation_participants as cp
      join public.messages as m on m.conversation_id = cp.conversation_id and m.created_at > app.message_cutoff()
      left join public.profiles as o on o.id = cp.peer_id
      where cp.profile_id = caller
        and not exists (select 1 from public.message_hidden as h where h.message_id = m.id and h.profile_id = caller)
    ), '[]'::jsonb),
    -- Quem a pessoa bloqueou. Quem a bloqueou não aparece em lugar nenhum.
    'blocked_members', coalesce((
      select jsonb_agg(jsonb_build_object('id', b.blocked_id, 'name_enc', o.display_name_enc, 'created_at', b.created_at)
        order by b.created_at, b.blocked_id)
      from public.message_blocks as b
      join public.profiles as o on o.id = b.blocked_id
      where b.blocker_id = caller
    ), '[]'::jsonb),
    'message_reports', coalesce((
      select jsonb_agg(jsonb_build_object(
        'about', case when r.message_id is null then 'conversation' else 'message' end,
        'reason', r.reason, 'status', r.status, 'created_at', r.created_at
      ) order by r.created_at, r.id)
      from public.message_reports as r
      where r.reporter_id = caller
    ), '[]'::jsonb),
    -- Medalhas recebidas (#34), inclusive as revogadas.
    'badges', coalesce((
      select jsonb_agg(jsonb_build_object(
        'name', b.name, 'unit', u.name, 'seq', a.seq, 'reason', a.reason, 'awarded_at', a.awarded_at,
        'revoked_at', a.revoked_at, 'revoked_reason', a.revoked_reason, 'shown', a.shown, 'position', a.position
      ) order by a.awarded_at, a.id)
      from public.profile_badges as a
      join public.badges as b on b.id = a.badge_id
      join public.units as u on u.id = b.scope_unit_id
      where a.profile_id = caller
    ), '[]'::jsonb),
    -- Medalhas que a pessoa concedeu: só o nome da medalha e a data, sem ids nem quem recebeu.
    'badges_granted', coalesce((
      select jsonb_agg(jsonb_build_object('name', b.name, 'awarded_at', a.awarded_at) order by a.awarded_at, a.id)
      from public.profile_badges as a
      join public.badges as b on b.id = a.badge_id
      where a.awarded_by = caller
    ), '[]'::jsonb),
    -- Atividades (#527): as que respondeu ou recebeu sozinha. A origem sai do alvo; sem ids de terceiros.
    'activities', coalesce((
      select jsonb_agg(jsonb_build_object(
        'title', a.title, 'origin', case when a.house_key is not null then 'house' when u.parent_id is null then 'national' when exists (select 1 from public.unit_types as y where y.id = u.type_id and y.key = 'region') then 'region' else 'state' end,
        'due_on', a.due_on, 'status', coalesce(r.status, 'todo'), 'refusal_reason', r.refusal_reason,
        'delivered_at', r.delivered_at, 'approved_at', r.approved_at, 'course', c.activity_id is not null,
        'return_reason', r.return_reason
      ) order by a.created_at, a.id)
      from public.activities as a
      join public.units as u on u.id = a.unit_id
      left join public.activity_courses as c on c.activity_id = a.id
      left join public.activity_responses as r on r.activity_id = a.id and r.profile_id = caller
      where a.assignee_id = caller or r.profile_id = caller
    ), '[]'::jsonb),
    'activities_created', coalesce((
      select jsonb_agg(jsonb_build_object('title', a.title, 'due_on', a.due_on, 'status', a.status, 'created_at', a.created_at,
          'course', case when c.activity_id is not null then jsonb_build_object('format', c.format, 'audience', c.audience,
            'url', c.url, 'place', c.place, 'starts_at', c.starts_at, 'ends_at', c.ends_at) end)
        order by a.created_at, a.id)
      from public.activities as a
      left join public.activity_courses as c on c.activity_id = a.id
      where a.created_by = caller
    ), '[]'::jsonb),
    'activity_events', coalesce((
      select jsonb_agg(jsonb_build_object(
        'event', e.event, 'actor', coalesce(e.actor_id = caller, false), 'subject', coalesce(e.subject_id = caller, false),
        'old_due_on', e.old_due_on, 'new_due_on', e.new_due_on, 'reason', e.reason, 'created_at', e.created_at
      ) order by e.id)
      from public.activity_events as e
      where e.actor_id = caller or e.subject_id = caller
    ), '[]'::jsonb),
    -- Links das redes (#742): os que a pessoa mandou e ainda não foram apagados; o servidor decifra.
    'activity_links', coalesce((
      select jsonb_agg(jsonb_build_object('activity_id', l.activity_id, 'network', l.network, 'url_enc', l.url_enc,
          'updated_at', l.updated_at) order by l.activity_id, l.network)
      from public.activity_response_links as l
      where l.profile_id = caller
    ), '[]'::jsonb)
  );
end;
$$;
