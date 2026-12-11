-- Prévia do mapa do estado (#555): a prévia conta quem muda sem gravar, e o resumo dela é o mesmo do Salvar, menos
-- `region_members`, que só a prévia calcula (#536: no Salvar ele varreria a UF inteira à toa). `moved_teams` (#536) diz
-- quais equipes mudam de região, de onde e para onde, nos dois.
-- O cenário passa por todos os caminhos da realocação: troca de áreas entre duas regiões, quem está no estado, região
-- esvaziada (volta ao estado, `members_to_state`), região que nunca teve área (fica nela), equipe que muda de região
-- sozinha e equipe mista com decisão (quem não é coberto pela região escolhida sai da equipe).
-- Pessoas e regiões fictícias, só nesta transação.
begin;
create extension if not exists pgtap with schema extensions;

select plan(8);

-- A cobre Santo André; B, São Bernardo; E, Diadema (vai ser esvaziada); N nunca tem área.
insert into public.units (type_id, parent_id, slug, name, path)
select t.id, u.id, v.slug, v.slug, v.slug::extensions.ltree
from (values ('pv555a'), ('pv555b'), ('pv555e'), ('pv555n')) as v (slug)
join public.unit_types t on t.key = 'region'
join public.units u on u.state_code = 'SP';

create function pg_temp.unit(p_code text) returns uuid language sql stable as $$
  select id from public.units where state_code = p_code or slug = p_code order by path limit 1
$$;

-- T: equipe em A só com gente de Santo André (vai sozinha para B). M: equipe em A mista depois do pedido.
insert into public.units (type_id, parent_id, slug, name, path)
select t.id, pg_temp.unit('pv555a'), v.slug, v.slug, 'x'::extensions.ltree
from (values ('pv555t'), ('pv555m')) as v (slug), public.unit_types t where t.is_team and t.key = 'team';

insert into public.unit_coverage (unit_id, municipality_code) values
  (pg_temp.unit('pv555a'), 3547809), (pg_temp.unit('pv555b'), 3548708), (pg_temp.unit('pv555e'), 3513801);

create temp table people (name text primary key, id uuid not null unique, municipality integer not null, place text not null);
insert into people values
  ('spm', '00000000-0000-0000-0000-000000555501', 3106200, 'MG'),      -- manager de SP (mora em MG)
  ('s1',  '00000000-0000-0000-0000-000000555502', 3547809, 'SP'),      -- no estado, Santo André
  ('s2',  '00000000-0000-0000-0000-000000555503', 3550308, 'SP'),      -- no estado, descoberto
  ('a1',  '00000000-0000-0000-0000-000000555504', 3547809, 'pv555a'),  -- em A, Santo André
  ('b1',  '00000000-0000-0000-0000-000000555505', 3548708, 'pv555b'),  -- em B, São Bernardo
  ('e1',  '00000000-0000-0000-0000-000000555506', 3513801, 'pv555e'),  -- em E, Diadema
  ('e2',  '00000000-0000-0000-0000-000000555507', 3550308, 'pv555e'),  -- em E, descoberto
  ('n1',  '00000000-0000-0000-0000-000000555508', 3550308, 'pv555n'),  -- em N, descoberto
  ('t1',  '00000000-0000-0000-0000-000000555509', 3547809, 'pv555t'),  -- na equipe T, Santo André
  ('m1',  '00000000-0000-0000-0000-000000555510', 3547809, 'pv555m'),  -- na equipe M, Santo André
  ('m2',  '00000000-0000-0000-0000-000000555511', 3548708, 'pv555m');  -- na equipe M, São Bernardo
grant select on people to authenticated;

create function pg_temp.person(p_name text) returns uuid language sql stable as $$ select id from people where name = p_name $$;
create function pg_temp.put_in(p_name text, p_unit uuid) returns void language sql as $$
  update public.unit_members set left_at = now(), left_reason = 'moved' where profile_id = pg_temp.person(p_name) and left_at is null;
  insert into public.unit_members (unit_id, profile_id) values (p_unit, pg_temp.person(p_name));
$$;
create function pg_temp.unit_of(p_name text) returns uuid language sql stable as $$
  select unit_id from public.unit_members where profile_id = pg_temp.person(p_name) and left_at is null
$$;

insert into auth.users (id, email) select id, name || '555p@exemplo.org' from people;
insert into public.profiles (id, display_name_enc, municipality_code, consent_version)
select id, 'v1.AAAAAAAAAAAAAAAA.' || rpad(name, 22, 'x'), municipality, 'v1' from people;
update public.profiles set access_status = 'active', status = 'active' where id in (select id from people);
insert into public.consent_acceptances (user_id, version) select id, app.current_consent_version() from people;
insert into public.house_members (profile_id, house_key, join_method, joined_at, accepted_at)
select id, 'esparta', 'self', now() - interval '8 days', now() - interval '8 days' from people;
insert into public.role_assignments (profile_id, role, unit_id) values (pg_temp.person('spm'), 'manager', pg_temp.unit('SP'));
select pg_temp.put_in(name, pg_temp.unit(place)) from people where name <> 'spm';

-- O pedido: A e B trocam as áreas, B leva Diadema (E fica vazia), e M (mista) vai para B.
create temp table req as select pg_temp.unit('SP') as sp, jsonb_build_object(
    pg_temp.unit('pv555a')::text, jsonb_build_object('municipalities', jsonb_build_array(3548708)),
    pg_temp.unit('pv555b')::text, jsonb_build_object('municipalities', jsonb_build_array(3547809, 3513801)),
    pg_temp.unit('pv555e')::text, jsonb_build_object('municipalities', '[]'::jsonb)) as regions,
  jsonb_build_object(pg_temp.unit('pv555m')::text, pg_temp.unit('pv555b')) as decisions;
create temp table result (kind text primary key, summary jsonb);
grant select on req to authenticated;
grant select, insert on result to authenticated;

select set_config('request.jwt.claims', json_build_object('sub', pg_temp.person('spm'), 'role', 'authenticated')::text, true);
set local role authenticated;
insert into result
select 'preview', public.set_state_coverage(r.sp, r.regions, public.state_coverage_version(r.sp), r.decisions, true) - 'version'
from req as r;
reset role;

select is(pg_temp.unit_of('b1'), pg_temp.unit('pv555b'), 'a prévia não move ninguém');
select is(pg_temp.unit_of('m2'), pg_temp.unit('pv555m'), 'a prévia não tira ninguém da equipe');

set local role authenticated;
insert into result
select 'save', public.set_state_coverage(r.sp, r.regions, public.state_coverage_version(r.sp), r.decisions, false) - 'version'
from req as r;
reset role;

select is((select summary - 'region_members' from result where kind = 'preview'), (select summary from result where kind = 'save'),
  'a prévia e o Salvar dão o mesmo resumo, campo a campo, fora region_members');
select ok((select summary ? 'region_members' from result where kind = 'preview'), 'a prévia traz region_members');
select ok((select not summary ? 'region_members' from result where kind = 'save'), 'o Salvar não calcula region_members');
select is(
  (select jsonb_agg(e order by e ->> 'team') from result, jsonb_array_elements(summary -> 'moved_teams') as e where kind = 'save'),
  (select jsonb_agg(jsonb_build_object('team', u.id, 'from', pg_temp.unit('pv555a'), 'to', pg_temp.unit('pv555b')) order by u.id::text)
   from public.units u where u.slug in ('pv555t', 'pv555m')),
  'moved_teams: T (sozinha) e M (pela decisão) saem de A para B');
select is((select jsonb_build_object('members_moved', summary -> 'members_moved', 'members_to_state', summary -> 'members_to_state',
                                     'teams_moved', summary -> 'teams_moved')
           from result where kind = 'save'),
  '{"members_moved": 6, "members_to_state": 1, "teams_moved": 2}'::jsonb,
  'o cenário passa pelos caminhos: s1, a1, b1, e1, e2 e m2 mudam; e2 volta ao estado; T e M mudam de região');
select is(jsonb_build_object('e2', pg_temp.unit_of('e2') = pg_temp.unit('SP'), 'n1', pg_temp.unit_of('n1') = pg_temp.unit('pv555n'),
                             'm2', pg_temp.unit_of('m2') = pg_temp.unit('pv555a')),
  '{"e2": true, "n1": true, "m2": true}'::jsonb,
  'o Salvar: E esvaziada devolve e2 ao estado, N segura n1 e m2 sai da equipe para A');

select * from finish();
rollback;
