-- Nomes por lista de ids (#414, revisão): a mesma regra da RLS de `profiles` (`can_view_profile`), só para os ids
-- pedidos. Pessoas fictícias.
begin;
create extension if not exists pgtap with schema extensions;

select plan(6);

create temp table people (name text primary key, id uuid not null unique, mun int not null);
insert into people values
  ('sp_mgr', '00000000-0000-0000-0000-000000000c01', 3550308),
  ('plain',  '00000000-0000-0000-0000-000000000c02', 3550308),
  ('sp1',    '00000000-0000-0000-0000-000000000c03', 3550308),
  ('mg1',    '00000000-0000-0000-0000-000000000c04', 3106200);
insert into auth.users (id, email) select id, name || '.nomes@exemplo.invalid' from people;
create function pg_temp.person(p_name text) returns uuid language sql stable as $$ select id from people where name = p_name $$;
create function pg_temp.login(p_name text) returns void language sql as $$
  select set_config('request.jwt.claims', json_build_object('sub', pg_temp.person(p_name), 'role', 'authenticated')::text, true);
$$;
insert into public.municipalities (code, name, state_code) values (3106200, 'Belo Horizonte', 'MG') on conflict (code) do nothing;
insert into public.profiles (id, display_name_enc, municipality_code, consent_version)
select id, 'v1.AAAAAAAAAAAAAAAA.' || rpad(name, 22, 'B'), mun, 'v1' from people;
insert into public.consent_acceptances (user_id, version) select id, app.current_consent_version() from people on conflict do nothing;
update public.profiles set access_status = 'active', status = 'active', profile_completed_at = now() where id in (select id from people);
insert into public.role_assignments (profile_id, role, unit_id)
values (pg_temp.person('sp_mgr'), 'manager', (select id from public.units where path = 'br.sp'::extensions.ltree));
insert into public.houses (key, active) select 'n-' || id::text, true from people on conflict do nothing;
insert into public.house_members (profile_id, house_key, join_method, accepted_at)
select id, 'n-' || id::text, 'self', now() from people on conflict do nothing;
grant select on people to authenticated;

select ok(not has_function_privilege('anon', 'public.profile_names(uuid[])', 'execute'), 'anon não lê nomes');

set local role authenticated;
select pg_temp.login('sp_mgr');
select is(
  (select array_agg(n.id order by n.id) from public.profile_names(array[pg_temp.person('sp1'), pg_temp.person('mg1'), pg_temp.person('sp_mgr')]) as n),
  array[pg_temp.person('sp_mgr'), pg_temp.person('sp1')],
  'o gestor de SP recebe o nome de quem é de SP (e o próprio), não o de MG');
select is((select n.display_name_enc from public.profile_names(array[pg_temp.person('sp1')]) as n), 'v1.AAAAAAAAAAAAAAAA.' || rpad('sp1', 22, 'B'), 'devolve o nome cifrado da linha');
select pg_temp.login('plain');
select is((select array_agg(n.id) from public.profile_names(array[pg_temp.person('sp1'), pg_temp.person('plain')]) as n), array[pg_temp.person('plain')], 'o membro sem papel recebe só o próprio');
select is((select count(*) from public.profile_names(array[]::uuid[]))::integer, 0, 'lista vazia, nenhum nome');
select throws_ok(
  $$ select * from public.profile_names((select array_agg(gen_random_uuid()) from generate_series(1, 1001))) $$,
  '22023', null, 'mais de 1000 ids por chamada: recusa');
reset role;

select * from finish();
rollback;
