-- As regiões que perdem área no pedido vêm no resumo (#576, seguimento do #574).
--
-- A tela da região mostrava à vista as regiões que perdem área no pedido, e para isso lia a `unit_coverage` de todas as
-- regiões do estado e repetia a regra do banco; a leitura esbarra no `max_rows` (1000) do PostgREST em SP.
-- 1. `app.write_region_coverage` (a vigente, de 20261212040000, copiada) devolve as regiões que perdem área: as mesmas
--    do laço que audita a perda, que passa a rodar sempre (a auditoria continua só com `p_audit_losses`). Mudar o
--    tipo de retorno exige recriar a função; quem a chama com `perform` não muda.
-- 2. `app.apply_region_coverage`: o resumo de `set_region_coverage` ganha `losing_units` (uuid[], em ordem de id), na
--    prévia e no Salvar.

-- ---------------------------------------------------------------------------------------
-- 1. Gravar a cobertura da região, devolvendo quem perde área
-- ---------------------------------------------------------------------------------------
drop function app.write_region_coverage(uuid, integer[], integer[], boolean);

create function app.write_region_coverage(
  p_region uuid,
  p_municipalities integer[],
  p_districts integer[],
  p_audit_losses boolean default true
)
returns uuid[]
language plpgsql
security definer
set search_path = ''
as $$
declare
  caller uuid := (select auth.uid());
  is_changed boolean;
  lost record;
  losing uuid[] := '{}';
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
    return losing;
  end if;

  -- As outras regiões que perdem área: voltam para o resumo (`losing_units`, #576) e, se pedido, para a auditoria.
  for lost in
    select c.unit_id, count(*)::integer as areas
    from public.unit_coverage as c
    where c.unit_id <> p_region
      and ((c.district_code is null and c.municipality_code = any (p_municipalities))
        or (c.district_code is not null and c.district_code = any (p_districts)))
    group by c.unit_id
    order by c.unit_id
  loop
    losing := losing || lost.unit_id;
    if p_audit_losses then
      insert into public.audit_log (actor_id, event, from_unit_id, to_unit_id, item_count)
      values (caller, 'region_coverage_changed', lost.unit_id, p_region, lost.areas);
    end if;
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
  return losing;
end;
$$;
revoke execute on function app.write_region_coverage(uuid, integer[], integer[], boolean) from public, anon, authenticated;

-- ---------------------------------------------------------------------------------------
-- 2. O resumo da região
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
  state_unit uuid := (select u.parent_id from public.units as u where u.id = p_region);
  mixed_before uuid[] := app.mixed_team_ids(state_unit);
  losing uuid[];
  reallocation jsonb;
begin
  losing := app.write_region_coverage(p_region, p_municipalities, p_districts);
  reallocation := app.reallocate_state(state_unit, mixed_before, p_team_decisions, p_dry_run);
  return jsonb_build_object('areas', (select count(*) from public.unit_coverage as c where c.unit_id = p_region),
                            'losing_units', to_jsonb(losing))
         || reallocation;
end;
$$;
