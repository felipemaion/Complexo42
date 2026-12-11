-- Ajustes de regiões (#536), das revisões do #535, #538 e #539.
--
-- 1. `public.create_region`: nome repetido entre as regiões ativas do estado é PT409 `region_name_taken` (comparado por
--    `app.norm_text`: espaços, caixa e acentos). O NBSP (e os outros espaços sem quebra) vira espaço antes de aparar;
--    os caracteres de fora do ASCII ficam como escapes E'\uXXXX' no fonte. A trava do estado passa a `for no key update`
--    (serializa duas criações sem bloquear quem só referencia o estado). Sai o `is_active_member` repetido
--    (`has_scope_over` já o exige).
-- 2. `app.write_region_coverage`: município inteiro junto com distrito dele na mesma região é PT422
--    `coverage_area_overlap`. Vale para `set_region_coverage` e `set_state_coverage`, que gravam por ela.
-- 3. `app.reallocate_state` (a vigente, de 20261212030000, copiada): o resumo ganha `moved_teams` [{team, from, to}],
--    na prévia e no Salvar; `region_members` só na prévia.
-- 4. `app.tg_units_archive_with_coverage`: além da área (PT422 `region_has_coverage`), região com gente (vínculo
--    aberto) é PT409 `region_has_members` e com unidade ativa abaixo (equipe) é PT409 `region_has_teams`. Primeiro se
--    movem as pessoas e as equipes. Só para região (unidade que não é equipe, logo abaixo de um estado).

-- ---------------------------------------------------------------------------------------
-- 1. Criar região
-- ---------------------------------------------------------------------------------------
create or replace function public.create_region(p_state uuid, p_name text)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  caller uuid := (select auth.uid());
  -- NBSP, espaço de algarismo e NBSP estreito contam como espaço.
  clean text := btrim(regexp_replace(p_name, E'[\u00A0\u2007\u202F]', ' ', 'g'));
  state_path extensions.ltree;
  region_type uuid;
  new_id uuid;
begin
  select u.path into state_path from public.units as u
  where u.id = p_state and u.state_code is not null and u.status = 'active';
  if state_path is null then
    raise exception 'region_parent_invalid' using errcode = 'PT422';
  end if;
  if caller is null or not app.has_scope_over(state_path, array['manager']) then
    raise exception 'forbidden' using errcode = '42501';
  end if;
  -- Controle, hífen suave, larguras zero e marcas de direção, separador de palavra e invisíveis, isolamentos, BOM.
  if clean is null or char_length(clean) not between 2 and 80
     or clean ~ E'[[:cntrl:]\u00AD\u200B-\u200F\u202A-\u202E\u2060-\u2064\u2066-\u2069\uFEFF]' then
    raise exception 'region_name_invalid' using errcode = 'PT422';
  end if;
  select t.id into region_type from public.unit_types as t where t.key = 'region';
  if region_type is null then
    raise exception 'region_parent_invalid' using errcode = 'PT422';
  end if;
  -- Trava o estado: duas criações no mesmo estado não disputam o nome nem o slug. `no key update` não bloqueia quem só
  -- referencia o estado (cadastros, vínculos, cobertura).
  perform 1 from public.units as u where u.id = p_state for no key update;
  if exists (
    select 1 from public.units as u
    join public.unit_types as t on t.id = u.type_id
    where u.parent_id = p_state and u.status = 'active' and not t.is_team
      and app.norm_text(u.name) = app.norm_text(clean)
  ) then
    raise exception 'region_name_taken' using errcode = 'PT409';
  end if;
  insert into public.units (type_id, parent_id, slug, name, path)
  values (region_type, p_state, app.team_slug(clean, p_state), clean, 'x'::extensions.ltree)
  returning id into new_id;
  insert into public.audit_log (actor_id, event, target_id) values (caller, 'region_created', new_id);
  return new_id;
end;
$$;
comment on function public.create_region(uuid, text) is
  'Cria a região abaixo do estado (#528). Só manager do estado ou acima; nome repetido no estado é PT409 region_name_taken (#536); grava region_created no audit_log.';

-- ---------------------------------------------------------------------------------------
-- 2. Município inteiro com distrito dele
-- ---------------------------------------------------------------------------------------
create or replace function app.write_region_coverage(
  p_region uuid,
  p_municipalities integer[],
  p_districts integer[],
  p_audit_losses boolean default true
)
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
  -- O município inteiro já leva os distritos dele: pedir os dois na mesma região é um pedido incoerente (#536). Em
  -- regiões diferentes vale (o distrito prevalece sobre o município, para dividir a capital).
  if exists (select 1 from public.districts as d
             where d.code = any (p_districts) and d.municipality_code = any (p_municipalities)) then
    raise exception 'coverage_area_overlap' using errcode = 'PT422';
  end if;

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

  if p_audit_losses then
    for lost in
      select c.unit_id, count(*)::integer as areas
      from public.unit_coverage as c
      where c.unit_id <> p_region
        and ((c.district_code is null and c.municipality_code = any (p_municipalities))
          or (c.district_code is not null and c.district_code = any (p_districts)))
      group by c.unit_id
      order by c.unit_id
    loop
      insert into public.audit_log (actor_id, event, from_unit_id, to_unit_id, item_count)
      values (caller, 'region_coverage_changed', lost.unit_id, p_region, lost.areas);
    end loop;
  end if;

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

-- ---------------------------------------------------------------------------------------
-- 3. O resumo da realocação
-- ---------------------------------------------------------------------------------------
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
      where r.id = state_unit or (r.parent_id = state_unit and r.status = 'active' and not rt.is_team))) end;
end;
$$;
revoke execute on function app.reallocate_state(uuid, uuid[], jsonb, boolean) from public, anon, authenticated;

-- ---------------------------------------------------------------------------------------
-- 4. Arquivar região
-- ---------------------------------------------------------------------------------------
create or replace function app.tg_units_archive_with_coverage()
returns trigger
language plpgsql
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
    end if;
  end if;
  return new;
end;
$$;
