-- Recorte por coordenação na busca de pessoas (#661): `p_scope` (e `p_house`, na coordenação de casa) estreita o
-- resultado ao que um papel próprio alcança; sem eles, como antes. As funções são recriadas para não haver duas
-- assinaturas. Autorização, limite por hora e auditoria são os mesmos.
--
-- Para desfazer: dropar as três funções daqui e recriar as duas buscas de 20261208400000_busca_por_turma.sql.

-- Quem a pessoa alcançaria tendo só o papel de `p_unit` (gestor; com `p_house`, coordenador daquela casa ali): o mesmo
-- recorte de `app.visible_people()`, um papel por vez. Sem esse papel próprio, ninguém.
create function app.scope_people(p_unit uuid, p_house text)
returns setof uuid
language sql
stable
security definer
set search_path = ''
as $$
  with mine as (
    select u.path
    from public.role_assignments as r
    join public.units as u on u.id = r.unit_id
    where r.profile_id = (select auth.uid()) and r.revoked_at is null and u.id = p_unit and app.is_active_member()
      and ((p_house is null and r.role = 'manager') or (r.role = 'house_coordinator' and r.house_key = p_house))
  ),
  territory as (
    select m.profile_id
    from mine as s
    join public.units as u on u.path operator(extensions.<@) s.path
    join public.unit_members as m on m.unit_id = u.id and m.left_at is null
    union
    select a.profile_id
    from mine as s
    join app.area_of_team_members() as a on a.area_path operator(extensions.<@) s.path
  )
  select t.profile_id
  from territory as t
  where p_house is null or exists (
    select 1 from public.house_members as h
    where h.profile_id = t.profile_id and h.house_key = p_house and h.left_at is null and h.accepted_at is not null
  )
$$;
revoke execute on function app.scope_people(uuid, text) from public, anon, authenticated;

drop function public.search_people_by_skills(uuid[], text, text, integer, integer, uuid, boolean, integer, integer, uuid, uuid[]);

create function public.search_people_by_skills(
  p_skill_ids uuid[],
  p_mode text default 'all',
  p_state text default null,
  p_municipality integer default null,
  p_district integer default null,
  p_unit uuid default null,
  p_no_team boolean default false,
  p_limit integer default 20,
  p_after_common integer default null,
  p_after_id uuid default null,
  p_cohort uuid[] default null,
  p_scope uuid default null,
  p_house text default null
)
returns table (
  profile_id uuid,
  display_name_enc text,
  state_code text,
  municipality_code integer,
  team_name text,
  common_count integer,
  skill_ids uuid[]
)
language plpgsql
security definer
set search_path = ''
as $$
declare
  caller uuid := (select auth.uid());
  ids uuid[];
  page_size integer;
  national boolean;
  whole boolean;
begin
  if caller is null then
    raise exception 'sessão obrigatória' using errcode = 'insufficient_privilege';
  end if;

  ids := array(select distinct x from unnest(p_skill_ids) as x where x is not null);
  if (cardinality(ids) = 0 and p_cohort is null) or cardinality(ids) > 5 or p_mode is null or p_mode not in ('all', 'any') then
    raise exception 'busca inválida' using errcode = 'invalid_parameter_value';
  end if;

  -- Quem não está liberado, ou não tem a casa, não busca: lista vazia, não erro.
  if not app.is_active_member() then
    return;
  end if;

  -- Trava por pessoa: duas buscas ao mesmo tempo não contam as mesmas linhas e passam juntas do limite (como em view_contact).
  perform pg_advisory_xact_lock(hashtextextended('search_people_by_skills:' || caller::text, 0));
  if (select count(*) from public.audit_log as a
      where a.actor_id = caller and a.event = 'skills_searched' and a.created_at > now() - interval '1 hour') >= 60 then
    raise exception 'limite de buscas por hora' using errcode = 'program_limit_exceeded';
  end if;
  insert into public.audit_log (actor_id, event) values (caller, 'skills_searched');

  page_size := greatest(1, least(coalesce(p_limit, 20), 50));
  national := app.manages_root();
  -- Recorte por coordenação (#661): a raiz não estreita nada (nem quem ainda não tem unidade).
  whole := p_scope is null or (p_house is null and national and exists (select 1 from public.units as u where u.id = p_scope and u.parent_id is null));

  -- Sem coordenação (de território ou de casa) não há quem achar: sai sem varrer as habilidades.
  if not national
    and not exists (select 1 from app.my_scopes())
    and not exists (
      select 1 from public.role_assignments as r
      where r.profile_id = caller and r.role = 'house_coordinator' and r.revoked_at is null
    )
  then
    return;
  end if;

  return query
  with scope as materialized (
    select v.id from app.visible_people() as v(id) where not national
  ),
  cohort as materialized (
    select distinct c.id from unnest(p_cohort) as c(id)
  ),
  narrowed as materialized (
    select n.id from app.scope_people(p_scope, p_house) as n(id) where not whole
  ),
  hits as (
    (
      select ps.profile_id as pid, count(*)::integer as common
      from public.profile_skills as ps
      where ps.skill_id = any (ids)
        and (national or ps.profile_id in (select s.id from scope as s))
        and (p_cohort is null or ps.profile_id in (select c.id from cohort as c))
      group by ps.profile_id
      having p_mode = 'any' or count(*) = cardinality(ids)
    )
    union all
    -- Só a turma: as pessoas dela, no escopo.
    select c.id, 0
    from cohort as c
    where cardinality(ids) = 0 and (national or c.id in (select s.id from scope as s))
  ),
  page as (
    select p.id, h.common
    from hits as h
    join public.profiles as p on p.id = h.pid
    where p.access_status = 'active' and p.status = 'active' -- o predicado de `app.is_active_profile`, sem chamada por linha
      and (whole or p.id in (select n.id from narrowed as n))
      and (p_state is null or p.state_code = p_state)
      and (p_municipality is null or p.municipality_code = p_municipality)
      and (p_district is null or p.district_code = p_district)
      and (p_unit is null or exists (
        select 1 from public.unit_members as m where m.profile_id = p.id and m.left_at is null and m.unit_id = p_unit
      ))
      and (not coalesce(p_no_team, false) or not exists (
        select 1
        from public.unit_members as m
        join public.units as u on u.id = m.unit_id
        join public.unit_types as t on t.id = u.type_id
        where m.profile_id = p.id and m.left_at is null and t.is_team
      ))
      and (p_after_common is null or p_after_id is null or h.common < p_after_common or (h.common = p_after_common and p.id > p_after_id))
    order by h.common desc, p.id
    limit page_size + 1
  )
  select
    p.id,
    p.display_name_enc,
    p.state_code::text,
    p.municipality_code,
    (
      select u.name
      from public.unit_members as m
      join public.units as u on u.id = m.unit_id
      join public.unit_types as t on t.id = u.type_id
      where m.profile_id = p.id and m.left_at is null and t.is_team
      limit 1
    ),
    g.common,
    array(select s.skill_id from public.profile_skills as s where s.profile_id = p.id order by s.skill_id)
  from page as g
  join public.profiles as p on p.id = g.id
  order by g.common desc, p.id;
end;
$$;

revoke execute on function public.search_people_by_skills(uuid[], text, text, integer, integer, uuid, boolean, integer, integer, uuid, uuid[], uuid, text) from public, anon;
grant execute on function public.search_people_by_skills(uuid[], text, text, integer, integer, uuid, boolean, integer, integer, uuid, uuid[], uuid, text) to authenticated;
comment on function public.search_people_by_skills(uuid[], text, text, integer, integer, uuid, boolean, integer, integer, uuid, uuid[], uuid, text) is
  'Busca de pessoas por habilidade (#23) e turma (#519): no banco, no escopo de quem chama, sem contato, paginada por cursor, 60 por hora, auditada.';

drop function public.search_people_name_candidates(uuid[], text, text, integer, uuid, boolean, uuid[]);

create function public.search_people_name_candidates(
  p_skill_ids uuid[] default null,
  p_mode text default 'all',
  p_state text default null,
  p_municipality integer default null,
  p_unit uuid default null,
  p_no_team boolean default false,
  p_cohort uuid[] default null,
  p_scope uuid default null,
  p_house text default null
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  ids uuid[];
  national boolean;
  whole boolean;
begin
  perform app.register_people_search('people_searched_by_name');
  ids := array(select distinct x from unnest(p_skill_ids) as x where x is not null);
  if cardinality(ids) > 5 or p_mode is null or p_mode not in ('all', 'any') then
    raise exception 'busca inválida' using errcode = 'invalid_parameter_value';
  end if;
  national := app.manages_root();
  whole := p_scope is null or (p_house is null and national and exists (select 1 from public.units as u where u.id = p_scope and u.parent_id is null));

  return (
    select coalesce(jsonb_agg(jsonb_build_array(p.id, p.display_name_enc)), '[]'::jsonb)
    from public.profiles as p
    where p.access_status = 'active' and p.status = 'active'
      and (p_state is null or p.state_code = p_state)
      and (p_municipality is null or p.municipality_code = p_municipality)
      and (cardinality(ids) = 0 or p.id in (
        select ps.profile_id from public.profile_skills as ps
        where ps.skill_id = any (ids)
        group by ps.profile_id
        having p_mode = 'any' or count(*) = cardinality(ids)
      ))
      and (p_unit is null or exists (
        select 1 from public.unit_members as m where m.profile_id = p.id and m.left_at is null and m.unit_id = p_unit
      ))
      and (not coalesce(p_no_team, false) or not exists (
        select 1 from public.unit_members as m
        join public.units as u on u.id = m.unit_id
        join public.unit_types as t on t.id = u.type_id
        where m.profile_id = p.id and m.left_at is null and t.is_team
      ))
      and (p_cohort is null or p.id in (select c.id from unnest(p_cohort) as c(id)))
      and (national or p.id in (select app.visible_people()))
      and (whole or p.id in (select app.scope_people(p_scope, p_house)))
  );
end;
$$;

revoke execute on function public.search_people_name_candidates(uuid[], text, text, integer, uuid, boolean, uuid[], uuid, text) from public, anon;
grant execute on function public.search_people_name_candidates(uuid[], text, text, integer, uuid, boolean, uuid[], uuid, text) to authenticated;
comment on function public.search_people_name_candidates(uuid[], text, text, integer, uuid, boolean, uuid[], uuid, text) is
  'Candidatos da busca por nome (#420, turma na #519): (id, nome cifrado) do escopo do gestor; o servidor decifra e filtra. Auditada, 60 por hora.';
