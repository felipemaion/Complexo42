-- Mapa dos membros (#24): faixas por área, nunca número exato; escopo de quem vê; contagem diária; tabela sem leitura
-- direta. Pessoas fictícias.
begin;
create extension if not exists pgtap with schema extensions;

select plan(35);

truncate public.badge_images, public.profile_badges, public.badges, public.questionnaire_data_grants, public.role_assignments, public.unit_members, public.contact_requests, public.team_swap_requests, public.house_members, public.news_reads, public.news,
  public.mission_template_items, public.mission_template_dependencies, public.mission_template_tasks, public.mission_template_spheres, public.mission_templates, public.team_task_items, public.team_task_dependencies, public.team_tasks, public.team_missions, public.unit_coverage, public.profile_region_overrides, public.relocation_requests, public.activity_link_checks, public.activity_response_links, public.activity_courses, public.activity_responses, public.activities, public.units, public.member_map_counts, public.series_events, public.series_trail_items, public.series_trail_links, public.series_trail_videos;

create function pg_temp.add_unit(p_type text, p_parent text, p_slug text, p_state char(2) default null)
returns void language sql as $$
  insert into public.units (type_id, parent_id, slug, name, state_code, path)
  select t.id, (select u.id from public.units as u where u.slug = p_parent), p_slug, p_slug, p_state, p_slug::extensions.ltree
  from public.unit_types as t where t.key = p_type
$$;
select pg_temp.add_unit('national', null, 'br');
select pg_temp.add_unit('state', 'br', 'sp', 'SP');
select pg_temp.add_unit('region', 'sp', 'abc');
select pg_temp.add_unit('team', 'abc', 'eq1');
select pg_temp.add_unit('team', 'abc', 'eq2');
select pg_temp.add_unit('state', 'br', 'mg', 'MG');
select pg_temp.add_unit('team', 'mg', 'eqm');

create temp table unit_ids (slug text primary key, id uuid not null);
insert into unit_ids select slug, id from public.units;
create function pg_temp.unit(p_slug text) returns uuid language sql stable as $$ select id from unit_ids where slug = p_slug $$;

-- Quem olha (todos ativos, com casa e termo) e quem é contado.
create temp table people (name text primary key, id uuid not null unique, unit text not null, mun integer not null, dist integer);
insert into people values
  ('nat',   '00000000-0000-0000-0000-000000002401', 'eq1', 3550308, null),
  ('spm',   '00000000-0000-0000-0000-000000002402', 'eq1', 3550308, null),
  ('mgm',   '00000000-0000-0000-0000-000000002403', 'eqm', 3106200, null),
  ('mon2',  '00000000-0000-0000-0000-000000002404', 'eq2', 3518800, null),
  ('plain', '00000000-0000-0000-0000-000000002405', 'eq1', 3550308, null),
  ('rev',   '00000000-0000-0000-0000-000000002406', 'eq1', 3550308, null);
-- Contados: 7 no distrito 355030801 e 5 no 355030802 (equipe 1, capital); 6 em Guarulhos (equipe 2); 6 em BH (MG).
insert into people
select 'a' || g, ('00000000-0000-0000-0000-0000000025' || lpad(g::text, 2, '0'))::uuid, 'eq1', 3550308, 355030801 from generate_series(1, 7) as g
union all
select 'b' || g, ('00000000-0000-0000-0000-0000000026' || lpad(g::text, 2, '0'))::uuid, 'eq1', 3550308, 355030802 from generate_series(1, 5) as g
union all
select 'g' || g, ('00000000-0000-0000-0000-0000000027' || lpad(g::text, 2, '0'))::uuid, 'eq2', 3518800, null from generate_series(1, 6) as g
union all
select 'm' || g, ('00000000-0000-0000-0000-0000000028' || lpad(g::text, 2, '0'))::uuid, 'eqm', 3106200, null from generate_series(1, 6) as g;

insert into auth.users (id, email) select id, name || '.24@exemplo.invalid' from people;
create function pg_temp.person(p_name text) returns uuid language sql stable as $$ select id from people where name = p_name $$;
create function pg_temp.login(p_name text) returns void language sql security definer as $$
  select set_config('request.jwt.claims', json_build_object('sub', pg_temp.person(p_name), 'role', 'authenticated')::text, true);
$$;
grant select on people, unit_ids to authenticated;

insert into public.municipalities (code, name, state_code) values (3106200, 'Belo Horizonte', 'MG') on conflict (code) do nothing;
insert into public.profiles (id, display_name_enc, municipality_code, district_code, consent_version)
select id, 'v1.AAAAAAAAAAAAAAAA.BBBBBBBBBBBBBBBBBBBBBB', mun, dist, 'v1' from people;
insert into public.consent_acceptances (user_id, version) select id, app.current_consent_version() from people on conflict do nothing;
update public.profiles set access_status = 'active', status = 'active', profile_completed_at = now() where id in (select id from people);
insert into public.houses (key, active) select 'm-' || id::text, true from people on conflict do nothing;
insert into public.house_members (profile_id, house_key, join_method, joined_at, accepted_at)
select id, 'm-' || id::text, 'self', now() - interval '2 days', now() - interval '1 day' from people on conflict do nothing;
delete from public.unit_members where profile_id in (select id from people);
insert into public.unit_members (unit_id, profile_id) select pg_temp.unit(unit), id from people;
insert into public.role_assignments (profile_id, role, unit_id) values
  (pg_temp.person('nat'), 'manager', pg_temp.unit('br')),
  (pg_temp.person('spm'), 'manager', pg_temp.unit('sp')),
  (pg_temp.person('mgm'), 'manager', pg_temp.unit('mg')),
  (pg_temp.person('mon2'), 'monitor', pg_temp.unit('eq2'));
insert into public.role_assignments (profile_id, role, unit_id, revoked_at)
values (pg_temp.person('rev'), 'manager', pg_temp.unit('br'), now());

-- Faixa de uma área no mapa de quem está logado.
create function pg_temp.band(p_map text, p_code integer) returns text language sql as $$
  select m.band from public.member_map(p_map) as m where m.area_code = p_code
$$;

-- ---------------------------------------------------------------------------------------
-- A tabela não se lê direto; a função é a única porta
-- ---------------------------------------------------------------------------------------
select ok((select relrowsecurity from pg_class where oid = 'public.member_map_counts'::regclass), 'member_map_counts tem RLS');
select ok(not has_table_privilege('authenticated', 'public.member_map_counts', 'select')
  and not has_table_privilege('anon', 'public.member_map_counts', 'select'), 'nem authenticated nem anon leem a tabela');
select ok(not has_function_privilege('anon', 'public.member_map(text, uuid)', 'execute'), 'anon não chama o mapa');
select ok(not has_function_privilege('authenticated', 'app.member_map_refresh()', 'execute'), 'ninguém dispara a contagem direto');
select is(
  (select array_agg(a order by a) from unnest((select proargnames from pg_proc where oid = 'public.member_map(text, uuid)'::regprocedure)) as a),
  array['area_code', 'band', 'p_map', 'p_unit'], 'a função devolve só o código da área e a faixa (nenhum número)');
-- A função grava a contagem do dia, então é `volatile` (como `stable`, a gravação quebraria).
select is((select provolatile from pg_proc where oid = 'public.member_map(text, uuid)'::regprocedure), 'v'::"char",
  'member_map é volatile: grava a contagem do dia');
-- A contagem é uma pessoa uma vez: o vínculo de casa mora em `house_members` (fora da conta) e `unit_members` tem no
-- máximo um vínculo aberto por pessoa. Um segundo vínculo aberto é recusado pelo banco.
select throws_ok($$ insert into public.unit_members (unit_id, profile_id) select pg_temp.unit('eq2'), pg_temp.person('a1') $$, '23505', null,
  'um segundo vínculo aberto de unidade é recusado (a contagem não dobra)');
select is(array[app.member_map_band(0), app.member_map_band(4), app.member_map_band(5), app.member_map_band(9), app.member_map_band(10),
  app.member_map_band(19), app.member_map_band(20), app.member_map_band(49), app.member_map_band(50), app.member_map_band(99),
  app.member_map_band(100), app.member_map_band(199), app.member_map_band(200)],
  array['< 5', '< 5', '5–9', '5–9', '10–19', '10–19', '20–49', '20–49', '50–99', '50–99', '100–199', '100–199', '200+'],
  'as faixas e as bordas; zero também é "< 5"');

set local role authenticated;

-- ---------------------------------------------------------------------------------------
-- Quem pode e quem não pode
-- ---------------------------------------------------------------------------------------
select pg_temp.login('plain');
select throws_ok($$ select * from public.member_map('rmsp') $$, '42501', null, 'membro sem papel NÃO vê o mapa');
select pg_temp.login('rev');
select throws_ok($$ select * from public.member_map('rmsp') $$, '42501', null, 'gestor com o papel retirado NÃO vê');
select pg_temp.login('nat');
select throws_ok($$ select * from public.member_map('br') $$, '22023', null, 'mapa que não existe é recusado');
-- Só por POST: o PostgREST aceita GET em qualquer função, e um GET fica em cache e em log de URL.
select set_config('request.method', 'GET', true);
select throws_ok($$ select * from public.member_map('rmsp') $$, '42501', null, 'chamada por GET é recusada, mesmo para a nacional');
select set_config('request.method', 'HEAD', true);
select throws_ok($$ select * from public.member_map('rmsp') $$, '42501', null, 'e por HEAD também');
select set_config('request.method', 'POST', true);
select throws_ok($$ select * from public.member_map_counts $$, '42501', null, 'o select direto na tabela é recusado, mesmo para a nacional');

-- ---------------------------------------------------------------------------------------
-- Faixas por escopo
-- ---------------------------------------------------------------------------------------
select pg_temp.login('nat');
select is((select count(*)::int from public.member_map('rmsp')), (select count(*)::int from public.municipalities where metro_region = 'rmsp'),
  'a nacional recebe todos os municípios da RMSP');
select is((select count(*)::int from public.member_map('sp')), (select count(*)::int from public.districts where municipality_code = 3550308),
  'e todos os distritos da capital');
select is(pg_temp.band('rmsp', 3550308), '10–19', 'capital: 12 contados + 4 de quem olha = "10–19"');
select is(pg_temp.band('rmsp', 3518800), '5–9', 'Guarulhos: 6 + o monitor = "5–9"');
select is(pg_temp.band('sp', 355030801), '5–9', 'distrito com 7: "5–9"');
reset role;
select is((select sum(people)::int from public.member_map_counts where area_kind = 'district' and area_code = 355030801), 7,
  'cada pessoa conta uma vez, mesmo com vínculo de casa aceito (house_members fica fora da conta)');
set local role authenticated;
select pg_temp.login('nat');
select is(pg_temp.band('sp', 355030802), '5–9', 'distrito com 5: "5–9"');
select ok(not exists (select 1 from public.member_map('sp') where band not in ('< 5', '5–9', '10–19', '20–49', '50–99', '100–199', '200+')),
  'só faixas, nenhum número');
select is((select count(*)::int from public.member_map('rmsp') where area_code = 3106200), 0, 'BH não está no mapa da RMSP');

select pg_temp.login('spm');
select is(pg_temp.band('rmsp', 3550308), '10–19', 'gestor de SP vê a capital como a nacional');
select is(pg_temp.band('sp', 355030801), '5–9', 'e os distritos');

select pg_temp.login('mgm');
select is((select count(*)::int from public.member_map('rmsp') where band <> '< 5'), 0, 'gestor de MG: a RMSP inteira é "< 5" (nada do escopo dele)');
select is((select count(*)::int from public.member_map('rmsp')), (select count(*)::int from public.municipalities where metro_region = 'rmsp'),
  'mas a lista de áreas é a mesma (o escopo não muda quais áreas aparecem)');

select pg_temp.login('mon2');
select is(pg_temp.band('rmsp', 3518800), '5–9', 'monitor da equipe 2 vê Guarulhos');
select is(pg_temp.band('rmsp', 3550308), '< 5', 'mas não a capital, que é da equipe 1');

-- ---------------------------------------------------------------------------------------
-- Contagem diária: o que muda hoje só aparece amanhã
-- ---------------------------------------------------------------------------------------
reset role;
insert into auth.users (id, email)
select ('00000000-0000-0000-0000-0000000029' || lpad(g::text, 2, '0'))::uuid, 'n' || g || '.24@exemplo.invalid' from generate_series(1, 10) as g;
insert into public.profiles (id, display_name_enc, municipality_code, district_code, consent_version)
select ('00000000-0000-0000-0000-0000000029' || lpad(g::text, 2, '0'))::uuid, 'v1.AAAAAAAAAAAAAAAA.BBBBBBBBBBBBBBBBBBBBBB', 3550308, 355030801, 'v1'
from generate_series(1, 10) as g;
update public.profiles set access_status = 'active', status = 'active'
where id in (select ('00000000-0000-0000-0000-0000000029' || lpad(g::text, 2, '0'))::uuid from generate_series(1, 10) as g);
delete from public.unit_members where profile_id in (select ('00000000-0000-0000-0000-0000000029' || lpad(g::text, 2, '0'))::uuid from generate_series(1, 10) as g);
insert into public.unit_members (unit_id, profile_id)
select pg_temp.unit('eq1'), ('00000000-0000-0000-0000-0000000029' || lpad(g::text, 2, '0'))::uuid from generate_series(1, 10) as g;
-- E 3 dos 5 do outro distrito são bloqueados.
update public.profiles set access_status = 'blocked' where id in (select id from people where name in ('b1', 'b2', 'b3'));

set local role authenticated;
select pg_temp.login('nat');
select is(pg_temp.band('sp', 355030801), '5–9', 'quem entrou hoje não muda a faixa hoje (a contagem é do dia)');
select is(pg_temp.band('sp', 355030802), '5–9', 'nem quem foi bloqueado hoje');

-- "Amanhã": a contagem guardada passa a ser de ontem.
reset role;
update public.member_map_counts set counted_on = counted_on - 1;
set local role authenticated;
select pg_temp.login('nat');
select is(pg_temp.band('sp', 355030801), '10–19', 'no dia seguinte, a contagem nova inclui quem entrou');
select is(pg_temp.band('sp', 355030802), '< 5', 'e tira quem foi bloqueado');
reset role;
select is((select count(*)::int from public.member_map_counts where counted_on <> (now() at time zone 'America/Sao_Paulo')::date), 0,
  'a contagem de ontem é apagada: não fica histórico para comparar dias');
select is((select count(*)::int from public.member_map_counts where people < 1), 0, 'a tabela não guarda área vazia');

select * from finish();
rollback;
