-- Recorte por coordenação (#662): `p_scope` nas buscas de pessoas só estreita, e só para um papel que
-- quem chama tem (casa: `p_house`). Pessoas e regiões fictícias, só nesta transação.
begin;
create extension if not exists pgtap with schema extensions;

select plan(12);

insert into public.units (type_id, parent_id, slug, name, path)
select t.id, u.id, v.slug, v.slug, v.slug::extensions.ltree
from (values ('region', 'SP', 'qa662'), ('region', 'SP', 'qb662')) as v (type_key, state, slug)
join public.unit_types t on t.key = v.type_key
join public.units u on u.state_code = v.state;

create temp table people (name text primary key, id uuid not null unique);
insert into people
select name, ('00000000-0000-0000-0000-000000662' || lpad(n::text, 3, '0'))::uuid
from unnest(array['nat', 'two', 'a1', 'a2', 'a3', 'a4', 'a5', 'a6', 'house', 'wa', 'wb', 'w0']) with ordinality as x (name, n);
grant select on people to authenticated;

create function pg_temp.person(p_name text) returns uuid language sql stable as $$ select id from people where name = p_name $$;
create function pg_temp.unit(p_slug text) returns uuid language sql stable security definer as $$ select id from public.units where slug = p_slug $$;
create function pg_temp.root() returns uuid language sql stable security definer as $$ select id from public.units where parent_id is null $$;
create function pg_temp.login(p_name text) returns void language sql as $$
  select set_config('request.jwt.claims', json_build_object('sub', pg_temp.person(p_name), 'role', 'authenticated')::text, true)
$$;
create function pg_temp.skill() returns uuid language sql stable security definer as $$ select id from public.skills order by id limit 1 $$;
-- Nomes fictícios achados pela habilidade e pela busca por nome, só entre os desta transação.
create function pg_temp.found(p_scope uuid, p_house text default null) returns text language sql as $$
  select coalesce(string_agg(p.name, ' ' order by p.name), '')
  from public.search_people_by_skills(array[pg_temp.skill()], 'all', null, null, null, null, false, 50, null, null, null, p_scope, p_house) as r
  join people as p on p.id = r.profile_id
$$;
create function pg_temp.named(p_scope uuid, p_house text default null) returns text language sql as $$
  select coalesce(string_agg(p.name, ' ' order by p.name), '')
  from jsonb_array_elements(public.search_people_name_candidates(null, 'all', null, null, null, false, null, p_scope, p_house)) as c
  join people as p on p.id = (c ->> 0)::uuid
$$;

insert into auth.users (id, email) select id, name || '662@exemplo.org' from people;
insert into public.profiles (id, display_name_enc, municipality_code, consent_version)
select id, 'v1.AAAAAAAAAAAAAAAA.' || rpad(name, 22, 'x'), 3547809, 'v1' from people;
update public.profiles set access_status = 'active', status = 'active' where id in (select id from people);
update public.profiles set access_status = 'waitlisted' where id in (pg_temp.person('wa'), pg_temp.person('wb'), pg_temp.person('w0'));
insert into public.consent_acceptances (user_id, version) select id, app.current_consent_version() from people;
insert into public.house_members (profile_id, house_key, join_method, joined_at, accepted_at)
select id, 'esparta', 'self', now() - interval '8 days', now() - interval '8 days' from people;

update public.unit_members set left_at = now(), left_reason = 'moved' where profile_id in (select id from people) and left_at is null;
insert into public.unit_members (unit_id, profile_id)
select pg_temp.unit('qa662'), pg_temp.person(n) from unnest(array['a1', 'a2', 'a3', 'a4', 'a5', 'a6', 'wa']) as n;
insert into public.unit_members (unit_id, profile_id) values (pg_temp.unit('qb662'), pg_temp.person('wb'));

insert into public.role_assignments (profile_id, role, unit_id) values
  (pg_temp.person('nat'), 'manager', pg_temp.root()),
  (pg_temp.person('two'), 'manager', pg_temp.unit('qa662')),
  (pg_temp.person('two'), 'monitor', pg_temp.unit('qb662'));
update public.profiles set access_status = 'active' where id in (pg_temp.person('wa'), pg_temp.person('wb'), pg_temp.person('w0'));
insert into public.role_assignments (profile_id, role, unit_id, house_key) values (pg_temp.person('house'), 'house_coordinator', pg_temp.unit('qb662'), 'esparta');
insert into public.profile_skills (profile_id, skill_id) select pg_temp.person(n), pg_temp.skill() from unnest(array['a1', 'wa', 'wb', 'w0']) as n;

select ok(not has_function_privilege('anon', 'public.search_people_by_skills(uuid[], text, text, integer, integer, uuid, boolean, integer, integer, uuid, uuid[], uuid, text)', 'execute'), 'anon não busca');
select ok(not has_function_privilege('authenticated', 'app.scope_people(uuid, text)', 'execute'), 'o alcance por papel não se chama direto');

set local role authenticated;

select pg_temp.login('two');
select is(pg_temp.found(null), 'a1 wa wb', 'sem recorte: o que já se via, com a região da monitoria');
select is(pg_temp.found(pg_temp.unit('qa662')), 'a1 wa', 'recorte na própria região');
select is(pg_temp.found(pg_temp.unit('qb662')), '', 'papel de monitoria não recorta a busca');
select is(pg_temp.found(pg_temp.root()), '', 'unidade sem papel próprio: ninguém');

select pg_temp.login('nat');
select is(pg_temp.found(pg_temp.root()), 'a1 w0 wa wb', 'recorte na raiz: todos, com quem não tem unidade');
select is(pg_temp.found(pg_temp.unit('qa662')), '', 'não abre recorte por unidade sem papel próprio');
select is(pg_temp.named(pg_temp.unit('qa662')), '', 'nem na busca por nome');

select pg_temp.login('house');
select is(pg_temp.found(pg_temp.unit('qb662'), 'esparta'), 'wb', 'coordenação de casa: a casa no território');
select is(pg_temp.found(pg_temp.unit('qb662'), 'outra'), '', 'casa que não coordena');
select is(pg_temp.found(pg_temp.unit('qb662')), '', 'sem a casa, não é papel de gestão');

select * from finish();
rollback;
