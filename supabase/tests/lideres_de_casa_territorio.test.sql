-- Líder de casa pela coordenação estadual e pela nacional (#540, item 9). O estadual nomeia e revoga no próprio estado
-- (decisão de 12/12/2026) e nas regiões abaixo dele, nunca em outro estado nem numa equipe; o nacional, na raiz, num
-- estado ou numa região. Para todos e por qualquer caminho (a função da tela ou a API direta), só quem é da casa e do
-- território. Pessoas fictícias, só nesta transação.
begin;
create extension if not exists pgtap with schema extensions;

select plan(42);

-- Uma região em SP com uma equipe e uma região em MG (os estados e a raiz vêm das migrations).
insert into public.units (type_id, parent_id, slug, name, path)
select t.id, u.id, v.slug, v.slug, v.slug::extensions.ltree
from public.unit_types as t, public.units as u, (values ('SP', 'abc540'), ('MG', 'bh540')) as v (uf, slug)
where t.key = 'region' and u.state_code = v.uf;
insert into public.units (type_id, parent_id, slug, name, path)
select t.id, u.id, 'eq540', 'eq540', 'eq540'::extensions.ltree
from public.unit_types as t, public.units as u where t.key = 'team' and u.slug = 'abc540';

create temp table people (name text primary key, id uuid not null unique, house text);
insert into people values
  ('nat',   '00000000-0000-0000-0000-000000540901', 'esparta'),  -- manager da raiz
  ('spm',   '00000000-0000-0000-0000-000000540902', 'esparta'),  -- manager de SP
  ('csp',   '00000000-0000-0000-0000-000000540903', 'esparta'),  -- de Esparta, na equipe da região de SP
  ('cmg',   '00000000-0000-0000-0000-000000540904', 'esparta'),  -- de Esparta, na região de MG
  ('outra', '00000000-0000-0000-0000-000000540905', 'atenas'),   -- de outra casa, na equipe da região de SP
  ('rsp',   '00000000-0000-0000-0000-000000540906', 'esparta');  -- coordenador regional (manager da região de SP)
grant select on people to authenticated;

insert into auth.users (id, email) select id, name || '540@exemplo.org' from people;
insert into public.profiles (id, display_name_enc, municipality_code, consent_version)
select id, 'v1.AAAAAAAAAAAAAAAA.' || rpad(name, 22, 'x'), 3550308, 'v1' from people;
update public.profiles set access_status = 'active', status = 'active' where id in (select id from people);
insert into public.consent_acceptances (user_id, version) select id, app.current_consent_version() from people;
insert into public.house_members (profile_id, house_key, join_method, joined_at, accepted_at)
select id, house, 'self', now() - interval '8 days', now() - interval '8 days' from people;

create function pg_temp.person(p_name text) returns uuid language sql stable as $$ select id from people where name = p_name $$;
create function pg_temp.unit(p_slug text) returns uuid language sql stable security definer as $$
  select id from public.units where slug = p_slug or state_code = p_slug limit 1
$$;
create function pg_temp.root() returns uuid language sql stable security definer as $$
  select id from public.units where parent_id is null
$$;
create function pg_temp.login(p_name text) returns void language sql as $$
  select set_config('request.jwt.claims', json_build_object('sub', pg_temp.person(p_name), 'role', 'authenticated')::text, true)
$$;
create function pg_temp.leaders(p_unit uuid) returns text[] language sql stable security definer as $$
  select coalesce(array_agg(p.name || ':' || r.house_key order by p.name), '{}')
  from public.role_assignments as r join people as p on p.id = r.profile_id
  where r.unit_id = p_unit and r.role = 'house_coordinator' and r.revoked_at is null
$$;

insert into public.role_assignments (profile_id, role, unit_id) values
  (pg_temp.person('nat'), 'manager', pg_temp.root()),
  (pg_temp.person('spm'), 'manager', pg_temp.unit('SP')),
  (pg_temp.person('rsp'), 'manager', pg_temp.unit('abc540'));
delete from public.unit_members where profile_id in (select id from people);
insert into public.unit_members (unit_id, profile_id, member_role) values
  (pg_temp.unit('eq540'), pg_temp.person('csp'), 'member'),
  (pg_temp.unit('eq540'), pg_temp.person('outra'), 'member'),
  (pg_temp.unit('bh540'), pg_temp.person('cmg'), 'member'),
  (pg_temp.unit('abc540'), pg_temp.person('rsp'), 'member');

select ok(app.house_leader_unit(pg_temp.unit('abc540')) and app.house_leader_unit(pg_temp.unit('SP'))
  and app.house_leader_unit(pg_temp.root()), 'região, estado e raiz aceitam líder de casa');
select ok(not app.house_leader_unit(pg_temp.unit('eq540')), 'a equipe não');
select ok(not has_function_privilege('anon', 'app.house_leader_unit(uuid)', 'execute'), 'anon não executa house_leader_unit');

set local role authenticated;

-- ---------------------------------------------------------------------------------------
-- O estadual: no próprio estado e nas regiões abaixo dele
-- ---------------------------------------------------------------------------------------
select pg_temp.login('spm');
select lives_ok($$ select public.grant_house_leader_by_email('csp540@exemplo.org', pg_temp.unit('abc540'), 'esparta') $$,
  'o estadual nomeia na região abaixo dele');
select is(pg_temp.leaders(pg_temp.unit('abc540')), array['csp:esparta'], '... e o papel foi concedido');
select lives_ok($$ select public.grant_house_leader_by_email('csp540@exemplo.org', pg_temp.unit('SP'), 'esparta') $$,
  'o estadual nomeia no próprio estado');
select is(pg_temp.leaders(pg_temp.unit('SP')), array['csp:esparta'], '... e o papel foi concedido');
select lives_ok($$ select public.grant_house_leader_by_email('rsp540@exemplo.org', pg_temp.unit('SP'), 'esparta') $$,
  'um coordenador regional do estado pode ser nomeado líder de casa do estado');
select is(pg_temp.leaders(pg_temp.unit('SP')), array['csp:esparta', 'rsp:esparta'], '... e o estado fica com dois líderes da casa');
select is((select public.grant_house_leader_by_email('cmg540@exemplo.org', pg_temp.unit('MG'), 'esparta')), 'not_confirmed',
  'em outro estado: não confirmado');
select is(pg_temp.leaders(pg_temp.unit('MG')), '{}'::text[], '... e ninguém é nomeado');
select is((select public.grant_house_leader_by_email('cmg540@exemplo.org', pg_temp.unit('bh540'), 'esparta')), 'not_confirmed',
  'região de outro estado: não confirmado');
select is(pg_temp.leaders(pg_temp.unit('bh540')), '{}'::text[], '... e ninguém é nomeado');
select is((select public.grant_house_leader_by_email('csp540@exemplo.org', pg_temp.unit('eq540'), 'esparta')), 'not_confirmed',
  'numa equipe: não confirmado');
select is(pg_temp.leaders(pg_temp.unit('eq540')), '{}'::text[], '... e ninguém é nomeado');
select throws_ok(
  $$ insert into public.role_assignments (profile_id, role, unit_id, house_key, granted_by)
     values (pg_temp.person('csp'), 'house_coordinator', pg_temp.unit('eq540'), 'esparta', pg_temp.person('spm')) $$,
  '42501', null, 'pela API direta, numa equipe também não');
select is((select public.grant_house_leader_by_email('outra540@exemplo.org', pg_temp.unit('SP'), 'esparta')), 'other_house',
  'de outra casa: diz que é a casa');
select is(pg_temp.leaders(pg_temp.unit('SP')), array['csp:esparta', 'rsp:esparta'], '... e não é nomeada');
select throws_ok(
  $$ insert into public.role_assignments (profile_id, role, unit_id, house_key, granted_by)
     values (pg_temp.person('outra'), 'house_coordinator', pg_temp.unit('SP'), 'esparta', pg_temp.person('spm')) $$,
  '42501', null, 'no próprio estado, pela API direta, quem não é da casa também não');
-- Abaixo da própria unidade, a regra da casa vale igual (decisão de 12/12/2026).
select is((select public.grant_house_leader_by_email('outra540@exemplo.org', pg_temp.unit('abc540'), 'esparta')), 'other_house',
  'na região abaixo, de outra casa: idem');
select is(pg_temp.leaders(pg_temp.unit('abc540')), array['csp:esparta'], '... e não é nomeada');
select throws_ok(
  $$ insert into public.role_assignments (profile_id, role, unit_id, house_key, granted_by)
     values (pg_temp.person('outra'), 'house_coordinator', pg_temp.unit('abc540'), 'esparta', pg_temp.person('spm')) $$,
  '42501', null, 'na região abaixo, pela API direta, quem não é da casa também não');

-- O motivo não revela nada de quem está fora do alcance: a pessoa de outro estado e o e-mail sem conta dão o mesmo.
select is((select public.grant_house_leader_by_email('cmg540@exemplo.org', pg_temp.unit('abc540'), 'esparta')), 'not_confirmed',
  'pessoa de outro estado, fora do alcance: não confirmado');
select is((select public.grant_house_leader_by_email('ninguem540@exemplo.org', pg_temp.unit('abc540'), 'esparta')), 'not_confirmed',
  'e-mail sem conta: a mesma resposta');
select is((select public.grant_house_leader_by_email('spm540@exemplo.org', pg_temp.unit('SP'), 'esparta')), 'not_confirmed',
  'a si mesmo: não confirmado');
select is((select public.grant_house_leader_by_email('csp540@exemplo.org', pg_temp.unit('abc540'), 'esparta')), 'already',
  'quem já é líder dessa casa ali: diz que já era');
select is(pg_temp.leaders(pg_temp.unit('abc540')), array['csp:esparta'], '... e o papel não se repete');
select ok(not has_function_privilege('anon', 'public.grant_house_leader_by_email(text, uuid, text)', 'execute'), 'anon não nomeia');

-- ---------------------------------------------------------------------------------------
-- O nacional: raiz, estado e região
-- ---------------------------------------------------------------------------------------
select pg_temp.login('nat');
select lives_ok($$ select public.grant_house_leader_by_email('cmg540@exemplo.org', pg_temp.unit('MG'), 'esparta') $$,
  'o nacional nomeia num estado');
select is(pg_temp.leaders(pg_temp.unit('MG')), array['cmg:esparta'], '... e o papel foi concedido');
select lives_ok($$ select public.grant_house_leader_by_email('cmg540@exemplo.org', pg_temp.unit('bh540'), 'esparta') $$,
  'o nacional nomeia numa região');
select is(pg_temp.leaders(pg_temp.unit('bh540')), array['cmg:esparta'], '... e o papel foi concedido');
select lives_ok($$ select public.grant_house_leader_by_email('cmg540@exemplo.org', pg_temp.root(), 'esparta') $$,
  'o nacional nomeia na raiz');
select is(pg_temp.leaders(pg_temp.root()), array['cmg:esparta'], '... e o papel foi concedido');
-- O nacional, abaixo da raiz, também só nomeia quem é da casa e do território.
select is((select public.grant_house_leader_by_email('outra540@exemplo.org', pg_temp.unit('SP'), 'esparta')), 'other_house',
  'o nacional, num estado, a quem é de outra casa: diz que é a casa');
select is((select public.grant_house_leader_by_email('cmg540@exemplo.org', pg_temp.unit('abc540'), 'esparta')), 'outside_territory',
  'o nacional, numa região, a quem é da casa mas de outro território: diz que é o território');
select is(pg_temp.leaders(pg_temp.unit('SP')) || pg_temp.leaders(pg_temp.unit('abc540')), array['csp:esparta', 'rsp:esparta', 'csp:esparta'],
  '... e ninguém é nomeado');
select throws_ok(
  $$ insert into public.role_assignments (profile_id, role, unit_id, house_key, granted_by)
     values (pg_temp.person('outra'), 'house_coordinator', pg_temp.unit('SP'), 'esparta', pg_temp.person('nat')) $$,
  '42501', null, 'o nacional, pela API direta, também não nomeia quem é de outra casa');
select throws_ok(
  $$ insert into public.role_assignments (profile_id, role, unit_id, house_key, granted_by)
     values (pg_temp.person('cmg'), 'house_coordinator', pg_temp.root(), 'atenas', pg_temp.person('nat')) $$,
  '42501', null, '... nem na raiz');

-- ---------------------------------------------------------------------------------------
-- Revogar: o estadual no próprio estado e abaixo, não em outro; o nacional em qualquer lugar
-- ---------------------------------------------------------------------------------------
select pg_temp.login('spm');
update public.role_assignments set revoked_at = now()
where role = 'house_coordinator' and unit_id in (pg_temp.unit('MG'), pg_temp.unit('bh540'));
select is(pg_temp.leaders(pg_temp.unit('MG')) || pg_temp.leaders(pg_temp.unit('bh540')), array['cmg:esparta', 'cmg:esparta'],
  'o estadual não revoga em outro estado');
update public.role_assignments set revoked_at = now()
where role = 'house_coordinator' and unit_id in (pg_temp.unit('SP'), pg_temp.unit('abc540'))
  and profile_id in (pg_temp.person('csp'));
select is(pg_temp.leaders(pg_temp.unit('SP')) || pg_temp.leaders(pg_temp.unit('abc540')), array['rsp:esparta'],
  'o estadual revoga no próprio estado e na região abaixo dele');
select pg_temp.login('nat');
update public.role_assignments set revoked_at = now()
where role = 'house_coordinator' and unit_id in (pg_temp.unit('SP'), pg_temp.unit('MG'), pg_temp.unit('bh540'));
select is(pg_temp.leaders(pg_temp.unit('SP')) || pg_temp.leaders(pg_temp.unit('MG')) || pg_temp.leaders(pg_temp.unit('bh540')), '{}'::text[],
  'o nacional revoga nos estados e na região');

select * from finish();
rollback;
