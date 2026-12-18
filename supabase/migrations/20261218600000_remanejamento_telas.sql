-- As leituras da tela "Remanejar" (#743, ADR 0028 §6, parte 3). As mesmas regras de `relocate_person`
-- (20261218500000), só para mostrar: a função de gravação confere de novo.
--
-- 1. `public.relocation_options(pessoa)`: nulo se quem chama não pode remanejar a pessoa (sem autoridade na origem, a
--    si mesmo, pessoa inativa ou sem vínculo). Senão, o nome cifrado (para a confirmação), a unidade atual, o papel que
--    impede (se houver) e os destinos: as regiões e os estados ativos onde quem chama tem escopo de `manager` (do
--    mesmo estado da origem) ou, para a Nacional, todos.
-- 2. `public.relocatable_people(ids)`: das pessoas do resultado da busca, as que quem chama pode remanejar. Os destinos
--    de quem chama são montados uma vez só, não por pessoa.
-- 3. `public.relocation_preview(pessoa, destino)`: para a confirmação, a equipe atual, se a pessoa sai dela e quantas
--    tarefas abertas dela ali ficam sem responsável. A regra da equipe é a de `team_accepts` (20261218500000), agora em
--    `app.team_accepts_as`, que recebe a exceção hipotética; `team_accepts` passa a chamá-la com a exceção atual.

create function app.team_accepts_as(p_team uuid, p_profile uuid, p_override uuid)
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
             when p_override is not null then
               case when r.state_code is not null then app.unit_state_code(p_override) = r.state_code
                    else r.id = p_override end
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
revoke execute on function app.team_accepts_as(uuid, uuid, uuid) from public, anon, authenticated;

create or replace function app.team_accepts(p_team uuid, p_profile uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select app.team_accepts_as(p_team, p_profile, app.override_of(p_profile));
$$;

create function public.relocation_options(p_person uuid)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  caller uuid := (select auth.uid());
  origin public.units%rowtype;
  origin_uf char(2);
  national boolean;
  blocking text;
  targets jsonb;
begin
  if caller is null or p_person is null or p_person = caller or not app.is_active_profile(p_person)
     or not exists (select 1 from public.unit_members as m where m.profile_id = p_person and m.left_at is null) then
    return null;
  end if;
  select u.* into origin from public.units as u where u.id = app.home_unit(p_person);
  if origin.id is null then
    return null;
  end if;
  national := app.manages_root();
  if not national and not app.has_scope_over(origin.path, array['manager']) then
    return null;
  end if;
  origin_uf := app.unit_state_code(origin.id);

  select r.role into blocking
  from public.role_assignments as r
  join public.units as u on u.id = r.unit_id
  where r.profile_id = p_person and r.revoked_at is null and u.path operator(extensions.<@) origin.path
  order by r.role
  limit 1;

  select coalesce(jsonb_agg(jsonb_build_object('id', d.id, 'name', d.name, 'state', d.uf, 'is_state', d.is_state)
                            order by d.uf, not d.is_state, d.name), '[]'::jsonb)
  into targets
  from (
    select u.id, u.name, app.unit_state_code(u.id) as uf, u.state_code is not null as is_state, u.path
    from public.units as u
    join public.unit_types as t on t.id = u.type_id
    where u.status = 'active' and not t.is_team and u.id <> origin.id
  ) as d
  where d.uf is not null
    and (national or (d.uf = origin_uf and app.has_scope_over(d.path, array['manager'])));

  -- Sem destino possível (o coordenador regional só tem escopo na própria região), não há o que oferecer.
  if targets = '[]'::jsonb then
    return null;
  end if;
  return jsonb_build_object(
    'name_enc', (select p.display_name_enc from public.profiles as p where p.id = p_person),
    'current', origin.name,
    'blocking_role', blocking,
    'targets', targets
  );
end;
$$;
revoke execute on function public.relocation_options(uuid) from public, anon;
grant execute on function public.relocation_options(uuid) to authenticated;

create function public.relocatable_people(p_ids uuid[])
returns setof uuid
language sql
stable
security definer
set search_path = ''
as $$
  -- As mesmas regras de `relocation_options`, com os destinos de quem chama montados uma vez.
  with me as (
    select (select auth.uid()) as caller, app.manages_root() as national
  ), targets as materialized (
    select u.id, app.unit_state_code(u.id) as uf
    from public.units as u
    join public.unit_types as t on t.id = u.type_id
    cross join me
    where u.status = 'active' and not t.is_team and app.unit_state_code(u.id) is not null
      and (me.national or app.has_scope_over(u.path, array['manager']))
  ), people as (
    select i.id, app.home_unit(i.id) as origin
    from unnest(p_ids[1:100]) as i (id)
    cross join me
    where me.caller is not null and i.id <> me.caller and app.is_active_profile(i.id)
      and exists (select 1 from public.unit_members as m where m.profile_id = i.id and m.left_at is null)
  )
  select p.id
  from people as p
  join public.units as o on o.id = p.origin
  cross join me
  where (me.national or app.has_scope_over(o.path, array['manager']))
    and exists (
      select 1 from targets as d
      where d.id <> o.id and (me.national or d.uf = app.unit_state_code(o.id))
    );
$$;
revoke execute on function public.relocatable_people(uuid[]) from public, anon;
grant execute on function public.relocatable_people(uuid[]) to authenticated;

create function public.relocation_preview(p_person uuid, p_to uuid)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  options jsonb := public.relocation_options(p_person);
  team public.units%rowtype;
  stays boolean;
begin
  -- Só para quem pode remanejar a pessoa para esse destino.
  if options is null or not exists (select 1 from jsonb_array_elements(options->'targets') as e where e->>'id' = p_to::text) then
    return null;
  end if;
  select u.* into team
  from public.unit_members as m
  join public.units as u on u.id = m.unit_id
  join public.unit_types as t on t.id = u.type_id and t.is_team
  where m.profile_id = p_person and m.left_at is null;
  if team.id is null then
    return jsonb_build_object('team', null, 'leaves_team', false, 'open_tasks', 0);
  end if;
  -- A exceção que `relocate_person` gravaria: nenhuma, se o destino é a unidade da cobertura.
  stays := app.team_accepts_as(team.id, p_person, case when p_to = app.address_unit(p_person) then null else p_to end);
  return jsonb_build_object(
    'team', team.name,
    'leaves_team', not stays,
    -- As que `release_team_work` desatribui ao fechar o vínculo.
    'open_tasks', case when stays then 0 else (
      select count(*)::int from public.team_tasks as k
      where k.unit_id = team.id and k.assignee_id = p_person and k.status in ('todo', 'doing')
    ) end
  );
end;
$$;
revoke execute on function public.relocation_preview(uuid, uuid) from public, anon;
grant execute on function public.relocation_preview(uuid, uuid) to authenticated;
