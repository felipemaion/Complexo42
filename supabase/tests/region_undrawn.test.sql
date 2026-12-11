-- Região ainda não desenhada (#528): o primeiro Salvar de uma região não pode esvaziar as outras regiões do estado que
-- ainda não têm área. Região sem nenhuma linha em `unit_coverage` = não desenhada.
-- - Equipe dela: quem não é coberto conta como da própria região. Todos descobertos: fica. Todos cobertos por outra
--   região: vai para ela. Parte coberta: equipe mista; opções: o estado, a própria região e a que cobre. Estado ou a
--   própria região: ninguém sai da equipe.
-- - Pessoa direto nela: `coalesce(cobertura, unidade atual)`; descoberta, fica. Direto numa região desenhada e
--   descoberta: vai para o estado.
-- - A prévia (`p_dry_run`) mostra a mesma regra (`targets`, `region_members`, contagens) e não grava nada.
-- Pessoas e regiões fictícias, só nesta transação.
begin;
create extension if not exists pgtap with schema extensions;

select plan(25);

-- D: a região que vai ser desenhada agora (o primeiro Salvar). U e V: regiões sem área.
insert into public.units (type_id, parent_id, slug, name, path)
select t.id, u.id, v.slug, v.slug, v.slug::extensions.ltree
from (values ('nd528d'), ('nd528u'), ('nd528v')) as v (slug)
join public.unit_types t on t.key = 'region'
join public.units u on u.state_code = 'SP';

create function pg_temp.unit(p_code text) returns uuid language sql stable as $$
  select id from public.units where state_code = p_code or slug = p_code order by path limit 1
$$;

-- Três equipes em U: todos descobertos (t1), mista (t2), todos na área nova de D (t3).
insert into public.units (type_id, parent_id, slug, name, path)
select t.id, pg_temp.unit('nd528u'), v.slug, v.slug, 'x'::extensions.ltree
from (values ('nd528t1'), ('nd528t2'), ('nd528t3')) as v (slug)
join public.unit_types t on t.is_team;

create temp table people (name text primary key, id uuid not null unique, municipality integer not null);
insert into people values
  ('spm', '00000000-0000-0000-0000-000000528501', 3106200),  -- manager de SP (mora em MG: fora das contagens)
  ('a1',  '00000000-0000-0000-0000-000000528502', 3550308),  -- t1, descoberto
  ('a2',  '00000000-0000-0000-0000-000000528503', 3550308),  -- t1, descoberto
  ('b1',  '00000000-0000-0000-0000-000000528504', 3547809),  -- t2, na área nova de D
  ('b2',  '00000000-0000-0000-0000-000000528505', 3550308),  -- t2, descoberto
  ('c1',  '00000000-0000-0000-0000-000000528506', 3547809),  -- t3, na área nova de D
  ('c2',  '00000000-0000-0000-0000-000000528507', 3547809),  -- t3, na área nova de D
  ('d1',  '00000000-0000-0000-0000-000000528508', 3550308),  -- direto em U, descoberto
  ('d2',  '00000000-0000-0000-0000-000000528509', 3547809),  -- direto em U, na área nova de D
  ('s1',  '00000000-0000-0000-0000-000000528510', 3550308),  -- no estado, descoberto
  ('e1',  '00000000-0000-0000-0000-000000528511', 3550308);  -- direto em D (que vai ser desenhada), descoberto
grant select on people to authenticated;

create function pg_temp.person(p_name text) returns uuid language sql stable as $$ select id from people where name = p_name $$;
create function pg_temp.login(p_name text) returns void language sql as $$
  select set_config('request.jwt.claims', json_build_object('sub', pg_temp.person(p_name), 'role', 'authenticated')::text, true)
$$;
create function pg_temp.put_in(p_name text, p_unit uuid) returns void language sql as $$
  update public.unit_members set left_at = now(), left_reason = 'moved' where profile_id = pg_temp.person(p_name) and left_at is null;
  insert into public.unit_members (unit_id, profile_id) values (p_unit, pg_temp.person(p_name));
$$;
create function pg_temp.unit_of(p_name text) returns uuid language sql stable as $$
  select unit_id from public.unit_members where profile_id = pg_temp.person(p_name) and left_at is null
$$;
create function pg_temp.parent_of(p_slug text) returns uuid language sql stable as $$
  select parent_id from public.units where slug = p_slug
$$;

insert into auth.users (id, email) select id, name || '528n@exemplo.org' from people;
insert into public.profiles (id, display_name_enc, municipality_code, consent_version)
select id, 'v1.AAAAAAAAAAAAAAAA.' || rpad(name, 22, 'x'), municipality, 'v1' from people;
update public.profiles set access_status = 'active', status = 'active' where id in (select id from people);
insert into public.consent_acceptances (user_id, version) select id, app.current_consent_version() from people;
insert into public.house_members (profile_id, house_key, join_method, joined_at, accepted_at)
select id, 'esparta', 'self', now() - interval '8 days', now() - interval '8 days' from people;
insert into public.role_assignments (profile_id, role, unit_id) values (pg_temp.person('spm'), 'manager', pg_temp.unit('SP'));

select pg_temp.put_in(name, pg_temp.unit('nd528t1')) from people where name in ('a1', 'a2');
select pg_temp.put_in(name, pg_temp.unit('nd528t2')) from people where name in ('b1', 'b2');
select pg_temp.put_in(name, pg_temp.unit('nd528t3')) from people where name in ('c1', 'c2');
select pg_temp.put_in(name, pg_temp.unit('nd528u')) from people where name in ('d1', 'd2');
select pg_temp.put_in('e1', pg_temp.unit('nd528d'));

select ok(not app.region_is_drawn(pg_temp.unit('nd528u')), 'U começa sem área: não desenhada');

-- ---------------------------------------------------------------------------------------
-- 1. A prévia do primeiro Salvar de D (Santo André)
-- ---------------------------------------------------------------------------------------
create temp table before_counts as
select (select count(*) from public.unit_coverage) as coverage,
       (select count(*) from public.unit_members) as links,
       (select count(*) from public.audit_log) as audit;
create temp table preview (summary jsonb);
grant select, insert on preview to authenticated;

set local role authenticated;
select pg_temp.login('spm');
insert into preview select public.set_region_coverage(pg_temp.unit('nd528d'), array[3547809], '{}', '{}', true);

create function pg_temp.members_of(p_unit uuid) returns integer language sql stable as $$
  select (e ->> 'members')::integer from preview, jsonb_array_elements(summary -> 'region_members') as e
  where (e ->> 'unit')::uuid = p_unit
$$;
create function pg_temp.mixed(p_team text) returns jsonb language sql stable as $$
  select e from preview, jsonb_array_elements(summary -> 'mixed_teams') as e where (e ->> 'team')::uuid = pg_temp.unit(p_team)
$$;

select is(pg_temp.members_of(pg_temp.unit('nd528u')), 4, 'na prévia, U fica com quem é descoberto (a1, a2, b2, d1)');
select is(pg_temp.members_of(pg_temp.unit('nd528d')), 4, 'D passa a ter quem mora na área nova (b1, c1, c2, d2)');
select is(pg_temp.members_of(pg_temp.unit('nd528v')), 0, 'V, sem área e sem gente, aparece com zero');
select is((select (summary ->> 'teams_moved')::integer from preview), 1, 'só t3 (toda na área nova) muda de região');
select is((select (summary ->> 'members_moved')::integer from preview), 2,
  'mudam de unidade d2 (na área nova) e e1 (descoberto em D, que passa a ter área)');
select ok(pg_temp.mixed('nd528t1') is null, 't1, toda descoberta, não é mista');
select is(
  array(select t::uuid from jsonb_array_elements_text(pg_temp.mixed('nd528t2') -> 'targets') as t order by 1),
  array(select u from unnest(array[pg_temp.unit('SP'), pg_temp.unit('nd528u'), pg_temp.unit('nd528d')]) as u order by 1),
  't2 é mista: as opções são o estado, a própria U e D');
select ok((pg_temp.mixed('nd528t2') ->> 'decision_required')::boolean, 'e pede decisão');

reset role;
select ok(
  (select coverage = (select count(*) from public.unit_coverage)
      and links = (select count(*) from public.unit_members)
      and audit = (select count(*) from public.audit_log)
   from before_counts)
  and pg_temp.parent_of('nd528t3') = pg_temp.unit('nd528u'),
  'a prévia não grava nada');

-- ---------------------------------------------------------------------------------------
-- 2. Salvar
-- ---------------------------------------------------------------------------------------
set local role authenticated;
select pg_temp.login('spm');
select throws_ok(
  $$ select public.set_region_coverage(pg_temp.unit('nd528d'), array[3547809], '{}', '{}', false) $$,
  'PT409', null, 'sem decidir t2, o banco recusa');
select throws_ok(
  $$ select public.set_region_coverage(pg_temp.unit('nd528d'), array[3547809], '{}',
       jsonb_build_object(pg_temp.unit('nd528t2')::text, pg_temp.unit('nd528v')::text), false) $$,
  'PT422', null, 'região que não cobre ninguém da equipe não é decisão válida');
select lives_ok(
  $$ select public.set_region_coverage(pg_temp.unit('nd528d'), array[3547809], '{}',
       jsonb_build_object(pg_temp.unit('nd528t2')::text, pg_temp.unit('nd528u')::text), true) $$,
  'ficar em U é decisão válida');
select lives_ok(
  $$ select public.set_region_coverage(pg_temp.unit('nd528d'), array[3547809], '{}',
       jsonb_build_object(pg_temp.unit('nd528t2')::text, pg_temp.unit('SP')::text), false) $$,
  'subir t2 para o estado também é decisão válida');

reset role;
select is(pg_temp.parent_of('nd528t1'), pg_temp.unit('nd528u'), 't1 (toda descoberta) continua em U');
select is(pg_temp.parent_of('nd528t2'), pg_temp.unit('SP'), 't2 sobe para o estado, pela decisão');
select is(pg_temp.parent_of('nd528t3'), pg_temp.unit('nd528d'), 't3 (toda na área nova) vai para D');
select is(pg_temp.unit_of('d1'), pg_temp.unit('nd528u'), 'd1 (direto em U, descoberto) continua em U');
select is(pg_temp.unit_of('d2'), pg_temp.unit('nd528d'), 'd2 (direto em U, na área nova) vai para D');
select is(pg_temp.unit_of('s1'), pg_temp.unit('SP'), 's1 (no estado, descoberto) continua no estado');
select ok(pg_temp.unit_of('b1') = pg_temp.unit('nd528t2') and pg_temp.unit_of('b2') = pg_temp.unit('nd528t2'),
  'b1 e b2 continuam em t2: escolher o estado não tira ninguém da equipe');
select is(pg_temp.unit_of('e1'), pg_temp.unit('SP'), 'e1 (direto em D, agora desenhada, descoberto) vai para o estado');
select ok(app.region_is_drawn(pg_temp.unit('nd528d')), 'D agora tem área: desenhada');

-- Um segundo Salvar (agora D desenhada, U ainda não) também não esvazia U.
set local role authenticated;
select pg_temp.login('spm');
select lives_ok(
  $$ select public.set_region_coverage(pg_temp.unit('nd528d'), array[3547809, 3548708], '{}', '{}', false) $$,
  'D ganha mais uma área');
reset role;
select ok(pg_temp.parent_of('nd528t1') = pg_temp.unit('nd528u') and pg_temp.unit_of('d1') = pg_temp.unit('nd528u'),
  'e U continua com t1 e d1');

select * from finish();
rollback;
