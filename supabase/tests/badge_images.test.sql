-- Imagem da medalha (#503): `badge_images`, `reserve_badge_image_upload`, `set_badge_image`. Pessoas fictícias.
begin;
create extension if not exists pgtap with schema extensions;

select plan(21);

create temp table people (name text primary key, id uuid not null unique, email text not null);
insert into people values
  ('reg', '00000000-0000-0000-0000-0000000000d1', 'reg@exemplo.org'),   -- gestor da unidade A
  ('ma',  '00000000-0000-0000-0000-0000000000d2', 'ma@exemplo.org'),    -- membro comum
  ('wl',  '00000000-0000-0000-0000-0000000000d3', 'wl@exemplo.org');    -- na espera
insert into auth.users (id, email) select id, email from people;
create function pg_temp.img(p text default 'B') returns text language sql immutable as $$ select 'v1.AAAAAAAAAAAAAAAA.' || repeat(p, 22) $$;
create function pg_temp.person(p_name text) returns uuid language sql stable as $$ select id from people where name = p_name $$;
create function pg_temp.login(p_name text) returns void language sql as $$
  select set_config('request.jwt.claims', json_build_object('sub', pg_temp.person(p_name), 'role', 'authenticated')::text, true);
$$;
create function pg_temp.root() returns uuid language sql stable as $$ select id from public.units where parent_id is null $$;
create function pg_temp.ua() returns uuid language sql immutable as $$ select '00000000-0000-0000-0000-00000000f001'::uuid $$;
create function pg_temp.b() returns uuid language sql immutable as $$ select '00000000-0000-0000-0000-00000000f101'::uuid $$;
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
select pg_temp.ua(), t.id, pg_temp.root(), 'ntf', 'Filha F', 'x' from public.unit_types as t where t.key = 'ntest';
insert into public.role_assignments (profile_id, role, unit_id) values (pg_temp.person('reg'), 'manager', pg_temp.ua());

select ok(not exists (select 1 from unnest(array['insert', 'update', 'delete', 'truncate']) as p(v) where has_table_privilege('authenticated', 'public.badge_images', p.v)), 'ninguém escreve a imagem direto');
select ok(not has_function_privilege('anon', 'public.set_badge_image(uuid,text)', 'execute')
  and not has_function_privilege('anon', 'public.reserve_badge_image_upload()', 'execute'), 'anon não envia');
-- Contract (#507): o legado do app anterior ao #506 saiu.
select hasnt_column('public', 'badges', 'icon', 'badges.icon saiu');
select hasnt_function('public', 'create_badge', array['uuid', 'text', 'text', 'text'], 'o create_badge de 4 argumentos saiu');
select has_function('public', 'create_badge', array['uuid', 'uuid', 'text', 'text', 'text', 'integer'], 'o create_badge com imagem fica');
select ok(
  (select not ('icon' = any(proargnames)) and 'badge_id' = any(proargnames) from pg_proc where oid = 'public.my_badges()'::regprocedure),
  'my_badges devolve badge_id e não devolve icon');
select ok(
  (select not ('icon' = any(proargnames)) and 'badge_id' = any(proargnames) from pg_proc where oid = 'public.public_profile_badges(uuid)'::regprocedure),
  'public_profile_badges devolve badge_id e não devolve icon');

set local role authenticated;
select pg_temp.login('ma');
select throws_ok($$ select public.reserve_badge_image_upload() $$, '42501', null, 'quem não gerencia medalha não reserva envio');
select pg_temp.login('reg');
select lives_ok($$ select public.create_badge(pg_temp.b(), pg_temp.ua(), 'Mutirão', '', pg_temp.img()) $$, 'cria a medalha com a imagem');
select is((select image_enc from public.badge_images where badge_id = pg_temp.b()), pg_temp.img(), 'a imagem nasce junto');
select throws_ok($$ select public.create_badge(gen_random_uuid(), pg_temp.ua(), 'Sem imagem', '', null) $$, '22023', null, 'sem imagem não cria');
select throws_ok($$ select public.set_badge_image(pg_temp.b(), 'UklGRabc') $$, '22023', null, 'bytes sem a cifra do servidor são recusados');
select lives_ok($$ select public.set_badge_image(pg_temp.b(), pg_temp.img('C')) $$, 'quem gerencia troca a imagem');

select pg_temp.login('ma');
select is((select image_enc from public.badge_images where badge_id = pg_temp.b()), pg_temp.img('C'), 'membro ativo lê a imagem');
select throws_ok($$ select public.set_badge_image(pg_temp.b(), pg_temp.img('D')) $$, '42501', null, 'membro comum não troca');
select throws_ok($$ select public.set_badge_image('00000000-0000-0000-0000-00000000ffff', pg_temp.img('D')) $$, '42501', null, 'medalha inexistente responde igual');
select pg_temp.login('wl');
select is((select count(*)::int from public.badge_images), 0, 'quem está na espera não lê');

reset role;
select results_eq(
  $$ select actor_id, target_id, reason from public.audit_log where event = 'badge_image_changed' $$,
  $$ values (pg_temp.person('reg'), pg_temp.b(), null::text) $$,
  'a troca vai ao audit só com ids');

-- Cota: 20 por hora por pessoa, contada na reserva (antes de converter), então a que falha também conta.
set local role authenticated;
select pg_temp.login('reg');
select lives_ok($$ select public.reserve_badge_image_upload() from generate_series(1, 20) $$, '20 envios na hora');
select throws_ok($$ select public.reserve_badge_image_upload() $$, 'PT429', null, 'o 21º é recusado');
reset role;
update app.badge_image_attempts set attempted_at = now() - interval '2 hours';
set local role authenticated;
select lives_ok($$ select public.reserve_badge_image_upload() $$, 'passada a hora, volta a poder');

select * from finish();
rollback;
