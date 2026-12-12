-- Cobertura das regiões (#528, ADR 0020).
--
-- A coordenação estadual desenha as regiões do estado: cada região cobre um conjunto de áreas (municípios inteiros ou
-- distritos). Esta migration só cria a cobertura e a forma de gravá-la; a alocação de quem se cadastra e a movimentação
-- dos membros quando a cobertura muda vêm depois (#528, PR seguinte).
--
-- 1. `unit_coverage`: região → município (distrito nulo) ou região → distrito. Uma área fica em UMA região só
--    (índices únicos parciais). A região é uma unidade ativa, que não é equipe, logo abaixo de uma unidade de estado, e
--    só cobre áreas da UF desse estado (gatilho). Região com áreas não se arquiva.
-- 2. `app.covering_unit(município, distrito)`: a região que cobre a área. O distrito coberto prevalece sobre o município
--    (permite dividir a capital); sem distrito coberto, vale o município; sem nada, nulo (a pessoa fica no estado).
-- 3. `app.can_set_coverage(região)`: gestor (manager) com escopo sobre o estado da região, ou seja, o estadual ou o
--    nacional. O coordenador da própria região não redesenha.
-- 4. `public.set_region_coverage(região, municípios, distritos)`: grava a lista inteira da região. Área que estava em
--    outra região do estado passa para esta. Grava `region_coverage_changed` no `audit_log` só com ids e contagens:
--    um evento da região (total de áreas) e um por região que perdeu áreas (quantas).
-- 5. RLS: lê quem coordena a região ou acima (`app.can_manage_unit`); ninguém grava direto.

-- ---------------------------------------------------------------------------------------
-- 1. unit_coverage
-- ---------------------------------------------------------------------------------------
create table public.unit_coverage (
  id uuid primary key default gen_random_uuid(),
  unit_id uuid not null references public.units (id) on delete restrict,
  municipality_code integer not null references public.municipalities (code),
  -- Nulo: o município inteiro. Preenchido: só este distrito do município.
  district_code integer,
  created_at timestamptz not null default now(),
  constraint unit_coverage_district_fk foreign key (municipality_code, district_code)
    references public.districts (municipality_code, code)
);

comment on table public.unit_coverage is
  'Áreas de cada região (#528, ADR 0020): município inteiro ou distrito. Uma área fica em uma região só.';

create unique index unit_coverage_municipality_key
  on public.unit_coverage (municipality_code) where district_code is null;
create unique index unit_coverage_district_key
  on public.unit_coverage (district_code) where district_code is not null;
create index unit_coverage_unit_id_idx on public.unit_coverage (unit_id);
-- Atende as duas chaves estrangeiras de área (município e município + distrito).
create index unit_coverage_area_idx on public.unit_coverage (municipality_code, district_code);

alter table public.unit_coverage enable row level security;
revoke all on public.unit_coverage from anon, authenticated;
grant select on public.unit_coverage to authenticated;

create policy unit_coverage_select on public.unit_coverage
  for select to authenticated
  using (app.can_manage_unit(unit_id));

-- A UF da região (a do estado logo acima), ou nulo se a unidade não pode ter cobertura.
create function app.coverage_state_of(p_unit uuid)
returns char(2)
language sql
stable
security definer
set search_path = ''
as $$
  select p.state_code
  from public.units as u
  join public.unit_types as t on t.id = u.type_id
  join public.units as p on p.id = u.parent_id
  where u.id = p_unit
    and u.status = 'active'
    and not t.is_team
    and p.state_code is not null;
$$;
revoke execute on function app.coverage_state_of(uuid) from public, anon, authenticated;

create function app.tg_unit_coverage_check()
returns trigger
language plpgsql
set search_path = ''
as $$
declare
  region_state char(2) := app.coverage_state_of(new.unit_id);
begin
  if region_state is null then
    raise exception 'coverage_unit_invalid' using errcode = 'PT422';
  end if;
  if (select m.state_code from public.municipalities as m where m.code = new.municipality_code)
     is distinct from region_state then
    raise exception 'coverage_outside_state' using errcode = 'PT422';
  end if;
  return new;
end;
$$;
revoke execute on function app.tg_unit_coverage_check() from public, anon, authenticated;

create trigger unit_coverage_check
  before insert or update on public.unit_coverage
  for each row execute function app.tg_unit_coverage_check();

-- Arquivar uma região com áreas deixaria a área sem dono visível; primeiro se tiram as áreas.
create function app.tg_units_archive_with_coverage()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if new.status = 'archived' and old.status <> 'archived'
     and exists (select 1 from public.unit_coverage as c where c.unit_id = new.id) then
    raise exception 'region_has_coverage' using errcode = 'PT422';
  end if;
  return new;
end;
$$;
revoke execute on function app.tg_units_archive_with_coverage() from public, anon, authenticated;

create trigger units_archive_with_coverage
  before update of status on public.units
  for each row execute function app.tg_units_archive_with_coverage();

-- ---------------------------------------------------------------------------------------
-- 2. A região que cobre uma área
-- ---------------------------------------------------------------------------------------
create function app.covering_unit(p_municipality integer, p_district integer)
returns uuid
language sql
stable
security definer
set search_path = ''
as $$
  select coalesce(
    (select c.unit_id from public.unit_coverage as c
     where p_district is not null and c.district_code = p_district),
    (select c.unit_id from public.unit_coverage as c
     where c.municipality_code = p_municipality and c.district_code is null)
  );
$$;
comment on function app.covering_unit(integer, integer) is
  'Região que cobre a área (#528): o distrito coberto prevalece sobre o município; nulo se nenhuma cobre.';
revoke execute on function app.covering_unit(integer, integer) from public, anon;
grant execute on function app.covering_unit(integer, integer) to authenticated;

-- ---------------------------------------------------------------------------------------
-- 3. Quem redesenha
-- ---------------------------------------------------------------------------------------
create function app.can_set_coverage(target_unit uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (
    select 1
    from public.units as u
    join public.units as p on p.id = u.parent_id
    where u.id = target_unit
      and p.state_code is not null
      and app.has_scope_over(p.path, array['manager'])
  );
$$;
comment on function app.can_set_coverage(uuid) is
  'Redesenha a cobertura da região (#528): manager com escopo sobre o estado da região (estadual ou nacional).';
revoke execute on function app.can_set_coverage(uuid) from public, anon;
grant execute on function app.can_set_coverage(uuid) to authenticated;

-- ---------------------------------------------------------------------------------------
-- 4. Gravar a cobertura (com o evento no audit_log)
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
  'region_coverage_changed'
));

alter table public.audit_log drop constraint audit_log_item_count_only_for_batches;
alter table public.audit_log add constraint audit_log_item_count_only_for_batches
  check ((event in ('allowlist_imported', 'members_attached_to_state', 'region_coverage_changed')) = (item_count is not null));

alter table public.audit_log drop constraint audit_log_units_only_for_moves;
alter table public.audit_log add constraint audit_log_units_only_for_moves
  check ((from_unit_id is null and to_unit_id is null) or event in ('member_moved', 'region_coverage_changed'));

-- Teto de áreas por chamada: acima dos municípios do maior estado somados aos distritos da maior capital.
create function app.coverage_max_areas()
returns integer
language sql
immutable
set search_path = ''
as $$ select 2000 $$;
revoke execute on function app.coverage_max_areas() from public, anon;

create function public.set_region_coverage(p_region uuid, p_municipalities integer[], p_districts integer[])
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  caller uuid := (select auth.uid());
  region_state char(2);
  municipalities integer[] := coalesce(p_municipalities, '{}');
  districts integer[] := coalesce(p_districts, '{}');
  lost record;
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

  -- As outras regiões que perdem áreas: um evento para cada, só com a contagem.
  for lost in
    select c.unit_id, count(*)::integer as areas
    from public.unit_coverage as c
    where c.unit_id <> p_region
      and ((c.district_code is null and c.municipality_code = any (municipalities))
        or (c.district_code is not null and c.district_code = any (districts)))
    group by c.unit_id
  loop
    insert into public.audit_log (actor_id, event, from_unit_id, to_unit_id, item_count)
    values (caller, 'region_coverage_changed', lost.unit_id, p_region, lost.areas);
  end loop;

  -- Saem as áreas desta região que não estão na lista nova e as áreas da lista nova que estavam em outra região.
  delete from public.unit_coverage as c
  where (c.unit_id = p_region
         and not ((c.district_code is null and c.municipality_code = any (municipalities))
               or (c.district_code is not null and c.district_code = any (districts))))
     or (c.unit_id <> p_region
         and ((c.district_code is null and c.municipality_code = any (municipalities))
           or (c.district_code is not null and c.district_code = any (districts))));

  insert into public.unit_coverage (unit_id, municipality_code)
  select p_region, a.code
  from (select distinct unnest(municipalities) as code) as a
  where not exists (
    select 1 from public.unit_coverage as c
    where c.unit_id = p_region and c.district_code is null and c.municipality_code = a.code);

  insert into public.unit_coverage (unit_id, municipality_code, district_code)
  select p_region, d.municipality_code, d.code
  from public.districts as d
  where d.code = any (districts)
    and not exists (
      select 1 from public.unit_coverage as c
      where c.unit_id = p_region and c.district_code = d.code);

  insert into public.audit_log (actor_id, event, to_unit_id, item_count)
  values (caller, 'region_coverage_changed', p_region,
          (select count(*)::integer from public.unit_coverage as c where c.unit_id = p_region));
end;
$$;
comment on function public.set_region_coverage(uuid, integer[], integer[]) is
  'Grava a lista inteira de áreas da região (#528). Só manager do estado ou acima; audit_log só com ids e contagens.';
revoke execute on function public.set_region_coverage(uuid, integer[], integer[]) from public, anon;
grant execute on function public.set_region_coverage(uuid, integer[], integer[]) to authenticated;
