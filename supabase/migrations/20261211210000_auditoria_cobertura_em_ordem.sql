-- Auditoria da cobertura em ordem estável (#541, revisão do #544). Só a ordem muda; as regras são as de
-- 20261211200000_cobertura_do_estado.sql.
-- 1. `app.write_region_coverage` grava um `region_coverage_changed` com `from_unit_id` por região que perdeu área, em
--    ordem de id da região (antes, a ordem do `group by`, que dependia do plano da consulta).
-- 2. `public.set_state_coverage` percorre as regiões do pedido em ordem de id, e não na ordem das chaves do jsonb.
-- `create or replace` mantém as permissões (`revoke`/`grant`) e o comentário das funções.

create or replace function app.write_region_coverage(p_region uuid, p_municipalities integer[], p_districts integer[])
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
    order by c.unit_id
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

create or replace function public.set_state_coverage(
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

  for entry in select e.key::uuid as id, e.value from jsonb_each(p_regions) as e order by e.key loop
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
