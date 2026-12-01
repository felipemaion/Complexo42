-- Participação anterior na Academia (issue #397): colunas novas de `public.profile_background`, `set_my_academy`,
-- `decide_academy` e `list_academy_pending`. A pessoa declara os anos (a lista, com a situação de cada ano, vai cifrada; em claro
-- só `academy_has_pending`, para filtrar a fila), a coordenação nacional decide ANO A ANO, e o banco protege contra corrida
-- comparando o valor anterior (`expected`). Ninguém escreve as colunas direto.
-- Pessoas fictícias, só dentro desta transação.
begin;
create extension if not exists pgtap with schema extensions;

select plan(38);

create temp table people (name text primary key, id uuid not null unique, email text not null);
insert into people values
  ('nat',  '00000000-0000-0000-0000-0000000000d1', 'nat@exemplo.org'),   -- gestora da raiz (coordenação nacional)
  ('reg',  '00000000-0000-0000-0000-0000000000d2', 'reg@exemplo.org'),   -- gestor da unidade A (lê, não decide)
  ('ana',  '00000000-0000-0000-0000-0000000000d3', 'ana@exemplo.org'),   -- membro da unidade A, declara
  ('beto', '00000000-0000-0000-0000-0000000000d4', 'beto@exemplo.org'),  -- membro da unidade B (irmã), sem escopo sobre a Ana
  ('susp', '00000000-0000-0000-0000-0000000000d5', 'susp@exemplo.org');  -- suspensa
insert into auth.users (id, email) select id, email from people;
create function pg_temp.person(p_name text) returns uuid language sql stable as $$ select id from people where name = p_name $$;
create function pg_temp.login(p_name text) returns void language sql as $$
  select set_config('request.jwt.claims', json_build_object('sub', pg_temp.person(p_name), 'role', 'authenticated')::text, true);
$$;
create function pg_temp.root() returns uuid language sql stable as $$ select id from public.units where parent_id is null $$;
create function pg_temp.ua() returns uuid language sql immutable as $$ select '00000000-0000-0000-0000-00000000e102'::uuid $$;
create function pg_temp.ub() returns uuid language sql immutable as $$ select '00000000-0000-0000-0000-00000000e103'::uuid $$;
create function pg_temp.enc(p_tag text) returns text language sql immutable as $$ select 'v1.AAAAAAAAAAAAAAAA.' || rpad(p_tag, 40, 'C') $$;
grant select on people to authenticated;

insert into public.profiles (id, display_name_enc, municipality_code, consent_version)
select id, 'v1.AAAAAAAAAAAAAAAA.BBBBBBBBBBBBBBBBBBBBBB', 3550308, 'v1' from people;
insert into public.consent_acceptances (user_id, version) select id, 'v1' from public.profiles on conflict do nothing;
update public.profiles set access_status = 'active', status = 'active' where id in (select id from people);
update public.profiles set status = 'suspended' where id = pg_temp.person('susp');

insert into public.houses (key, active) values ('casa-ac', true) on conflict do nothing;
insert into public.house_members (profile_id, house_key, join_method, accepted_at)
select id, 'casa-ac', 'self', now() from people;

insert into public.unit_types (key, label, level) values ('atest', 'Tipo teste', 9) on conflict do nothing;
insert into public.units (id, type_id, parent_id, slug, name, path)
select '00000000-0000-0000-0000-00000000e102', t.id, pg_temp.root(), 'aca', 'Filha A', 'x' from public.unit_types as t where t.key = 'atest';
insert into public.units (id, type_id, parent_id, slug, name, path)
select '00000000-0000-0000-0000-00000000e103', t.id, pg_temp.root(), 'acb', 'Filha B', 'x' from public.unit_types as t where t.key = 'atest';
-- Ao ativar a pessoa, um gatilho já pode ter aberto um vínculo (a unidade do estado): parte-se do zero.
delete from public.unit_members where profile_id in (select id from people);
insert into public.unit_members (profile_id, unit_id) values
  (pg_temp.person('ana'),  pg_temp.ua()),
  (pg_temp.person('reg'),  pg_temp.ua()),
  (pg_temp.person('beto'), pg_temp.ub()),
  (pg_temp.person('susp'), pg_temp.ua());
insert into public.role_assignments (profile_id, role, unit_id) values
  (pg_temp.person('nat'), 'manager', pg_temp.root()),
  (pg_temp.person('reg'), 'manager', pg_temp.ua());

-- ---------------------------------------------------------------------------------------
-- Forma e privilégios
-- ---------------------------------------------------------------------------------------
select has_column('public', 'profile_background', 'academy_years_enc', 'a lista de anos (cifrada) mora em profile_background');
select has_column('public', 'profile_background', 'academy_has_pending', 'e o resumo para a fila, em claro');
select ok(not has_function_privilege('anon', 'public.set_my_academy(text,boolean,text)', 'execute'), 'anon não declara');
select ok(not has_function_privilege('anon', 'public.decide_academy(uuid,text,text,boolean,boolean)', 'execute'), 'anon não decide');
select ok(not has_function_privilege('anon', 'public.list_academy_pending()', 'execute'), 'anon não lista a fila');
select ok(not has_column_privilege('authenticated', 'public.profile_background', 'academy_has_pending', 'insert')
  and not has_column_privilege('authenticated', 'public.profile_background', 'academy_has_pending', 'update')
  and not has_column_privilege('authenticated', 'public.profile_background', 'academy_years_enc', 'update'),
  'ninguém escreve a lista nem o resumo direto: só pelas funções');

-- ---------------------------------------------------------------------------------------
-- Declarar
-- ---------------------------------------------------------------------------------------
set local role authenticated;
select pg_temp.login('ana');
select lives_ok($$ select public.set_my_academy(pg_temp.enc('a1'), true, null) $$, 'a pessoa declara (lista cifrada, com pendente)');
select is((select academy_has_pending from public.profile_background where profile_id = pg_temp.person('ana')), true, 'o resumo diz que há ano pendente');
select is((select academy_years_enc from public.profile_background where profile_id = pg_temp.person('ana')), pg_temp.enc('a1'), 'a lista fica como veio (cifrada)');
select throws_ok($$ select public.set_my_academy('2021,2022', true, null) $$, '22023', null, 'valor que não é cifrado é recusado');
select throws_ok($$ select public.set_my_academy(pg_temp.enc('x'), null, null) $$, '22023', null, 'sem o resumo é recusado');
select throws_ok($$ select public.set_my_academy(pg_temp.enc('a9'), true, null) $$, 'P0002', null, 'valor anterior que não bate (alguém mudou no meio) é recusado');
select throws_ok($$ update public.profile_background set academy_has_pending = false where profile_id = pg_temp.person('ana') $$, '42501', null, 'a pessoa NÃO mexe no resumo direto');
select pg_temp.login('susp');
select throws_ok($$ select public.set_my_academy(pg_temp.enc('susp'), true, null) $$, '42501', null, 'conta suspensa não declara');

-- ---------------------------------------------------------------------------------------
-- Quem lê
-- ---------------------------------------------------------------------------------------
select pg_temp.login('ana');
select is((select count(*)::int from public.profile_background where academy_years_enc is not null), 1, 'a pessoa lê a própria declaração');
select pg_temp.login('reg');
select is((select count(*)::int from public.profile_background where profile_id = pg_temp.person('ana')), 1, 'a coordenação do escopo lê');
select pg_temp.login('beto');
select is((select count(*)::int from public.profile_background where profile_id = pg_temp.person('ana')), 0, 'quem não tem escopo não lê');

-- ---------------------------------------------------------------------------------------
-- A fila e a decisão por ano: só a coordenação nacional
-- ---------------------------------------------------------------------------------------
select pg_temp.login('reg');
select throws_ok($$ select * from public.list_academy_pending() $$, '42501', null, 'gestor de unidade NÃO vê a fila nacional');
select throws_ok($$ select public.decide_academy(pg_temp.person('ana'), pg_temp.enc('a1'), pg_temp.enc('a2'), true, true) $$, '42501', null, 'gestor de unidade NÃO decide');
select pg_temp.login('ana');
select throws_ok($$ select public.decide_academy(pg_temp.person('ana'), pg_temp.enc('a1'), pg_temp.enc('a2'), true, true) $$, '42501', null, 'a pessoa NÃO decide a própria');
select pg_temp.login('nat');
select is((select count(*)::int from public.list_academy_pending() where profile_id = pg_temp.person('ana')), 1, 'a nacional vê na fila quem tem ano pendente');
select is((select years_enc from public.list_academy_pending() where profile_id = pg_temp.person('ana')), pg_temp.enc('a1'), 'a fila traz a lista e o nome ainda cifrados');
select lives_ok($$ select public.decide_academy(pg_temp.person('ana'), pg_temp.enc('a1'), pg_temp.enc('a2'), true, true) $$, 'a nacional aprova um ano (sobra outro pendente)');
select is((select academy_years_enc from public.profile_background where profile_id = pg_temp.person('ana')), pg_temp.enc('a2'), 'a lista nova foi gravada');
select is((select count(*)::int from public.list_academy_pending() where profile_id = pg_temp.person('ana')), 1, 'com outro ano pendente, continua na fila');
select throws_ok($$ select public.decide_academy(pg_temp.person('ana'), pg_temp.enc('a1'), pg_temp.enc('a3'), false, false) $$, 'P0002', null, 'decidir sobre a lista antiga (corrida: já mudou) é recusado');
select throws_ok($$ select public.decide_academy(pg_temp.person('ana'), pg_temp.enc('a2'), pg_temp.enc('a3'), null, true) $$, '22023', null, 'decisão sem resumo é recusada');
select throws_ok($$ select public.decide_academy(pg_temp.person('ana'), pg_temp.enc('a2'), '2021', false, true) $$, '22023', null, 'lista nova que não é cifrada é recusada');
select lives_ok($$ select public.decide_academy(pg_temp.person('ana'), pg_temp.enc('a2'), pg_temp.enc('a3'), false, false) $$, 'a nacional recusa o outro ano');
select is((select academy_has_pending from public.profile_background where profile_id = pg_temp.person('ana')), false, 'sem ano pendente, o resumo vira falso');
select is((select count(*)::int from public.list_academy_pending() where profile_id = pg_temp.person('ana')), 0, 'e a pessoa sai da fila');

-- ---------------------------------------------------------------------------------------
-- A pessoa altera depois de decidido; "não" limpa
-- ---------------------------------------------------------------------------------------
select pg_temp.login('ana');
select lives_ok($$ select public.set_my_academy(pg_temp.enc('a4'), true, pg_temp.enc('a3')) $$, 'a pessoa altera a lista (com o valor anterior certo)');
select is((select academy_has_pending from public.profile_background where profile_id = pg_temp.person('ana')), true, 'ano novo pendente: volta à fila');
select lives_ok($$ select public.set_my_academy(null, null, pg_temp.enc('a4')) $$, '"não" (nulo) limpa');
select is((select academy_years_enc is null and academy_has_pending is null from public.profile_background where profile_id = pg_temp.person('ana')), true, 'sem lista e sem resumo');

-- ---------------------------------------------------------------------------------------
-- Auditoria: quem decidiu, o perfil e o resultado, sem o ano
-- ---------------------------------------------------------------------------------------
reset role;
select is((select count(*)::int from public.audit_log where event = 'academy_approved' and actor_id = pg_temp.person('nat') and target_id = pg_temp.person('ana')), 1, 'aprovar um ano grava academy_approved com quem e qual perfil');
select is((select count(*)::int from public.audit_log where event = 'academy_refused' and actor_id = pg_temp.person('nat') and target_id = pg_temp.person('ana')), 1, 'recusar um ano grava academy_refused com quem e qual perfil');
select is((select count(*)::int from public.audit_log where event in ('academy_approved', 'academy_refused') and actor_id = pg_temp.person('nat')), 2, 'só as decisões válidas foram auditadas (as recusadas pelo banco não)');

select * from finish();
rollback;
