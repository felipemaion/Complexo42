-- Cobertura das regiões (#528, ADR 0020): a coordenação estadual desenha as regiões do estado marcando municípios e
-- distritos. Uma área fica em uma região só; o distrito prevalece sobre o município; só o gestor do estado (ou acima)
-- altera a cobertura, e cada mudança grava no `audit_log` só ids e contagens. Também o acúmulo de funções: o gestor
-- estadual pode ser coordenador de uma região, mas quem concede é a coordenação nacional, e cada papel é revogado sem
-- afetar o outro. Pessoas e regiões fictícias, só dentro desta transação.
begin;
create extension if not exists pgtap with schema extensions;

select plan(38);

-- Duas regiões e uma equipe abaixo de SP, uma região abaixo de MG (as 27 unidades de estado vêm da migration).
insert into public.units (type_id, parent_id, slug, name, path)
select t.id, u.id, v.slug, v.slug, v.slug::extensions.ltree
from (values ('region', 'SP', 'r528a'), ('region', 'SP', 'r528b'), ('team', 'SP', 't528'), ('region', 'MG', 'r528m'))
  as v (type_key, state, slug)
join public.unit_types t on t.key = v.type_key
join public.units u on u.state_code = v.state;

create temp table people (name text primary key, id uuid not null unique, email text not null, municipality integer not null);
insert into people values
  ('nat', '00000000-0000-0000-0000-000000528001', 'nat528@exemplo.org', 3550308),  -- manager nacional
  ('spm', '00000000-0000-0000-0000-000000528002', 'spm528@exemplo.org', 3550308),  -- manager de SP
  ('rgm', '00000000-0000-0000-0000-000000528003', 'rgm528@exemplo.org', 3547809),  -- manager da região A
  ('mgm', '00000000-0000-0000-0000-000000528004', 'mgm528@exemplo.org', 3106200),  -- manager de MG
  ('ana', '00000000-0000-0000-0000-000000528005', 'ana528@exemplo.org', 3550308);  -- membro de SP, sem papel
grant select on people to authenticated;

insert into auth.users (id, email) select id, email from people;
insert into public.profiles (id, display_name_enc, municipality_code, consent_version)
select id, 'v1.AAAAAAAAAAAAAAAA.' || rpad(name, 22, 'x'), municipality, 'v1' from people;
update public.profiles set access_status = 'active', status = 'active' where id in (select id from people);
insert into public.consent_acceptances (user_id, version) select id, app.current_consent_version() from people;
insert into public.house_members (profile_id, house_key, join_method, joined_at, accepted_at)
select id, 'esparta', 'self', now() - interval '8 days', now() - interval '8 days' from people;

create function pg_temp.person(p_name text) returns uuid language sql stable as $$ select id from people where name = p_name $$;
create function pg_temp.unit(p_code text) returns uuid language sql stable as $$
  select id from public.units where state_code = p_code or (p_code = 'br' and parent_id is null) or slug = p_code limit 1
$$;
create function pg_temp.login(p_name text) returns void language sql as $$
  select set_config('request.jwt.claims', json_build_object('sub', pg_temp.person(p_name), 'role', 'authenticated')::text, true)
$$;
create function pg_temp.areas(p_region text) returns int language sql stable as $$
  select count(*)::int from public.unit_coverage where unit_id = pg_temp.unit(p_region)
$$;
create function pg_temp.has_role(p_name text, p_unit text) returns boolean language sql stable as $$
  select exists (select 1 from public.role_assignments
                 where profile_id = pg_temp.person(p_name) and role = 'manager' and unit_id = pg_temp.unit(p_unit)
                   and revoked_at is null)
$$;

insert into public.role_assignments (profile_id, role, unit_id) values
  (pg_temp.person('nat'), 'manager', pg_temp.unit('br')),
  (pg_temp.person('spm'), 'manager', pg_temp.unit('SP')),
  (pg_temp.person('rgm'), 'manager', pg_temp.unit('r528a')),
  (pg_temp.person('mgm'), 'manager', pg_temp.unit('MG'));

set local role authenticated;

-- 1. O gestor estadual desenha a região A: dois municípios do estado.
select pg_temp.login('spm');
select lives_ok($$ select public.set_region_coverage(pg_temp.unit('r528a'), array[3547809, 3548708], array[]::integer[]) $$,
  'o gestor estadual marca municípios numa região do seu estado');
select is(pg_temp.areas('r528a'), 2, 'a região passa a cobrir os dois municípios');
select is(app.covering_unit(3547809, null), pg_temp.unit('r528a'), 'o município coberto aponta para a região');
select is(app.covering_unit(3550308, null), null, 'município sem cobertura: nenhuma região (a pessoa fica no estado)');

reset role;
select is((select count(*)::int from public.audit_log where event = 'region_coverage_changed' and to_unit_id = pg_temp.unit('r528a')),
  1, 'a mudança grava um evento no audit_log');
select is((select actor_id from public.audit_log where event = 'region_coverage_changed' and to_unit_id = pg_temp.unit('r528a')),
  pg_temp.person('spm'), 'o ator do evento é quem alterou');
select is((select item_count from public.audit_log where event = 'region_coverage_changed' and to_unit_id = pg_temp.unit('r528a')),
  2, 'o evento guarda só a contagem de áreas');
select ok((select target_id is null and reason is null from public.audit_log
           where event = 'region_coverage_changed' and to_unit_id = pg_temp.unit('r528a')),
  'o evento não guarda pessoa nem texto');
set local role authenticated;

-- 2. Distrito prevalece: a região B cobre o município inteiro; a região A, um distrito dele.
select pg_temp.login('spm');
select public.set_region_coverage(pg_temp.unit('r528b'), array[3550308], array[]::integer[]);
select public.set_region_coverage(pg_temp.unit('r528a'), array[3547809, 3548708], array[355030801]);
select is(app.covering_unit(3550308, 355030801), pg_temp.unit('r528a'), 'o distrito coberto prevalece sobre o município');
select is(app.covering_unit(3550308, 355030802), pg_temp.unit('r528b'), 'outro distrito do município fica com a região do município');
select is(app.covering_unit(3550308, null), pg_temp.unit('r528b'), 'sem distrito: vale a região do município');

-- 3. Só parte dos distritos coberta: quem não escolheu distrito fica no estado.
select public.set_region_coverage(pg_temp.unit('r528b'), array[]::integer[], array[]::integer[]);
select is(pg_temp.areas('r528b'), 0, 'salvar a lista vazia tira todas as áreas da região');
select is(app.covering_unit(3550308, null), null, 'município só com parte dos distritos cobertos: sem distrito, fica no estado');
select is(app.covering_unit(3550308, 355030801), pg_temp.unit('r528a'), 'o distrito coberto continua na sua região');

-- 4. Passar uma área de uma região para outra tira a área da primeira.
select public.set_region_coverage(pg_temp.unit('r528b'), array[3547809], array[]::integer[]);
select is(app.covering_unit(3547809, null), pg_temp.unit('r528b'), 'a área passa para a nova região');
select is(pg_temp.areas('r528a'), 2, 'e sai da região antiga (ficam o outro município e o distrito)');
reset role;
select is((select item_count from public.audit_log
           where event = 'region_coverage_changed' and from_unit_id = pg_temp.unit('r528a') and to_unit_id = pg_temp.unit('r528b')),
  1, 'a região que perdeu áreas também fica registrada, só com a contagem');

-- 5. Área em duas regiões é recusada pelo banco, mesmo por escrita direta.
select throws_ok(
  $$ insert into public.unit_coverage (unit_id, municipality_code) values (pg_temp.unit('r528a'), 3547809) $$,
  '23505', null, 'município em duas regiões: recusado');
select throws_ok(
  $$ insert into public.unit_coverage (unit_id, municipality_code, district_code) values (pg_temp.unit('r528b'), 3550308, 355030801) $$,
  '23505', null, 'distrito em duas regiões: recusado');
select throws_ok(
  $$ insert into public.unit_coverage (unit_id, municipality_code) values (pg_temp.unit('t528'), 3550308) $$,
  'PT422', null, 'equipe não tem cobertura (só região)');
select throws_ok(
  $$ update public.units set status = 'archived' where id = pg_temp.unit('r528a') $$,
  'PT422', null, 'região com áreas não se arquiva');
set local role authenticated;

-- 6. Entradas inválidas.
select pg_temp.login('spm');
select throws_ok(
  $$ select public.set_region_coverage(pg_temp.unit('r528a'), array[3106200], array[]::integer[]) $$,
  'PT422', null, 'município de outro estado: recusado');
select throws_ok(
  $$ select public.set_region_coverage(pg_temp.unit('r528a'), array[]::integer[], array[999999999]) $$,
  'PT422', null, 'distrito inexistente: recusado');
select throws_ok(
  $$ select public.set_region_coverage(pg_temp.unit('t528'), array[3550308], array[]::integer[]) $$,
  'PT422', null, 'equipe no lugar de região: recusado');
select throws_ok(
  $$ select public.set_region_coverage(pg_temp.unit('r528a'), array[3547809, null], array[]::integer[]) $$,
  'PT422', null, 'nulo na lista: recusado');

-- 7. Quem não é gestor do estado (ou acima) não altera.
select pg_temp.login('rgm');
select throws_ok(
  $$ select public.set_region_coverage(pg_temp.unit('r528a'), array[3547809], array[]::integer[]) $$,
  '42501', null, 'o gestor da própria região NÃO redesenha a cobertura');
select pg_temp.login('mgm');
select throws_ok(
  $$ select public.set_region_coverage(pg_temp.unit('r528a'), array[3547809], array[]::integer[]) $$,
  '42501', null, 'gestor de outro estado: negado');
select pg_temp.login('ana');
select throws_ok(
  $$ select public.set_region_coverage(pg_temp.unit('r528a'), array[3547809], array[]::integer[]) $$,
  '42501', null, 'membro sem papel: negado');
select throws_ok(
  $$ insert into public.unit_coverage (unit_id, municipality_code) values (pg_temp.unit('r528a'), 3534401) $$,
  '42501', null, 'ninguém grava direto na tabela');
select pg_temp.login('nat');
select lives_ok(
  $$ select public.set_region_coverage(pg_temp.unit('r528a'), array[3548708], array[355030801]) $$,
  'o gestor nacional também altera');

-- 8. Leitura pela RLS: quem coordena a região ou acima lê; os outros não.
select pg_temp.login('rgm');
select is((select count(*)::int from public.unit_coverage where unit_id = pg_temp.unit('r528a')), 2,
  'o gestor da região lê as áreas dela');
select is((select count(*)::int from public.unit_coverage where unit_id = pg_temp.unit('r528b')), 0,
  'e não lê as de outra região');
select pg_temp.login('mgm');
select is((select count(*)::int from public.unit_coverage), 0, 'gestor de outro estado não lê nada');
select pg_temp.login('ana');
select is((select count(*)::int from public.unit_coverage), 0, 'membro sem papel não lê nada');

-- 9. Acúmulo de funções (decisão de 09/12/2026): o gestor estadual não se concede o papel regional; a nacional concede.
select pg_temp.login('spm');
select public.grant_role_by_email('spm528@exemplo.org', 'manager', pg_temp.unit('r528b'));
select ok(not pg_temp.has_role('spm', 'r528b'), 'o gestor estadual NÃO se concede o papel na região');
select pg_temp.login('nat');
select public.grant_role_by_email('spm528@exemplo.org', 'manager', pg_temp.unit('r528b'));
select ok(pg_temp.has_role('spm', 'r528b') and pg_temp.has_role('spm', 'SP'),
  'a nacional concede: a mesma pessoa fica com os dois papéis');
update public.role_assignments set revoked_at = now()
where profile_id = pg_temp.person('spm') and unit_id = pg_temp.unit('r528b') and revoked_at is null;
select ok(not pg_temp.has_role('spm', 'r528b') and pg_temp.has_role('spm', 'SP'),
  'revogar o papel regional não mexe no estadual');
select public.grant_role_by_email('spm528@exemplo.org', 'manager', pg_temp.unit('r528b'));
update public.role_assignments set revoked_at = now()
where profile_id = pg_temp.person('spm') and unit_id = pg_temp.unit('SP') and revoked_at is null;
select ok(pg_temp.has_role('spm', 'r528b') and not pg_temp.has_role('spm', 'SP'),
  'revogar o papel estadual não mexe no regional');

reset role;
select * from finish();
rollback;
