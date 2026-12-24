-- Medalhas no perfil (#37, ADR 0007 §3 "medalhas são visíveis"): `public_profile_badges`, `my_badges` e
-- `set_my_award_prefs`. Membro ativo vê as não revogadas e não ocultadas; o dono escolhe; a RLS de `profile_badges`
-- não muda. Pessoas fictícias.
begin;
create extension if not exists pgtap with schema extensions;

select plan(26);

create temp table people (name text primary key, id uuid not null unique, email text not null);
insert into people values
  ('nat',   '00000000-0000-0000-0000-0000000000c1', 'nat@exemplo.org'),   -- gestor da raiz (concede)
  ('reg',   '00000000-0000-0000-0000-0000000000c2', 'reg@exemplo.org'),   -- gestor da unidade A
  ('ma',    '00000000-0000-0000-0000-0000000000c3', 'ma@exemplo.org'),    -- dona das medalhas, na A
  ('mb',    '00000000-0000-0000-0000-0000000000c4', 'mb@exemplo.org'),    -- membro de outra unidade
  ('wl',    '00000000-0000-0000-0000-0000000000c5', 'wl@exemplo.org'),    -- na espera
  ('susp',  '00000000-0000-0000-0000-0000000000c6', 'susp@exemplo.org');  -- recebe e depois é suspensa
insert into auth.users (id, email) select id, email from people;
create function pg_temp.img(p text default 'B') returns text language sql immutable as $$ select 'v1.AAAAAAAAAAAAAAAA.' || repeat(p, 22) $$;
create function pg_temp.person(p_name text) returns uuid language sql stable as $$ select id from people where name = p_name $$;
create function pg_temp.login(p_name text) returns void language sql as $$
  select set_config('request.jwt.claims', json_build_object('sub', pg_temp.person(p_name), 'role', 'authenticated')::text, true);
$$;
create function pg_temp.root() returns uuid language sql stable as $$ select id from public.units where parent_id is null $$;
create function pg_temp.ua() returns uuid language sql immutable as $$ select '00000000-0000-0000-0000-00000000e002'::uuid $$;
grant select on people to authenticated;

insert into public.profiles (id, display_name_enc, municipality_code, consent_version)
select id, 'v1.AAAAAAAAAAAAAAAA.BBBBBBBBBBBBBBBBBBBBBB', 3550308, 'v1' from people;
insert into public.consent_acceptances (user_id, version) select id, app.current_consent_version() from public.profiles on conflict do nothing;
update public.profiles set access_status = 'active', status = 'active' where id in (select id from people where name <> 'wl');
update public.profiles set access_status = 'waitlisted' where id = pg_temp.person('wl');
insert into public.houses (key, active) values ('casa-n', true) on conflict do nothing;
insert into public.house_members (profile_id, house_key, join_method, accepted_at)
select id, 'casa-n', 'self', now() from people;
insert into public.unit_types (key, label, level) values ('ntest', 'Tipo teste', 9) on conflict do nothing;
insert into public.units (id, type_id, parent_id, slug, name, path)
select pg_temp.ua(), t.id, pg_temp.root(), 'nta', 'Filha A', 'x' from public.unit_types as t where t.key = 'ntest';
delete from public.unit_members where profile_id in (select id from people);
insert into public.unit_members (profile_id, unit_id) values
  (pg_temp.person('ma'), pg_temp.ua()), (pg_temp.person('reg'), pg_temp.ua()), (pg_temp.person('susp'), pg_temp.ua());
insert into public.role_assignments (profile_id, role, unit_id) values
  (pg_temp.person('nat'), 'manager', pg_temp.root()),
  (pg_temp.person('reg'), 'manager', pg_temp.ua());

select ok(not has_column_privilege('authenticated', 'public.profile_badges', 'shown', 'select')
  and not has_column_privilege('authenticated', 'public.profile_badges', 'position', 'select'), 'a escolha de mostrar não é lida pela tabela');
select ok(not has_function_privilege('anon', 'public.public_profile_badges(uuid)', 'execute')
  and not has_function_privilege('anon', 'public.my_badges()', 'execute')
  and not has_function_privilege('anon', 'public.set_my_award_prefs(uuid[],boolean[])', 'execute'), 'anon não lê nem escolhe');

set local role authenticated;
select pg_temp.login('reg');
select set_config('t.b1', public.create_badge(gen_random_uuid(), pg_temp.ua(), 'Mutirão', 'Ajudou', pg_temp.img())::text, true);
select set_config('t.b2', public.create_badge(gen_random_uuid(), pg_temp.ua(), 'Tribuna', '', pg_temp.img())::text, true);
select pg_temp.login('nat');
select set_config('t.a1', public.grant_badge(current_setting('t.b1')::uuid, pg_temp.person('ma'), 'Organizou o mutirão')::text, true);
select set_config('t.a2', public.grant_badge(current_setting('t.b2')::uuid, pg_temp.person('ma'), 'Falou bem')::text, true);
select set_config('t.s1', public.grant_badge(current_setting('t.b1')::uuid, pg_temp.person('susp'), 'Também ajudou')::text, true);
reset role;
-- Datas distintas para a ordem padrão (mais nova primeiro) ser observável dentro de uma transação.
update public.profile_badges set awarded_at = now() - interval '1 day' where id = current_setting('t.a1')::uuid;
set local role authenticated;

-- Nasce visível (ADR 0007): outro membro vê, com a justificativa.
select pg_temp.login('mb');
select results_eq(
  $$ select name, unit_name, reason, seq from public.public_profile_badges(pg_temp.person('ma')) $$,
  $$ values ('Tribuna', 'Filha A', 'Falou bem', 1), ('Mutirão', 'Filha A', 'Organizou o mutirão', 1) $$,
  'outro membro ativo vê as medalhas, a mais nova primeiro');
select is((select count(*)::int from public.profile_badges where profile_id = pg_temp.person('ma')), 0, 'a RLS da tabela não mudou: pela tabela o membro não vê');
select is((select count(*)::int from public.my_badges()), 0, 'my_badges só traz as próprias');
select is((select count(*)::int from public.public_profile_badges('00000000-0000-0000-0000-00000000ffff')), 0, 'id inexistente: nada');

select pg_temp.login('wl');
select is((select count(*)::int from public.public_profile_badges(pg_temp.person('ma'))), 0, 'quem está na espera não vê');
select throws_ok($$ select public.set_my_award_prefs('{}', '{}') $$, '42501', null, 'quem está na espera não escolhe');

-- O dono escolhe.
select pg_temp.login('ma');
select results_eq($$ select name, shown from public.my_badges() $$, $$ values ('Tribuna', true), ('Mutirão', true) $$, 'o dono vê as suas, visíveis por padrão');
select lives_ok($$ select public.set_my_award_prefs(array[current_setting('t.a1')::uuid, current_setting('t.a2')::uuid], array[true, false]) $$, 'o dono ordena e oculta');
select results_eq($$ select name, shown from public.my_badges() $$, $$ values ('Mutirão', true), ('Tribuna', false) $$, 'na ordem escolhida, com a oculta');
select results_eq($$ select name from public.public_profile_badges(pg_temp.person('ma')) $$, $$ values ('Mutirão') $$, 'o próprio perfil mostra o que os outros veem');
select pg_temp.login('mb');
select results_eq($$ select name from public.public_profile_badges(pg_temp.person('ma')) $$, $$ values ('Mutirão') $$, 'a oculta não aparece a outro membro');

-- A coordenação da unidade da medalha continua vendo a concessão, mesmo oculta (como na #34).
select pg_temp.login('reg');
select is((select count(*)::int from public.profile_badges where profile_id = pg_temp.person('ma')), 2, 'a coordenação do escopo vê as duas');

select pg_temp.login('mb');
select throws_ok($$ select public.set_my_award_prefs(array[current_setting('t.a1')::uuid], array[false]) $$, '22023', null, 'ninguém escolhe a medalha de outra pessoa');
select pg_temp.login('ma');
select throws_ok($$ select public.set_my_award_prefs(array[current_setting('t.a1')::uuid], array[true, false]) $$, '22023', null, 'listas de tamanhos diferentes');
select throws_ok($$ select public.set_my_award_prefs(array[current_setting('t.a1')::uuid, current_setting('t.a1')::uuid], array[true, false]) $$, '22023', null, 'medalha repetida');
select throws_ok($$ select public.set_my_award_prefs(array[null::uuid], array[true]) $$, '22023', null, 'nulo');
-- Quem fica de fora do envio (concedida depois de a tela abrir) não muda de visibilidade e vai para o fim.
select public.set_my_award_prefs(array[current_setting('t.a1')::uuid], array[true]);
select results_eq($$ select name, shown from public.my_badges() $$, $$ values ('Mutirão', true), ('Tribuna', false) $$, 'a que ficou de fora continua oculta');

-- Revogada some do perfil e da escolha; o motivo nunca sai por aqui.
select pg_temp.login('nat');
select public.revoke_badge(current_setting('t.a1')::uuid, 'Concedida por engano');
select pg_temp.login('mb');
select is((select count(*)::int from public.public_profile_badges(pg_temp.person('ma'))), 0, 'revogada não aparece');
select pg_temp.login('ma');
select results_eq($$ select name from public.my_badges() $$, $$ values ('Tribuna') $$, 'nem na lista do dono');
select throws_ok($$ select public.set_my_award_prefs(array[current_setting('t.a1')::uuid], array[true]) $$, '22023', null, 'não se escolhe medalha revogada, nem a própria');
select ok(pg_get_function_result('public.public_profile_badges(uuid)'::regprocedure) !~ 'revoked|awarded_by|shown', 'a função do perfil não devolve revogação, autor nem a escolha');
select ok((public.export_own_data() -> 'badges') @> '[{"name": "Tribuna", "shown": false}]'::jsonb, '"Baixar meus dados" diz se a medalha está oculta');

-- Dono suspenso: nada, como o perfil público.
reset role;
update public.profiles set status = 'suspended' where id = pg_temp.person('susp');
set local role authenticated;
select pg_temp.login('mb');
select is((select count(*)::int from public.public_profile_badges(pg_temp.person('susp'))), 0, 'dono suspenso: nada');
select is((select count(*)::int from public.public_profile(pg_temp.person('susp'))), 0, 'a mesma porta do public_profile');

select * from finish();
rollback;
