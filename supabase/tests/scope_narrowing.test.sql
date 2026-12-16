-- Recorte por coordenação (#661): `p_unit` em `list_waitlist` e `member_map` só estreita, e só para uma unidade em que
-- quem chama tem papel. Pessoas e regiões fictícias, só nesta transação.
begin;
create extension if not exists pgtap with schema extensions;

select plan(11);

insert into public.units (type_id, parent_id, slug, name, path)
select t.id, u.id, v.slug, v.slug, v.slug::extensions.ltree
from (values ('region', 'SP', 'qa661'), ('region', 'SP', 'qb661')) as v (type_key, state, slug)
join public.unit_types t on t.key = v.type_key
join public.units u on u.state_code = v.state;

create temp table people (name text primary key, id uuid not null unique);
insert into people
select name, ('00000000-0000-0000-0000-000000661' || lpad(n::text, 3, '0'))::uuid
from unnest(array['nat', 'two', 'a1', 'a2', 'a3', 'a4', 'a5', 'a6', 'wa', 'wb', 'w0']) with ordinality as x (name, n);
grant select on people to authenticated;

create function pg_temp.person(p_name text) returns uuid language sql stable as $$ select id from people where name = p_name $$;
create function pg_temp.unit(p_slug text) returns uuid language sql stable security definer as $$ select id from public.units where slug = p_slug $$;
create function pg_temp.root() returns uuid language sql stable security definer as $$ select id from public.units where parent_id is null $$;
create function pg_temp.login(p_name text) returns void language sql as $$
  select set_config('request.jwt.claims', json_build_object('sub', pg_temp.person(p_name), 'role', 'authenticated')::text, true)
$$;
-- Quem está na fila, por nome fictício (só os desta transação).
create function pg_temp.queue(p_unit uuid) returns text language sql as $$
  select coalesce(string_agg(p.name, ' ' order by p.name), '')
  from public.list_waitlist(200, null, null, p_unit) as w join people as p on p.id = w.profile_id
$$;
create function pg_temp.band(p_unit uuid) returns text language sql as $$
  select m.band from public.member_map('rmsp', p_unit) as m where m.area_code = 3547809
$$;

insert into auth.users (id, email) select id, name || '661@exemplo.org' from people;
insert into public.profiles (id, display_name_enc, municipality_code, consent_version)
select id, 'v1.AAAAAAAAAAAAAAAA.' || rpad(name, 22, 'x'), 3547809, 'v1' from people;
update public.profiles set access_status = 'active', status = 'active' where id in (select id from people);
update public.profiles set access_status = 'waitlisted' where id in (pg_temp.person('wa'), pg_temp.person('wb'), pg_temp.person('w0'));
insert into public.consent_acceptances (user_id, version) select id, app.current_consent_version() from people;
insert into public.house_members (profile_id, house_key, join_method, joined_at, accepted_at)
select id, 'esparta', 'self', now() - interval '8 days', now() - interval '8 days' from people;

update public.unit_members set left_at = now(), left_reason = 'moved' where profile_id in (select id from people) and left_at is null;
insert into public.unit_members (unit_id, profile_id)
select pg_temp.unit('qa661'), pg_temp.person(n) from unnest(array['a1', 'a2', 'a3', 'a4', 'a5', 'a6', 'wa']) as n;
insert into public.unit_members (unit_id, profile_id) values (pg_temp.unit('qb661'), pg_temp.person('wb'));

insert into public.role_assignments (profile_id, role, unit_id) values
  (pg_temp.person('nat'), 'manager', pg_temp.root()),
  (pg_temp.person('two'), 'manager', pg_temp.unit('qa661')),
  (pg_temp.person('two'), 'monitor', pg_temp.unit('qb661'));
delete from public.member_map_counts;

select ok(not has_function_privilege('anon', 'public.list_waitlist(integer, timestamptz, uuid, uuid)', 'execute'), 'anon não lê a fila');
select ok(not has_function_privilege('anon', 'public.member_map(text, uuid)', 'execute'), 'anon não chama o mapa');

set local role authenticated;

select pg_temp.login('two');
select is(pg_temp.queue(null), 'wa', 'sem recorte: a fila de quem é gestora de uma região');
select is(pg_temp.queue(pg_temp.unit('qa661')), 'wa', 'recorte na própria região');
select is(pg_temp.queue(pg_temp.unit('qb661')), '', 'onde o papel é de monitoria não há fila');
select is(pg_temp.band(null), '5–9', 'mapa sem recorte: soma as coordenações');
select is(pg_temp.band(pg_temp.unit('qb661')), '< 5', 'mapa recortado na monitoria: só ela');
select throws_ok($$ select * from public.member_map('rmsp', pg_temp.root()) $$, '42501', null, 'unidade sem papel próprio é recusada');

select pg_temp.login('nat');
select is(pg_temp.queue(pg_temp.root()), 'w0 wa wb', 'recorte na raiz: tudo, com quem ainda não tem unidade');
select is(pg_temp.queue(pg_temp.unit('qa661')), '', 'o recorte não aceita unidade sem papel próprio, mesmo abaixo');
select throws_ok($$ select * from public.member_map('rmsp', pg_temp.unit('qa661')) $$, '42501', null, 'nem o mapa: contagem por unidade menor não se abre');

select * from finish();
rollback;
