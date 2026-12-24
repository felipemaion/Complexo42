-- Filtro por turma na busca de pessoas (#519): `academy_cohort_candidates` (só anos aprovados de quem se pode ler) e o
-- `p_cohort` das duas buscas (só estreita; vale sozinho na busca por habilidade). Pessoas fictícias, só nesta transação.
begin;
create extension if not exists pgtap with schema extensions;

select plan(24);

create temp table unit_ids (slug text primary key, id uuid not null);
insert into unit_ids select path::text, id from public.units where path::text in ('br', 'br.sp', 'br.mg');
create function pg_temp.unit(p_path text) returns uuid language sql stable as $$ select id from unit_ids where slug = p_path $$;

create temp table people (name text primary key, id uuid not null unique, n int not null);
insert into people values
  ('nat',    '00000000-0000-0000-0000-000000000521', 1),  -- gestor nacional
  ('sp_mgr', '00000000-0000-0000-0000-000000000522', 2),  -- gestor de SP
  ('mon',    '00000000-0000-0000-0000-000000000523', 3),  -- coordenador (monitor) de SP
  ('spk',    '00000000-0000-0000-0000-000000000524', 4),  -- porta-voz de SP: busca, mas não lê a Academia
  ('plain',  '00000000-0000-0000-0000-000000000525', 5),  -- sem papel, com a própria turma
  ('a',      '00000000-0000-0000-0000-000000000526', 6),  -- SP, ano aprovado
  ('b',      '00000000-0000-0000-0000-000000000527', 7),  -- MG, ano aprovado
  ('c',      '00000000-0000-0000-0000-000000000528', 8),  -- SP, pendente
  ('d',      '00000000-0000-0000-0000-000000000529', 9),  -- SP, recusado
  ('susp',   '00000000-0000-0000-0000-000000000530', 10); -- SP, aprovado, conta suspensa
insert into auth.users (id, email) select id, name || '.519@exemplo.org' from people;
create function pg_temp.person(p_name text) returns uuid language sql stable as $$ select id from people where name = p_name $$;
create function pg_temp.login(p_name text) returns void language sql security definer as $$
  select set_config('request.jwt.claims', json_build_object('sub', pg_temp.person(p_name), 'role', 'authenticated')::text, true);
$$;
grant select on people, unit_ids to authenticated;

insert into public.municipalities (code, name, state_code) values (3106200, 'Belo Horizonte', 'MG') on conflict (code) do nothing;
insert into public.profiles (id, display_name_enc, municipality_code, consent_version)
select id, 'v1.AAAAAAAAAAAAAAAA.BBBBBBBBBBBBBBBBBBBBBB', case when name = 'b' then 3106200 else 3550308 end, 'v1' from people;
insert into public.consent_acceptances (user_id, version) select id, app.current_consent_version() from public.profiles on conflict do nothing;
update public.profiles set access_status = 'active', status = 'active' where id in (select id from people);
update public.profiles set status = 'suspended' where id = pg_temp.person('susp');
insert into public.role_assignments (profile_id, role, unit_id) values
  (pg_temp.person('nat'), 'manager', pg_temp.unit('br')),
  (pg_temp.person('sp_mgr'), 'manager', pg_temp.unit('br.sp')),
  (pg_temp.person('mon'), 'monitor', pg_temp.unit('br.sp')),
  (pg_temp.person('spk'), 'spokesperson', pg_temp.unit('br.sp'));
insert into public.houses (key, active) select 'g-' || id::text, true from people on conflict do nothing;
insert into public.house_members (profile_id, house_key, join_method, accepted_at)
select id, 'g-' || id::text, 'self', now() from people on conflict do nothing;

-- Índices cegos de mentira (64 hex): um por pessoa.
insert into public.profile_academy_years (profile_id, year_hmac, year_enc, state, decided_at)
select p.id, lpad(to_hex(p.n), 64, '0'), 'v1.AAAAAAAAAAAAAAAA.BBBBBBBBBBBBBBBBBBBBBB', v.state, case when v.state <> 'pending' then now() end
from (values ('plain', 'approved'), ('a', 'approved'), ('b', 'approved'), ('c', 'pending'), ('d', 'refused'), ('susp', 'approved')) as v(name, state)
join people as p on p.name = v.name;

create temp table sk (id uuid not null);
with ins as (insert into public.skills (name, category) values ('Turma teste', 'Grupo turma') returning id) insert into sk select id from ins;
grant select on sk to authenticated;
insert into public.profile_skills (profile_id, skill_id) select pg_temp.person(n), id from sk, unnest(array['a', 'c']) as n;

create function pg_temp.names(p_ids uuid[]) returns text language sql stable security definer as $$
  select coalesce(string_agg(p.name, ',' order by p.name), '') from people as p where p.id = any (p_ids)
$$;
create function pg_temp.candidates() returns text language sql as $$
  select pg_temp.names(array(select (c ->> 0)::uuid from jsonb_array_elements(public.academy_cohort_candidates('skills')) as c))
$$;
create function pg_temp.pick(variadic p_names text[]) returns uuid[] language sql stable as $$ select array_agg(pg_temp.person(n)) from unnest(p_names) as n $$;
create function pg_temp.by_skill(p_skills uuid[], p_cohort uuid[]) returns text language sql as $$
  select pg_temp.names(array(select r.profile_id from public.search_people_by_skills(p_skills, p_cohort => p_cohort) as r))
$$;
create function pg_temp.by_name(p_cohort uuid[]) returns text language sql as $$
  select pg_temp.names(array(select (c ->> 0)::uuid from jsonb_array_elements(public.search_people_name_candidates(p_cohort => p_cohort)) as c))
$$;

select ok(not has_function_privilege('anon', 'public.academy_cohort_candidates(text)', 'execute'), 'anon não lê candidatos');

set local role authenticated;
select pg_temp.login('nat');
select is(pg_temp.candidates(), 'a,b,plain', 'nacional: só anos aprovados de contas ativas; pendente e recusado fora');
select pg_temp.login('sp_mgr');
select is(pg_temp.candidates(), 'a,plain', 'gestor de SP: só o escopo');
select pg_temp.login('mon');
select is(pg_temp.candidates(), 'a,plain', 'coordenador de SP: o mesmo');
select pg_temp.login('spk');
select is(pg_temp.candidates(), '', 'porta-voz não lê a Academia de ninguém');
select pg_temp.login('plain');
select is(pg_temp.candidates(), 'plain', 'sem papel: só a própria');

-- A regra em conjunto é a mesma de `app.can_view_background`, para cada tipo de quem chama.
reset role;
create function pg_temp.differs(p_viewer text) returns text language plpgsql as $$
declare
  got text;
  expected text;
begin
  perform pg_temp.login(p_viewer);
  got := pg_temp.candidates();
  select pg_temp.names(array(
    select distinct y.profile_id from public.profile_academy_years as y join public.profiles as p on p.id = y.profile_id
    where y.state = 'approved' and p.status = 'active' and app.can_view_background(y.profile_id)
  )) into expected;
  return case when got = expected then '' else p_viewer || ': ' || got || ' <> ' || expected end;
end;
$$;
select is((select string_agg(pg_temp.differs(name), '' order by name) from people where name <> 'susp'), '', 'igual a can_view_background');

set local role authenticated;
select pg_temp.login('nat');
select throws_ok($$ select * from public.search_people_by_skills(array[]::uuid[]) $$, '22023', null, 'sem habilidade nem turma não busca');
select is(pg_temp.by_skill(array[]::uuid[], pg_temp.pick('a', 'b')), 'a,b', 'só a turma: vale sozinha');
select is(pg_temp.by_skill(array[]::uuid[], array[]::uuid[]), '', 'turma sem ninguém não é "sem filtro"');
select is(pg_temp.by_skill(array(select id from sk), pg_temp.pick('a', 'b')), 'a', 'com habilidade: as duas condições');
select is(pg_temp.by_skill(array(select id from sk), null), 'a,c', 'sem turma, a busca de sempre');
select is(pg_temp.by_name(pg_temp.pick('a', 'b')), 'a,b', 'por nome: a turma estreita os candidatos');
select pg_temp.login('sp_mgr');
select is(pg_temp.by_skill(array[]::uuid[], pg_temp.pick('a', 'b', 'susp')), 'a', 'id de fora do escopo ou suspenso não entra: só estreita');
select is(pg_temp.by_name(pg_temp.pick('a', 'b')), 'a', 'por nome também');
select pg_temp.login('plain');
select is(pg_temp.by_skill(array[]::uuid[], pg_temp.pick('a')), '', 'sem coordenação não acha ninguém pela turma');

reset role;
select is((select count(*)::int from public.audit_log where event = 'skills_searched' and actor_id = pg_temp.person('nat') and target_id is null), 4, 'cada busca audita, sem gravar a turma');

-- O limite conta ANTES da varredura: quem estourou não recebe candidato nenhum (e o servidor não calcula nada).
set local role authenticated;
select pg_temp.login('nat');
select throws_ok($$ select public.academy_cohort_candidates('outra') $$, '22023', null, 'só as buscas conhecidas');
reset role;
insert into public.audit_log (actor_id, event) select pg_temp.person('nat'), 'skills_searched' from generate_series(1, 60);
set local role authenticated;
select throws_ok($$ select public.academy_cohort_candidates('skills') $$, '54000', null, 'limite da busca por habilidade estourado: nem varre');
select lives_ok($$ select public.academy_cohort_candidates('name') $$, 'o limite por nome é outro');
reset role;
insert into public.audit_log (actor_id, event) select pg_temp.person('sp_mgr'), 'people_searched_by_name' from generate_series(1, 30);
insert into public.audit_log (actor_id, event) select pg_temp.person('sp_mgr'), 'people_searched_by_email' from generate_series(1, 30);
set local role authenticated;
select pg_temp.login('sp_mgr');
select throws_ok($$ select public.academy_cohort_candidates('name') $$, '54000', null, 'limite por nome e e-mail estourado: nem varre');
select pg_temp.login('d'); -- já leu uma vez, na comparação acima
select lives_ok($$ select public.academy_cohort_candidates('skills') from generate_series(1, 59) $$, 'a chamada direta cabe 60 vezes por hora');
select throws_ok($$ select public.academy_cohort_candidates('skills') $$, '54000', null, 'e a 61ª não');
reset role;
select is((select count(*)::int from public.audit_log where actor_id = pg_temp.person('d') and event = 'cohort_candidates_read' and target_id is null), 60, 'cada leitura conta uma vez; a recusada não grava');

select * from finish();
rollback;
