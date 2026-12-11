-- Salvar do mapa do estado contra base velha, e auditoria completa (#541, revisões do #548 e do #549).
-- 1. `public.state_coverage_version(p_state)`: a versão da cobertura do estado, um md5 de todas as áreas da UF e de
--    quem as cobre. A tela a lê junto com o mapa e a devolve na prévia e no Salvar.
-- 2. `public.set_state_coverage` ganha `p_expected_version` (obrigatório). Com a trava do estado tomada, se a versão de
--    agora for outra, recusa com PT409 `coverage_stale`: outra aba ou pessoa mudou o estado desde que a tela leu a base.
--    Fecha também o Salvar só com decisões, que manda a primeira região com a lista da base. O resumo traz `version`,
--    a da base depois da chamada, que a tela guarda depois de salvar.
-- 3. A auditoria do pedido do estado sai da foto de antes da gravação: um `region_coverage_changed` com `from_unit_id`
--    por par (região que ganhou, região que perdeu), em ordem de id. Antes, se a região que perdia a área era gravada
--    primeiro, a área já tinha saído dela quando a outra a tomava, e o evento "de onde veio" não saía.
--    Para isso `app.write_region_coverage` ganha `p_audit_losses` (padrão true, o de `set_region_coverage`).

-- ---------------------------------------------------------------------------------------
-- 1. A versão da cobertura do estado
-- ---------------------------------------------------------------------------------------
create function app.state_coverage_version_of(p_state_code char(2))
returns text
language sql
stable
security definer
set search_path = ''
as $$
  select md5(coalesce(string_agg(c.unit_id::text || ':' || c.municipality_code || ':' || coalesce(c.district_code, 0),
                                 ',' order by c.municipality_code, coalesce(c.district_code, 0), c.unit_id), ''))
  from public.unit_coverage as c
  join public.municipalities as m on m.code = c.municipality_code
  where m.state_code = p_state_code;
$$;
revoke execute on function app.state_coverage_version_of(char) from public, anon, authenticated;

create function public.state_coverage_version(p_state uuid)
returns text
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  state_uf char(2);
begin
  select u.state_code into state_uf
  from public.units as u
  where u.id = p_state and u.state_code is not null and app.has_scope_over(u.path, array['manager']);
  if state_uf is null then
    raise exception 'forbidden' using errcode = '42501';
  end if;
  return app.state_coverage_version_of(state_uf);
end;
$$;
comment on function public.state_coverage_version(uuid) is
  'A versão da cobertura do estado (#541), que o Salvar do mapa devolve (PT409 coverage_stale se mudou). Só manager do estado ou acima.';
revoke execute on function public.state_coverage_version(uuid) from public, anon;
grant execute on function public.state_coverage_version(uuid) to authenticated;

-- ---------------------------------------------------------------------------------------
-- 2. Gravar uma região, com a auditoria das perdas opcional
-- ---------------------------------------------------------------------------------------
drop function app.write_region_coverage(uuid, integer[], integer[]);
create function app.write_region_coverage(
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
revoke execute on function app.write_region_coverage(uuid, integer[], integer[], boolean) from public, anon, authenticated;

-- ---------------------------------------------------------------------------------------
-- 3. O pedido do estado: versão esperada e auditoria pela foto de antes
-- ---------------------------------------------------------------------------------------
drop function public.set_state_coverage(uuid, jsonb, jsonb, boolean);
create function public.set_state_coverage(
  p_state uuid,
  p_regions jsonb,
  p_expected_version text,
  p_team_decisions jsonb default '{}'::jsonb,
  p_dry_run boolean default false
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  caller uuid := (select auth.uid());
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

  -- A mesma trava de set_region_coverage: uma gravação por estado de cada vez. Com ela tomada, a versão não muda até o
  -- fim da transação; se já não é a que a tela leu, a tela partiu de uma base velha.
  perform pg_advisory_xact_lock(hashtext('region_coverage:' || state_uf));
  if p_expected_version is distinct from app.state_coverage_version_of(state_uf) then
    raise exception 'coverage_stale' using errcode = 'PT409';
  end if;

  begin
    mixed_before := app.mixed_team_ids(p_state);

    -- De onde veio cada área, pela foto de antes: um evento por (região que ganha, região que perde), em ordem de id.
    insert into public.audit_log (actor_id, event, from_unit_id, to_unit_id, item_count)
    select caller, 'region_coverage_changed', c.unit_id, e.key::uuid, count(*)::integer
    from jsonb_each(p_regions) as e
    join public.unit_coverage as c
      on c.unit_id <> e.key::uuid
     and ((c.district_code is null and c.municipality_code in (
             select x::integer from jsonb_array_elements_text(coalesce(e.value -> 'municipalities', '[]')) as x))
       or (c.district_code is not null and c.district_code in (
             select x::integer from jsonb_array_elements_text(coalesce(e.value -> 'districts', '[]')) as x)))
    group by e.key, c.unit_id
    order by e.key, c.unit_id;

    foreach region in array regions loop
      perform app.write_region_coverage(
        region,
        array(select x::integer from jsonb_array_elements_text(coalesce(p_regions -> region::text -> 'municipalities', '[]')) as x),
        array(select x::integer from jsonb_array_elements_text(coalesce(p_regions -> region::text -> 'districts', '[]')) as x),
        false);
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

  -- A versão da base depois da chamada (na prévia, a de antes): a tela a manda no próximo Salvar.
  return summary || jsonb_build_object('version', app.state_coverage_version_of(state_uf));
end;
$$;
comment on function public.set_state_coverage(uuid, jsonb, text, jsonb, boolean) is
  'Grava as áreas de várias regiões do estado e realoca uma vez (#541). Só manager do estado ou acima; p_dry_run é a prévia; p_expected_version vem de state_coverage_version (PT409 coverage_stale se o estado mudou).';
revoke execute on function public.set_state_coverage(uuid, jsonb, text, jsonb, boolean) from public, anon;
grant execute on function public.set_state_coverage(uuid, jsonb, text, jsonb, boolean) to authenticated;
