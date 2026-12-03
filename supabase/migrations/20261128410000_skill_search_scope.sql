-- Busca por habilidade fora da gestão nacional (issue #415): `app.can_view_profile` era chamada em CADA candidato, antes
-- do `limit` — 8 s para o gestor de um estado com 50 mil perfis (83 s com 500 mil). Agora o escopo de quem chama é
-- calculado uma vez, em conjunto (`app.visible_people`, #420, mesma regra), e entra como filtro das habilidades. Quem não
-- coordena nada sai antes de ler `profile_skills` (a busca continua auditada e contada no limite). A equipe e as
-- habilidades de cada pessoa são montadas só para a página. Mesma assinatura e mesmas colunas.

create or replace function public.search_people_by_skills(
  p_skill_ids uuid[],
  p_mode text default 'all',
  p_state text default null,
  p_municipality integer default null,
  p_district integer default null,
  p_unit uuid default null,
  p_no_team boolean default false,
  p_limit integer default 20,
  p_after_common integer default null,
  p_after_id uuid default null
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
begin
  if caller is null then
    raise exception 'sessão obrigatória' using errcode = 'insufficient_privilege';
  end if;

  ids := array(select distinct x from unnest(p_skill_ids) as x where x is not null);
  if cardinality(ids) = 0 or cardinality(ids) > 5 or p_mode is null or p_mode not in ('all', 'any') then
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
  hits as (
    select ps.profile_id as pid, count(*)::integer as common
    from public.profile_skills as ps
    where ps.skill_id = any (ids)
      and (national or ps.profile_id in (select s.id from scope as s))
    group by ps.profile_id
    having p_mode = 'any' or count(*) = cardinality(ids)
  ),
  page as (
    select p.id, h.common
    from hits as h
    join public.profiles as p on p.id = h.pid
    where p.access_status = 'active' and p.status = 'active' -- o predicado de `app.is_active_profile`, sem chamada por linha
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
