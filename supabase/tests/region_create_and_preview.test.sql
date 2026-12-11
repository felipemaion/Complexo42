-- Tela da coordenação estadual (#528, PR 4a): criar região e a prévia da cobertura.
-- 1. `create_region(estado, nome)`: só o gestor com escopo sobre o estado (o estadual ou o nacional); o pai é sempre
--    um estado; o nome é aparado e limitado; nomes que dão o mesmo slug viram slugs diferentes; grava `region_created`.
--    O nome repetido (PT409) está em region_adjustments.test.sql (#536).
-- 2. A prévia (`p_dry_run`) traz `region_members` (quantos membros do estado cada região e o próprio estado passariam
--    a ter, pela área) e, em cada equipe mista, `targets`: as opções de decisão válidas (o estado, a própria região, se nunca teve área,
--    quando ela não tem área, e as regiões DO ESTADO que cobrem algum integrante). Nada da prévia fica gravado.
-- Pessoas e regiões fictícias, só nesta transação.
begin;
create extension if not exists pgtap with schema extensions;

select plan(26);

insert into public.units (type_id, parent_id, slug, name, path)
select t.id, u.id, v.slug, v.slug, v.slug::extensions.ltree
from (values ('SP', 'pa528'), ('SP', 'pb528'), ('SP', 'pc528'), ('MG', 'pm528')) as v (state, slug)
join public.unit_types t on t.key = 'region'
join public.units u on u.state_code = v.state;

create temp table people (name text primary key, id uuid not null unique, municipality integer not null);
insert into people values
  ('nat',   '00000000-0000-0000-0000-000000528401', 3106200),  -- manager nacional
  ('spm',   '00000000-0000-0000-0000-000000528402', 3106200),  -- manager de SP
  ('spmon', '00000000-0000-0000-0000-000000528403', 3106200),  -- monitor de SP
  ('am',    '00000000-0000-0000-0000-000000528404', 3106200),  -- manager da região A
  ('mgm',   '00000000-0000-0000-0000-000000528405', 3106200),  -- manager de MG
  ('x1',    '00000000-0000-0000-0000-000000528406', 3547809),  -- coberto por A
  ('x2',    '00000000-0000-0000-0000-000000528407', 3548708),  -- coberto por B
  ('x3',    '00000000-0000-0000-0000-000000528408', 3106200),  -- MG, coberto pela região de MG
  ('x4',    '00000000-0000-0000-0000-000000528409', 3547809),  -- coberto por A, fora de equipe
  ('x5',    '00000000-0000-0000-0000-000000528410', 3534401);  -- coberto por C
grant select on people to authenticated;

create function pg_temp.person(p_name text) returns uuid language sql stable as $$ select id from people where name = p_name $$;
create function pg_temp.unit(p_code text) returns uuid language sql stable as $$
  select id from public.units where state_code = p_code or slug = p_code or (p_code = 'br' and parent_id is null) order by path limit 1
$$;
create function pg_temp.login(p_name text) returns void language sql as $$
  select set_config('request.jwt.claims', json_build_object('sub', pg_temp.person(p_name), 'role', 'authenticated')::text, true)
$$;
create function pg_temp.put_in_team(p_name text, p_team uuid) returns void language sql as $$
  update public.unit_members set left_at = now(), left_reason = 'moved' where profile_id = pg_temp.person(p_name) and left_at is null;
  insert into public.unit_members (unit_id, profile_id) values (p_team, pg_temp.person(p_name));
$$;

-- A cobertura vem antes das pessoas: o cadastro já as aloca.
insert into public.unit_coverage (unit_id, municipality_code) values
  (pg_temp.unit('pa528'), 3547809), (pg_temp.unit('pb528'), 3548708), (pg_temp.unit('pc528'), 3534401),
  (pg_temp.unit('pm528'), 3106200);

insert into auth.users (id, email) select id, name || '528p@exemplo.org' from people;
insert into public.profiles (id, display_name_enc, municipality_code, consent_version)
select id, 'v1.AAAAAAAAAAAAAAAA.' || rpad(name, 22, 'x'), municipality, 'v1' from people;
update public.profiles set access_status = 'active', status = 'active' where id in (select id from people);
insert into public.consent_acceptances (user_id, version) select id, app.current_consent_version() from people;
insert into public.house_members (profile_id, house_key, join_method, joined_at, accepted_at)
select id, 'esparta', 'self', now() - interval '8 days', now() - interval '8 days' from people;
insert into public.role_assignments (profile_id, role, unit_id) values
  (pg_temp.person('nat'), 'manager', pg_temp.unit('br')),
  (pg_temp.person('spm'), 'manager', pg_temp.unit('SP')),
  (pg_temp.person('spmon'), 'monitor', pg_temp.unit('SP')),
  (pg_temp.person('am'), 'manager', pg_temp.unit('pa528')),
  (pg_temp.person('mgm'), 'manager', pg_temp.unit('MG'));

-- Equipe da região A com gente de A, de B, de C e de MG: já mista, e continua mista depois da mudança.
insert into public.units (type_id, parent_id, slug, name, path)
select t.id, pg_temp.unit('pa528'), 'tq528', 'Equipe mista', 'x'::extensions.ltree
from public.unit_types t where t.is_team;
select pg_temp.put_in_team(name, pg_temp.unit('tq528')) from people where name in ('x1', 'x2', 'x3', 'x5');

-- O id de SP fica guardado: quem é de outro estado não enxerga a unidade pela RLS.
create temp table sp (id uuid not null);
insert into sp select pg_temp.unit('SP');
grant select on sp to authenticated;

create temp table created (key text primary key, id uuid not null);
grant select, insert on created to authenticated;
create function pg_temp.created(p_key text) returns uuid language sql stable as $$ select id from created where key = p_key $$;

-- ---------------------------------------------------------------------------------------
-- 1. create_region
-- ---------------------------------------------------------------------------------------
set local role authenticated;

select pg_temp.login('spm');
insert into created select 'r1', public.create_region(pg_temp.unit('SP'), '  Região nova  ');
insert into created select 'r2', public.create_region(pg_temp.unit('SP'), 'Região nova!');
select pg_temp.login('nat');
insert into created select 'r3', public.create_region(pg_temp.unit('SP'), 'Região da nacional');

reset role;
select is(
  (select u.name from public.units u where u.id = pg_temp.created('r1')), 'Região nova',
  'o gestor estadual cria a região, com o nome aparado');
select ok(
  (select t.key = 'region' and u.parent_id = pg_temp.unit('SP') and u.status = 'active'
   from public.units u join public.unit_types t on t.id = u.type_id where u.id = pg_temp.created('r1')),
  'a região é do tipo região, ativa, logo abaixo do estado');
select isnt(
  (select u.path::text from public.units u where u.id = pg_temp.created('r1')),
  (select u.path::text from public.units u where u.id = pg_temp.created('r2')),
  'dois nomes com o mesmo slug no mesmo estado viram caminhos diferentes');
select ok(
  (select u.parent_id = pg_temp.unit('SP') from public.units u where u.id = pg_temp.created('r3')),
  'o gestor nacional também cria região no estado');
select is(
  (select count(*)::integer from public.audit_log a
   where a.event = 'region_created' and a.target_id = pg_temp.created('r1') and a.actor_id = pg_temp.person('spm')),
  1, 'a criação fica no audit_log, com quem criou e a região');

set local role authenticated;
select pg_temp.login('spmon');
select throws_ok($$ select public.create_region(pg_temp.unit('SP'), 'Região do monitor') $$, '42501', null,
  'o monitor estadual não cria região');
select pg_temp.login('am');
select throws_ok($$ select public.create_region(pg_temp.unit('SP'), 'Região do regional') $$, '42501', null,
  'o coordenador regional não cria região');
select pg_temp.login('mgm');
select throws_ok($$ select public.create_region((select id from sp), 'Região de fora') $$, '42501', null,
  'o gestor de outro estado não cria região');
select pg_temp.login('spm');
select throws_ok($$ select public.create_region(pg_temp.unit('pa528'), 'Sub-região') $$, 'PT422', null,
  'região não fica abaixo de outra região');
select throws_ok($$ select public.create_region(pg_temp.unit('br'), 'Região na raiz') $$, 'PT422', null,
  'região não fica na raiz');
select throws_ok($$ select public.create_region(null, 'Sem estado') $$, 'PT422', null,
  'região sem estado é recusada');
select throws_ok($$ select public.create_region(pg_temp.unit('SP'), ' x ') $$, 'PT422', null,
  'nome curto demais é recusado');
select throws_ok($$ select public.create_region(pg_temp.unit('SP'), repeat('a', 81)) $$, 'PT422', null,
  'nome longo demais é recusado');
select throws_ok($$ select public.create_region(pg_temp.unit('SP'), 'Nome' || chr(10) || 'quebrado') $$, 'PT422', null,
  'nome com caractere de controle é recusado');

-- ---------------------------------------------------------------------------------------
-- 2. A prévia: B passa a cobrir também o município de A.
-- ---------------------------------------------------------------------------------------
reset role;
create temp table before_counts as
select (select count(*) from public.unit_coverage) as coverage,
       (select count(*) from public.unit_members) as links,
       (select count(*) from public.unit_members where left_at is null) as open_links,
       (select count(*) from public.audit_log) as audit,
       (select parent_id from public.units where slug = 'tq528') as team_parent;

create temp table preview (summary jsonb);
grant select, insert on preview to authenticated;

set local role authenticated;
select pg_temp.login('spm');
insert into preview
select public.set_region_coverage(pg_temp.unit('pb528'), array[3548708, 3547809], '{}', '{}', true);

create function pg_temp.members_of(p_unit uuid) returns integer language sql stable as $$
  select (e ->> 'members')::integer from preview, jsonb_array_elements(summary -> 'region_members') as e
  where (e ->> 'unit')::uuid = p_unit
$$;
create function pg_temp.mixed_targets(p_team uuid) returns uuid[] language sql stable as $$
  select array(select t::uuid from preview, jsonb_array_elements(summary -> 'mixed_teams') as e,
                      jsonb_array_elements_text(e -> 'targets') as t
               where (e ->> 'team')::uuid = p_team order by 1)
$$;

select is(pg_temp.members_of(pg_temp.unit('pb528')), 3, 'na prévia, B passaria a ter os três membros das suas áreas');
select is(pg_temp.members_of(pg_temp.unit('pa528')), 0, 'e A ficaria sem ninguém');
select is(pg_temp.members_of(pg_temp.unit('pc528')), 1, 'C, que não muda, continua com o seu');
select is(pg_temp.members_of(pg_temp.unit('SP')),
  (select count(distinct p.id)::integer from public.profiles p
   join public.unit_members m on m.profile_id = p.id and m.left_at is null where p.state_code = 'SP')
  - (select sum((e ->> 'members')::integer)::integer from preview, jsonb_array_elements(summary -> 'region_members') as e
     where (e ->> 'unit')::uuid <> pg_temp.unit('SP')),
  'o próprio estado fica com os membros de SP que nenhuma região leva (a conta fecha com o total do estado)');
select ok(pg_temp.members_of(pg_temp.unit('pm528')) is null, 'região de outro estado não aparece na contagem');
select is(pg_temp.members_of(pg_temp.created('r1')), 0, 'a região nova, ainda sem áreas, aparece com zero');

-- A fica sem área (B tomou a única): região não desenhada, então ficar em A também é opção, ao lado do estado.
select is(
  pg_temp.mixed_targets(pg_temp.unit('tq528')),
  array(select u from unnest(array[pg_temp.unit('SP'), pg_temp.unit('pb528'), pg_temp.unit('pc528')]) as u order by 1),
  'as opções da equipe mista são o estado e as regiões do estado que cobrem integrantes, sem a de outro estado; A, esvaziada depois de ter área, não é opção (#541)');

select lives_ok(
  $$ select public.set_region_coverage(pg_temp.unit('pb528'), array[3548708, 3547809], '{}',
       jsonb_build_object(pg_temp.unit('tq528')::text, t::text), true)
     from unnest(pg_temp.mixed_targets(pg_temp.unit('tq528'))) as t $$,
  'cada opção oferecida é uma decisão válida');
select throws_ok(
  $$ select public.set_region_coverage(pg_temp.unit('pb528'), array[3548708, 3547809], '{}',
       jsonb_build_object(pg_temp.unit('tq528')::text, pg_temp.unit('pm528')::text), true) $$,
  'PT422', null, 'e a região de outro estado, que fica de fora, seria recusada');

reset role;
select is((select count(*) from public.unit_coverage), (select coverage from before_counts),
  'a prévia não deixa linha em unit_coverage');
select ok(
  (select links = (select count(*) from public.unit_members)
      and open_links = (select count(*) from public.unit_members where left_at is null)
   from before_counts),
  'nem em unit_members');
select ok(
  (select audit = (select count(*) from public.audit_log)
      and team_parent = (select parent_id from public.units where slug = 'tq528')
   from before_counts),
  'nem no audit_log, e a equipe não muda de lugar');

select * from finish();
rollback;
