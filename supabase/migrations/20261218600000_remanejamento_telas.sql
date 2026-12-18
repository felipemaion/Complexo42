-- As leituras da tela "Remanejar" (#743, ADR 0028 §6, parte 3). As mesmas regras de `relocate_person`
-- (20261218500000), só para mostrar: a função de gravação confere de novo.
--
-- 1. `public.relocation_options(pessoa)`: nulo se quem chama não pode remanejar a pessoa (sem autoridade na origem, a
--    si mesmo, pessoa inativa ou sem vínculo). Senão, o nome cifrado (para a confirmação), a unidade atual, o papel que
--    impede (se houver) e os destinos: as regiões e os estados ativos onde quem chama tem escopo de `manager` (do
--    mesmo estado da origem) ou, para a Nacional, todos.
-- 2. `public.relocatable_people(ids)`: das pessoas do resultado da busca, as que quem chama pode remanejar.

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
  select i.id
  from unnest(p_ids[1:100]) as i (id)
  where public.relocation_options(i.id) is not null;
$$;
revoke execute on function public.relocatable_people(uuid[]) from public, anon;
grant execute on function public.relocatable_people(uuid[]) to authenticated;
