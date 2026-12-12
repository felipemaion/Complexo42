-- Região esvaziada (#541, decisão de 11/12/2026): a regra da região não desenhada (#528) vale só para a região que
-- NUNCA teve área. `units.coverage_first_set_at` marca a primeira área gravada e nunca é apagada.
-- - Nunca teve área: os moradores dela ficam nela, como no #528.
-- - Teve área e foi esvaziada: os moradores dela voltam à unidade do estado; a prévia conta quem volta
--   (`members_to_state`) e não grava nada, nem a marca.
-- Pessoas e regiões fictícias, só nesta transação.
begin;
create extension if not exists pgtap with schema extensions;

select plan(11);

-- E: vai ganhar área e depois ser esvaziada. N: nunca tem área.
insert into public.units (type_id, parent_id, slug, name, path)
select t.id, u.id, v.slug, v.slug, v.slug::extensions.ltree
from (values ('em541e'), ('em541n')) as v (slug)
join public.unit_types t on t.key = 'region'
join public.units u on u.state_code = 'SP';

create function pg_temp.unit(p_code text) returns uuid language sql stable as $$
  select id from public.units where state_code = p_code or slug = p_code order by path limit 1
$$;

create temp table people (name text primary key, id uuid not null unique, municipality integer not null);
insert into people values
  ('spm', '00000000-0000-0000-0000-000000541701', 3106200),  -- manager de SP (mora em MG: fora das contagens)
  ('e1',  '00000000-0000-0000-0000-000000541702', 3547809),  -- direto em E, em Santo André (a área de E)
  ('e2',  '00000000-0000-0000-0000-000000541703', 3550308),  -- direto em E, descoberto
  ('n1',  '00000000-0000-0000-0000-000000541704', 3550308);  -- direto em N, descoberto
grant select on people to authenticated;

create function pg_temp.person(p_name text) returns uuid language sql stable as $$ select id from people where name = p_name $$;
create function pg_temp.put_in(p_name text, p_unit uuid) returns void language sql as $$
  update public.unit_members set left_at = now(), left_reason = 'moved' where profile_id = pg_temp.person(p_name) and left_at is null;
  insert into public.unit_members (unit_id, profile_id) values (p_unit, pg_temp.person(p_name));
$$;
create function pg_temp.unit_of(p_name text) returns uuid language sql stable as $$
  select unit_id from public.unit_members where profile_id = pg_temp.person(p_name) and left_at is null
$$;
create function pg_temp.first_set(p_slug text) returns timestamptz language sql stable as $$
  select coverage_first_set_at from public.units where slug = p_slug
$$;

insert into auth.users (id, email) select id, name || '541e@exemplo.org' from people;
insert into public.profiles (id, display_name_enc, municipality_code, consent_version)
select id, 'v1.AAAAAAAAAAAAAAAA.' || rpad(name, 22, 'x'), municipality, 'v1' from people;
update public.profiles set access_status = 'active', status = 'active' where id in (select id from people);
insert into public.consent_acceptances (user_id, version) select id, app.current_consent_version() from people;
insert into public.house_members (profile_id, house_key, join_method, joined_at, accepted_at)
select id, 'esparta', 'self', now() - interval '8 days', now() - interval '8 days' from people;
insert into public.role_assignments (profile_id, role, unit_id) values (pg_temp.person('spm'), 'manager', pg_temp.unit('SP'));

select pg_temp.put_in(name, pg_temp.unit('em541e')) from people where name in ('e1', 'e2');
select pg_temp.put_in('n1', pg_temp.unit('em541n'));

select ok(pg_temp.first_set('em541e') is null and pg_temp.first_set('em541n') is null, 'as duas regiões começam sem marca');

select set_config('request.jwt.claims', json_build_object('sub', pg_temp.person('spm'), 'role', 'authenticated')::text, true);
set local role authenticated;

-- 1. A primeira área de E: a prévia não marca; o Salvar marca E e não marca N.
do $$ begin perform public.set_region_coverage(pg_temp.unit('em541e'), array[3547809], '{}', '{}', true); end $$;
reset role;
select ok(pg_temp.first_set('em541e') is null, 'a prévia da primeira área não marca a região');
set local role authenticated;
do $$ begin perform public.set_region_coverage(pg_temp.unit('em541e'), array[3547809], '{}', '{}', false); end $$;
reset role;
select ok(pg_temp.first_set('em541e') is not null, 'o Salvar da primeira área marca a região (coverage_first_set_at)');
select ok(pg_temp.first_set('em541n') is null, 'a região que não ganhou área segue sem marca');
select is(pg_temp.unit_of('e2'), pg_temp.unit('SP'), 'E desenhada: quem mora fora da área dela vai para o estado (regra de antes)');
select is(pg_temp.unit_of('n1'), pg_temp.unit('em541n'), 'N nunca teve área: o morador fica nela (#528)');

-- 2. Esvaziar E: a prévia conta quem volta para o estado e não grava nada.
set local role authenticated;
create temp table preview as select public.set_region_coverage(pg_temp.unit('em541e'), '{}', '{}', '{}', true) as summary;
reset role;
select is((select (summary ->> 'members_to_state')::integer from preview), 1, 'a prévia mostra quem volta para o estado (e1)');
select is(pg_temp.unit_of('e1'), pg_temp.unit('em541e'), 'a prévia não move ninguém');

-- 3. O Salvar esvazia E: e1 volta ao estado, a marca fica, N continua com o morador.
set local role authenticated;
do $$ begin perform public.set_region_coverage(pg_temp.unit('em541e'), '{}', '{}', '{}', false); end $$;
reset role;
select is(pg_temp.unit_of('e1'), pg_temp.unit('SP'), 'E esvaziada: o morador volta à unidade do estado');
select ok(pg_temp.first_set('em541e') is not null and app.region_is_drawn(pg_temp.unit('em541e')),
  'a marca nunca é apagada: E sem área ainda conta como desenhada');
select ok(not app.region_is_drawn(pg_temp.unit('em541n')) and pg_temp.unit_of('n1') = pg_temp.unit('em541n'),
  'N, que nunca teve área, segue não desenhada e com o morador');

select * from finish();
rollback;
