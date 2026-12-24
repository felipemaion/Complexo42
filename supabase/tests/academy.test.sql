-- Participação anterior na Academia (issue #397): `public.profile_academy_years` (uma linha por ano), `set_my_academy`,
-- `decide_academy` e `list_academy_pending`. A pessoa só diz QUAIS anos declara (índice cego e ano cifrado); a situação de cada ano
-- (pendente, aprovado, recusado) é do banco e só `decide_academy` a muda, ano a ano. Repetir uma lista antiga NÃO restaura
-- aprovação nem desfaz recusa, e ano retirado e marcado de novo volta pendente. Pessoas fictícias, só dentro desta transação.
begin;
create extension if not exists pgtap with schema extensions;

select plan(41);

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
-- O índice cego de um ano (64 hex) e a lista que a pessoa manda: [{hmac, enc}] por ano.
create function pg_temp.hm(p_tag text) returns text language sql immutable as $$ select encode(extensions.digest(p_tag, 'sha256'), 'hex') $$;
create function pg_temp.decl(p_tags text[]) returns jsonb language sql immutable as $$
  select coalesce(jsonb_agg(jsonb_build_object('hmac', pg_temp.hm(t), 'enc', pg_temp.enc(t)) order by t), '[]'::jsonb) from unnest(p_tags) as t
$$;
grant select on people to authenticated;

insert into public.profiles (id, display_name_enc, municipality_code, consent_version)
select id, 'v1.AAAAAAAAAAAAAAAA.BBBBBBBBBBBBBBBBBBBBBB', 3550308, 'v1' from people;
insert into public.consent_acceptances (user_id, version) select id, app.current_consent_version() from public.profiles on conflict do nothing;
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
select has_table('public', 'profile_academy_years', 'um ano por linha');
select ok((select relrowsecurity from pg_class where oid = 'public.profile_academy_years'::regclass), 'RLS ligada');
select ok(not has_function_privilege('anon', 'public.set_my_academy(jsonb)', 'execute')
  and not has_function_privilege('anon', 'public.decide_academy(uuid,text,boolean)', 'execute')
  and not has_function_privilege('anon', 'public.list_academy_pending()', 'execute'), 'anon não declara, não decide e não lista');
select ok(not has_table_privilege('authenticated', 'public.profile_academy_years', 'insert')
  and not has_table_privilege('authenticated', 'public.profile_academy_years', 'update')
  and not has_table_privilege('authenticated', 'public.profile_academy_years', 'delete'), 'ninguém escreve direto: só pelas funções');

-- ---------------------------------------------------------------------------------------
-- Declarar: só os anos, nunca a situação
-- ---------------------------------------------------------------------------------------
set local role authenticated;
select pg_temp.login('ana');
select lives_ok($$ select public.set_my_academy(pg_temp.decl(array['y1', 'y2'])) $$, 'a pessoa declara dois anos');
select is((select count(*)::int from public.profile_academy_years where profile_id = pg_temp.person('ana') and state = 'pending'), 2, 'os dois ficam pendentes');
select throws_ok($$ select public.set_my_academy('[{"hmac":"zz","enc":"v1.AAAAAAAAAAAAAAAA.CCCCCCCCCCCCCCCCCCCCCCCC"}]'::jsonb) $$, '22023', null, 'índice que não é 64 hex é recusado');
select throws_ok($$ select public.set_my_academy(jsonb_build_array(jsonb_build_object('hmac', pg_temp.hm('y9'), 'enc', '2021'))) $$, '22023', null, 'ano que não é cifrado é recusado');
select throws_ok($$ select public.set_my_academy(jsonb_build_array(jsonb_build_object('hmac', pg_temp.hm('y9')))) $$, '22023', null, 'ano sem o valor cifrado é recusado');
select throws_ok($$ select public.set_my_academy(pg_temp.decl(array['y3']) || pg_temp.decl(array['y3'])) $$, '22023', null, 'ano repetido na lista é recusado');
select throws_ok($$ select public.set_my_academy('{"a":1}'::jsonb) $$, '22023', null, 'o que não é lista é recusado');
select throws_ok($$ update public.profile_academy_years set state = 'approved' where profile_id = pg_temp.person('ana') $$, '42501', null, 'a pessoa NÃO aprova a si mesma');
select pg_temp.login('susp');
select throws_ok($$ select public.set_my_academy(pg_temp.decl(array['s1'])) $$, '42501', null, 'conta suspensa não declara');

-- ---------------------------------------------------------------------------------------
-- Quem lê
-- ---------------------------------------------------------------------------------------
select pg_temp.login('ana');
select is((select count(*)::int from public.profile_academy_years), 2, 'a pessoa lê os próprios anos');
select pg_temp.login('reg');
select is((select count(*)::int from public.profile_academy_years where profile_id = pg_temp.person('ana')), 2, 'a coordenação do escopo lê');
select pg_temp.login('beto');
select is((select count(*)::int from public.profile_academy_years where profile_id = pg_temp.person('ana')), 0, 'quem não tem escopo não lê');

-- ---------------------------------------------------------------------------------------
-- A fila e a decisão por ano: só a coordenação nacional, e o banco protege a corrida
-- ---------------------------------------------------------------------------------------
select pg_temp.login('reg');
select throws_ok($$ select * from public.list_academy_pending() $$, '42501', null, 'gestor de unidade NÃO vê a fila nacional');
select throws_ok($$ select public.decide_academy(pg_temp.person('ana'), pg_temp.hm('y1'), true) $$, '42501', null, 'gestor de unidade NÃO decide');
select pg_temp.login('ana');
select throws_ok($$ select public.decide_academy(pg_temp.person('ana'), pg_temp.hm('y1'), true) $$, '42501', null, 'a pessoa NÃO decide o próprio ano');
select pg_temp.login('nat');
select is((select count(*)::int from public.list_academy_pending() where profile_id = pg_temp.person('ana')), 2, 'a nacional vê um item por ano pendente');
select is((select year_enc from public.list_academy_pending() where year_ref = pg_temp.hm('y1')), pg_temp.enc('y1'), 'a fila traz o ano e o nome ainda cifrados');
select lives_ok($$ select public.decide_academy(pg_temp.person('ana'), pg_temp.hm('y1'), true) $$, 'a nacional aprova um ano');
select is((select state from public.profile_academy_years where year_hmac = pg_temp.hm('y1')), 'approved', 'só esse ano fica aprovado');
select is((select state from public.profile_academy_years where year_hmac = pg_temp.hm('y2')), 'pending', 'o outro continua pendente');
select throws_ok($$ select public.decide_academy(pg_temp.person('ana'), pg_temp.hm('y1'), false) $$, 'P0002', null, 'decidir de novo o mesmo ano (corrida) é recusado');
select throws_ok($$ select public.decide_academy(pg_temp.person('ana'), pg_temp.hm('naoexiste'), true) $$, 'P0002', null, 'ano que a pessoa não declarou é recusado');
select throws_ok($$ select public.decide_academy(pg_temp.person('ana'), pg_temp.hm('y2'), null) $$, '22023', null, 'decisão sem sim/não é recusada');
select throws_ok($$ select public.decide_academy(pg_temp.person('ana'), 'zz', true) $$, '22023', null, 'índice inválido é recusado');
select lives_ok($$ select public.decide_academy(pg_temp.person('ana'), pg_temp.hm('y2'), false) $$, 'a nacional recusa o outro ano');
select is((select count(*)::int from public.list_academy_pending() where profile_id = pg_temp.person('ana')), 0, 'sem ano pendente, a pessoa sai da fila');

-- ---------------------------------------------------------------------------------------
-- Repetir uma lista não restaura nada; retirar e marcar de novo volta pendente
-- ---------------------------------------------------------------------------------------
select pg_temp.login('ana');
select lives_ok($$ select public.set_my_academy(pg_temp.decl(array['y1', 'y2'])) $$, 'a pessoa manda a mesma lista de novo (o que seria um "replay")');
select is((select string_agg(state, ',' order by year_hmac = pg_temp.hm('y1') desc) from public.profile_academy_years where profile_id = pg_temp.person('ana')), 'approved,refused', 'aprovação e recusa continuam como a nacional decidiu');
select lives_ok($$ select public.set_my_academy(pg_temp.decl(array['y2'])) $$, 'a pessoa retira um ano');
select is((select count(*)::int from public.profile_academy_years where profile_id = pg_temp.person('ana')), 1, 'o ano retirado sai');
select lives_ok($$ select public.set_my_academy(pg_temp.decl(array['y1', 'y2'])) $$, 'a pessoa marca o ano retirado de novo');
select is((select state from public.profile_academy_years where year_hmac = pg_temp.hm('y1')), 'pending', 'o ano retirado e remarcado volta pendente (a aprovação antiga não volta)');
select is((select state from public.profile_academy_years where year_hmac = pg_temp.hm('y2')), 'refused', 'o ano que ficou mantém a recusa');
select lives_ok($$ select public.set_my_academy(null) $$, '"não" (nulo) apaga tudo');
select is((select count(*)::int from public.profile_academy_years where profile_id = pg_temp.person('ana')), 0, 'sem nenhum ano');

-- ---------------------------------------------------------------------------------------
-- Auditoria: quem decidiu, o perfil e o resultado, sem o ano
-- ---------------------------------------------------------------------------------------
reset role;
select is((select count(*)::int from public.audit_log where event = 'academy_approved' and actor_id = pg_temp.person('nat') and target_id = pg_temp.person('ana')), 1, 'aprovar um ano grava academy_approved com quem e qual perfil');
select is((select count(*)::int from public.audit_log where event = 'academy_refused' and actor_id = pg_temp.person('nat') and target_id = pg_temp.person('ana')), 1, 'recusar um ano grava academy_refused com quem e qual perfil');

select * from finish();
rollback;
