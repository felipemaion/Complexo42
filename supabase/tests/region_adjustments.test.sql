-- Ajustes de regiões (#536).
-- 1. `create_region`: nome repetido no estado (normalizado por espaços, caixa e acentos) é PT409 `region_name_taken`;
--    o NBSP conta como espaço (aparado); caractere invisível é recusado. Região arquivada não segura o nome.
-- 2. Arquivar região com gente (vínculo aberto) é PT409 `region_has_members`; com equipe ativa, `region_has_teams`.
--    Com área continua PT422 `region_has_coverage`.
-- 3. Município inteiro junto com distrito dele, na mesma região do mesmo pedido, é PT422 `coverage_area_overlap`, nas
--    duas funções públicas. Em regiões diferentes continua valendo (o distrito prevalece: dividir a capital).
-- Pessoas e regiões fictícias, só nesta transação.
begin;
create extension if not exists pgtap with schema extensions;

select plan(19);

-- A cobre Santo André; B tem gente; C tem equipe; D e E estão vazias; Norte dá o nome repetido.
insert into public.units (type_id, parent_id, slug, name, path)
select t.id, u.id, v.slug, v.name, v.slug::extensions.ltree
from (values ('aj536a', 'Aj A'), ('aj536b', 'Aj B'), ('aj536c', 'Aj C'), ('aj536d', 'Arquivada 536'),
             ('aj536e', 'Aj E'), ('aj536n', 'Região Norte 536')) as v (slug, name)
join public.unit_types t on t.key = 'region'
join public.units u on u.state_code = 'SP';
insert into public.unit_coverage (unit_id, municipality_code)
select id, 3547809 from public.units where slug = 'aj536a';
insert into public.units (type_id, parent_id, slug, name, path)
select t.id, r.id, 'aj536t', 'Equipe 536', 'x'::extensions.ltree
from public.unit_types t, public.units r where t.is_team and t.key = 'team' and r.slug = 'aj536c';

create temp table people (name text primary key, id uuid not null unique);
insert into people values
  ('nat', '00000000-0000-0000-0000-000000536401'),  -- manager nacional
  ('spm', '00000000-0000-0000-0000-000000536402'),  -- manager de SP
  ('b1',  '00000000-0000-0000-0000-000000536403');  -- membro da região B
grant select on people to authenticated;

create function pg_temp.person(p_name text) returns uuid language sql stable as $$ select id from people where name = p_name $$;
create function pg_temp.unit(p_code text) returns uuid language sql stable as $$
  select id from public.units where state_code = p_code or slug = p_code order by path limit 1
$$;
create function pg_temp.login(p_name text) returns void language sql as $$
  select set_config('request.jwt.claims', json_build_object('sub', pg_temp.person(p_name), 'role', 'authenticated')::text, true)
$$;

insert into auth.users (id, email) select id, name || '536@exemplo.org' from people;
insert into public.profiles (id, display_name_enc, municipality_code, consent_version)
select id, 'v1.AAAAAAAAAAAAAAAA.' || rpad(name, 22, 'x'), 3550308, 'v1' from people;
update public.profiles set access_status = 'active', status = 'active' where id in (select id from people);
insert into public.consent_acceptances (user_id, version) select id, app.current_consent_version() from people;
insert into public.house_members (profile_id, house_key, join_method, joined_at, accepted_at)
select id, 'esparta', 'self', now() - interval '8 days', now() - interval '8 days' from people;
insert into public.role_assignments (profile_id, role, unit_id) values
  (pg_temp.person('nat'), 'manager', (select id from public.units where parent_id is null)),
  (pg_temp.person('spm'), 'manager', pg_temp.unit('SP'));
update public.unit_members set left_at = now(), left_reason = 'moved' where profile_id = pg_temp.person('b1') and left_at is null;
insert into public.unit_members (unit_id, profile_id) values (pg_temp.unit('aj536b'), pg_temp.person('b1'));

create temp table created (key text primary key, id uuid not null);
grant select, insert on created to authenticated;

-- ---------------------------------------------------------------------------------------
-- 1. Nome repetido, NBSP e caractere invisível
-- ---------------------------------------------------------------------------------------
set local role authenticated;
select pg_temp.login('spm');
select throws_ok($$ select public.create_region(pg_temp.unit('SP'), 'Região Norte 536') $$, 'PT409', 'region_name_taken',
  'nome igual ao de outra região do estado é recusado');
select throws_ok($$ select public.create_region(pg_temp.unit('SP'), '  REGIÃO   norte 536 ') $$, 'PT409', 'region_name_taken',
  'a comparação ignora caixa e espaços repetidos');
select throws_ok($$ select public.create_region(pg_temp.unit('SP'), 'Regiao Norte 536') $$, 'PT409', 'region_name_taken',
  'e ignora acentos');
select throws_ok($$ select public.create_region(pg_temp.unit('SP'), chr(160) || 'Região Norte 536' || chr(160)) $$,
  'PT409', 'region_name_taken', 'o NBSP nas pontas não faz outro nome');
select pg_temp.login('nat');
select lives_ok($$ insert into created select 'mg', public.create_region(pg_temp.unit('MG'), 'Região Norte 536') $$,
  'o mesmo nome em outro estado vale');
select pg_temp.login('spm');
select lives_ok($$ insert into created select 'nbsp', public.create_region(pg_temp.unit('SP'), chr(160) || ' Região Sul 536' || chr(160)) $$,
  'nome com NBSP nas pontas é aceito');
select is((select u.name from public.units u join created c on c.id = u.id where c.key = 'nbsp'), 'Região Sul 536',
  'e gravado sem o NBSP');
select throws_ok($$ select public.create_region(pg_temp.unit('SP'), chr(160) || chr(160) || 'x' || chr(160)) $$,
  'PT422', 'region_name_invalid', 'NBSP não conta como letra para o tamanho mínimo');
select throws_ok($$ select public.create_region(pg_temp.unit('SP'), 'Região' || chr(8203) || 'Oculta') $$,
  'PT422', 'region_name_invalid', 'caractere invisível (espaço de largura zero) é recusado');
select throws_ok($$ select public.create_region(pg_temp.unit('SP'), 'Região' || chr(65279) || 'Oculta') $$,
  'PT422', 'region_name_invalid', 'e o BOM também');

-- ---------------------------------------------------------------------------------------
-- 2. Arquivar região
-- ---------------------------------------------------------------------------------------
reset role;
select throws_ok($$ update public.units set status = 'archived' where slug = 'aj536b' $$, 'PT409', 'region_has_members',
  'região com gente não se arquiva');
select throws_ok($$ update public.units set status = 'archived' where slug = 'aj536c' $$, 'PT409', 'region_has_teams',
  'região com equipe ativa não se arquiva');
select throws_ok($$ update public.units set status = 'archived' where slug = 'aj536a' $$, 'PT422', 'region_has_coverage',
  'região com área continua não se arquivando');
update public.units set status = 'archived' where slug = 'aj536t';
select lives_ok($$ update public.units set status = 'archived' where slug = 'aj536c' $$,
  'com a equipe arquivada, a região se arquiva');
select lives_ok($$ update public.units set status = 'archived' where slug = 'aj536d' $$, 'região vazia se arquiva');
set local role authenticated;
select pg_temp.login('spm');
select lives_ok($$ select public.create_region(pg_temp.unit('SP'), 'Arquivada 536') $$,
  'o nome de uma região arquivada fica livre');

-- ---------------------------------------------------------------------------------------
-- 3. Município inteiro com distrito dele
-- ---------------------------------------------------------------------------------------
select throws_ok(
  $$ select public.set_region_coverage(pg_temp.unit('aj536e'), array[3547809], array[354780908], '{}', true) $$,
  'PT422', 'coverage_area_overlap', 'set_region_coverage recusa o município inteiro junto com distrito dele');
select throws_ok(
  $$ select public.set_state_coverage(pg_temp.unit('SP'),
       jsonb_build_object(pg_temp.unit('aj536e')::text,
                          jsonb_build_object('municipalities', jsonb_build_array(3547809), 'districts', jsonb_build_array(354780908))),
       public.state_coverage_version(pg_temp.unit('SP')), '{}', true) $$,
  'PT422', 'coverage_area_overlap', 'set_state_coverage também, na mesma região');
select lives_ok(
  $$ select public.set_state_coverage(pg_temp.unit('SP'),
       jsonb_build_object(pg_temp.unit('aj536a')::text, jsonb_build_object('municipalities', jsonb_build_array(3547809)),
                          pg_temp.unit('aj536e')::text, jsonb_build_object('districts', jsonb_build_array(354780908))),
       public.state_coverage_version(pg_temp.unit('SP')), '{}', true) $$,
  'em regiões diferentes vale: o distrito prevalece sobre o município');

select * from finish();
rollback;
