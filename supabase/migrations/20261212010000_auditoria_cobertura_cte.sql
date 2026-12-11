-- Cobertura do estado (#541), sugestão S1 da revisão do #551: a auditoria pela foto de antes em `set_state_coverage`
-- deixa a subconsulta correlacionada sobre todo o `unit_coverage` (um IN por linha) e passa a uma CTE: as áreas do
-- pedido expandidas uma vez, sem repetição, e juntadas por igualdade (`municipality_code` sem distrito e
-- `district_code`), cada uma pelo seu índice único. Mesmo resultado e mesma ordem dos eventos; o resto da função não muda.
-- Medido com 50 mil perfis em SP e 741 áreas trocadas entre duas regiões: a consulta da auditoria caiu de 16,5 ms para
-- 1,2 ms (`explain analyze`).

create or replace function public.set_state_coverage(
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
    -- As áreas do pedido são expandidas uma vez (sem repetição) e juntadas por igualdade, cada tipo pelo seu índice.
    with wanted as (
      select distinct e.key::uuid as unit_id, x::integer as code, false as is_district
      from jsonb_each(p_regions) as e, jsonb_array_elements_text(coalesce(e.value -> 'municipalities', '[]')) as x
      union
      select distinct e.key::uuid, x::integer, true
      from jsonb_each(p_regions) as e, jsonb_array_elements_text(coalesce(e.value -> 'districts', '[]')) as x
    ), lost as (
      select w.unit_id as to_unit, c.unit_id as from_unit
      from wanted as w
      join public.unit_coverage as c on c.municipality_code = w.code and c.district_code is null
      where not w.is_district and c.unit_id <> w.unit_id
      union all
      select w.unit_id, c.unit_id
      from wanted as w
      join public.unit_coverage as c on c.district_code = w.code
      where w.is_district and c.unit_id <> w.unit_id
    )
    insert into public.audit_log (actor_id, event, from_unit_id, to_unit_id, item_count)
    select caller, 'region_coverage_changed', l.from_unit, l.to_unit, count(*)::integer
    from lost as l
    group by l.to_unit, l.from_unit
    order by l.to_unit, l.from_unit;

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
