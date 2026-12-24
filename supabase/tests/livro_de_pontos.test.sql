-- Livro de pontos (#32, ADR 0006 §4 e revisão de 2026-12-22): a aprovação lança os pontos na mesma transação; só INSERT;
-- a correção é um lançamento negativo com motivo de lista. Pessoas fictícias, só nesta transação.
begin;
create extension if not exists pgtap with schema extensions;

select plan(63);

truncate public.badge_images, public.profile_badges, public.badges, public.news_reads, public.news, public.questionnaire_data_grants,
  public.role_assignments, public.unit_members, public.contact_requests, public.team_swap_requests, public.relocation_requests, public.series_events, public.series_trail_items, public.series_trail_links, public.series_trail_videos, public.house_members, public.mission_template_items, public.mission_template_dependencies, public.mission_template_tasks, public.mission_template_spheres, public.mission_templates, public.team_task_items, public.team_task_dependencies, public.team_tasks,
  public.team_missions, public.unit_coverage, public.profile_region_overrides, public.activity_link_checks, public.activity_response_links, public.activity_courses, public.activity_responses, public.activities, public.units;

create function pg_temp.add_unit(p_type text, p_parent text, p_slug text, p_state char(2) default null) returns void language sql as $$
  insert into public.units (type_id, parent_id, slug, name, state_code, path)
  select t.id, u.id, p_slug, p_slug, p_state, (coalesce(u.path::text || '.', '') || p_slug)::extensions.ltree
  from public.unit_types as t left join public.units as u on u.slug = p_parent where t.key = p_type
$$;
select pg_temp.add_unit('national', null, 'br');
select pg_temp.add_unit('state', 'br', 'sp', 'SP');
select pg_temp.add_unit('state', 'br', 'mg', 'MG');
select pg_temp.add_unit('region', 'sp', 'reg_a');
select pg_temp.add_unit('region', 'sp', 'reg_b');
select pg_temp.add_unit('region', 'mg', 'reg_m');
select pg_temp.add_unit('team', 'reg_a', 'team_a');

create temp table people (name text primary key, id uuid not null unique, house text, unit text);
insert into people values
  ('ana',   '00000000-0000-0000-0000-000000073201', 'atenas',  'reg_a'),
  ('bia',   '00000000-0000-0000-0000-000000073202', 'esparta', 'team_a'), -- outra casa, numa equipe de reg_a
  ('caio',  '00000000-0000-0000-0000-000000073203', 'atenas',  'reg_b'),  -- outra região
  ('davi',  '00000000-0000-0000-0000-000000073204', 'atenas',  'reg_m'),  -- outro estado
  ('eva',   '00000000-0000-0000-0000-000000073205', 'atenas',  null),     -- sem região
  ('lider', '00000000-0000-0000-0000-000000073206', 'atenas',  'reg_a'),  -- líder de Atenas em reg_a
  ('sp',    '00000000-0000-0000-0000-000000073207', 'esparta', 'sp'),     -- gestão de SP
  ('mg',    '00000000-0000-0000-0000-000000073208', 'esparta', 'mg'),     -- gestão de MG
  ('nat',   '00000000-0000-0000-0000-000000073209', 'esparta', null),     -- gestão da raiz
  ('wait',  '00000000-0000-0000-0000-00000007320a', null,      'reg_a');  -- na espera
grant select on people to authenticated;

insert into auth.users (id, email) select id, name || '732@exemplo.org' from people;
insert into public.profiles (id, display_name_enc, municipality_code, consent_version)
select id, 'v1.AAAAAAAAAAAAAAAA.' || rpad(name, 22, 'x'), 3550308, 'v1' from people;
update public.profiles set access_status = 'active', status = 'active' where id in (select id from people where name <> 'wait');
insert into public.consent_acceptances (user_id, version) select id, app.current_consent_version() from people;
insert into public.house_members (profile_id, house_key, join_method, joined_at, accepted_at)
select id, house, 'self', now() - interval '8 days', now() - interval '8 days' from people where house is not null;
-- O cadastro já vincula ao estado pelo município; aqui cada um fica onde o cenário pede.
delete from public.unit_members;
insert into public.unit_members (unit_id, profile_id)
select u.id, p.id from people as p join public.units as u on u.slug = p.unit;
insert into public.role_assignments (profile_id, role, unit_id)
select p.id, 'manager', u.id from (values ('sp', 'sp'), ('mg', 'mg'), ('nat', 'br')) as v (person, unit)
join people as p on p.name = v.person join public.units as u on u.slug = v.unit;
insert into public.role_assignments (profile_id, role, unit_id, house_key)
select p.id, 'house_coordinator', u.id, 'atenas' from people as p, public.units as u where p.name = 'lider' and u.slug = 'reg_a';

create temp table refs (key text primary key, val uuid);
grant select, insert on refs to authenticated;
insert into refs select slug, id from public.units;

create function pg_temp.person(p_name text) returns uuid language sql stable as $$ select id from people where name = p_name $$;
create function pg_temp.ref(p_key text) returns uuid language sql stable as $$ select val from refs where key = p_key $$;
create function pg_temp.act_as(p_name text) returns void language plpgsql as $$
begin
  perform set_config('request.jwt.claims', json_build_object('sub', pg_temp.person(p_name), 'role', 'authenticated')::text, true);
  perform set_config('role', 'authenticated', true);
end $$;
-- Publica e guarda o id com um apelido.
create function pg_temp.publish(p_key text, p_unit text, p_house text default null, p_person text default null) returns void language sql as $$
  insert into refs values (p_key, public.create_activity(pg_temp.ref(p_unit), p_house, pg_temp.person(p_person), 'Ler o capítulo', '', current_date + 7))
$$;
update public.profiles set profile_completed_at = now() where id in (select id from people);
-- Bia vira monitora da equipe dela; o gestor de reg_a é Caio, que mora em outra região.
insert into public.role_assignments (profile_id, role, unit_id)
select pg_temp.person(p), r, pg_temp.ref(u) from (values ('caio', 'manager', 'reg_a'), ('bia', 'monitor', 'team_a')) as v (p, r, u);

create function pg_temp.course(p_key text, p_audience text, p_points int default null) returns void language sql as $$
  insert into refs values (p_key, public.create_course(pg_temp.ref('reg_a'), 'atenas', 'Curso ' || p_key, '', current_date + 7,
    'video', p_audience, 'https://youtu.be/abc', null, null, null, p_points))
$$;
create function pg_temp.done(p_key text, p_name text) returns void language plpgsql as $$
begin
  perform pg_temp.act_as(p_name);
  perform public.start_activity(pg_temp.ref(p_key));
  perform public.deliver_activity(pg_temp.ref(p_key));
end $$;
create function pg_temp.ledger(p_name text) returns text language sql stable security definer as $$
  select coalesce(string_agg(concat_ws(':', l.points, l.reason, coalesce(l.house_key, '-'), l.elective::text), ',' order by l.id), '')
  from public.points_ledger as l where l.profile_id = pg_temp.person(p_name)
$$;
create function pg_temp.entry(p_name text, p_key text, p_adjustment boolean default false) returns bigint language sql stable security definer as $$
  select l.id from public.points_ledger as l
  where l.profile_id = pg_temp.person(p_name) and l.activity_id = pg_temp.ref(p_key) and (l.reason = 'adjustment') = p_adjustment
$$;
create function pg_temp.activity_points(p_key text) returns int language sql stable security definer as $$
  select points from public.activities where id = pg_temp.ref(p_key)
$$;

-- 1. O valor, na publicação -----------------------------------------------------------------------------------------
select is(app.activity_point_options(), array[0, 5, 10, 20, 30], 'os valores provisórios moram numa função só');
select is(array[app.default_activity_points(true), app.default_activity_points(false)], array[10, 0], 'padrão provisório: 10 no curso, 0 na atividade');

select pg_temp.act_as('lider');
select lives_ok($$ select pg_temp.course('casa', 'house') $$, 'curso sem valor informado');
select lives_ok($$ select pg_temp.course('aberto', 'unit', 20) $$, 'curso aberto com 20 pontos');
select lives_ok($$ select pg_temp.publish('comum', 'reg_a', 'atenas') $$, 'atividade sem valor informado');
select throws_ok($$ select pg_temp.course('x', 'unit', 7) $$, '22023', null, 'valor fora da lista → recusado');
select throws_ok($$ select public.create_activity(pg_temp.ref('reg_a'), 'atenas', null, 'Ler o capítulo', '', current_date + 7, null, -5) $$,
  '22023', null, 'valor negativo → recusado');
select lives_ok($$ insert into refs values ('vale5', public.create_activity(pg_temp.ref('reg_a'), 'atenas', null, 'Vale cinco', '', current_date + 7, null, 5)) $$,
  'atividade com 5 pontos');
select is(array[pg_temp.activity_points('casa'), pg_temp.activity_points('aberto'), pg_temp.activity_points('comum'), pg_temp.activity_points('vale5')],
  array[10, 20, 0, 5], 'valores gravados');
select lives_ok($$ select public.set_activity_points(pg_temp.ref('casa'), 30) $$, 'antes da primeira resposta o valor muda');
select throws_ok($$ select public.set_activity_points(pg_temp.ref('casa'), 11) $$, '22023', null, 'mudar para valor fora da lista → recusado');
select throws_ok($$ select public.set_activity_points(pg_temp.ref('casa'), null) $$, '22023', null, 'mudar para nulo → recusado');
reset role;
select pg_temp.act_as('ana');
select throws_ok($$ select public.set_activity_points(pg_temp.ref('casa'), 5) $$, '42501', null, 'quem recebe não muda o valor');
reset role;

-- 2. O lançamento, na aprovação --------------------------------------------------------------------------------------
select pg_temp.done('casa', 'ana');
select is(pg_temp.ledger('ana'), '', 'entregar ainda não dá pontos');
reset role;
select pg_temp.act_as('lider');
select throws_ok($$ select public.set_activity_points(pg_temp.ref('casa'), 5) $$, '22023', null, 'com resposta, o valor fica fixo');
select lives_ok($$ select public.approve_activity_response(pg_temp.ref('casa'), pg_temp.person('ana')) $$, 'aprova o curso da casa');
select is(pg_temp.ledger('ana'), '30:course:atenas:false', 'curso obrigatório: pontos na própria casa');
select throws_ok($$ select public.approve_activity_response(pg_temp.ref('casa'), pg_temp.person('ana')) $$, '22023', null, 'não aprova duas vezes');
select is(pg_temp.ledger('ana'), '30:course:atenas:false', 'nem lança duas vezes');
reset role;

select pg_temp.done('aberto', 'bia');
reset role;
select pg_temp.act_as('lider');
select public.approve_activity_response(pg_temp.ref('aberto'), pg_temp.person('bia'));
select is(pg_temp.ledger('bia'), '20:course:atenas:true', 'optativo: pontos na casa do curso, com a marca');
reset role;
update public.house_members set left_at = now() where profile_id = pg_temp.person('bia') and left_at is null;
insert into public.house_members (profile_id, house_key, join_method, joined_at, accepted_at)
values (pg_temp.person('bia'), 'atenas', 'self', now(), now());
select is(pg_temp.ledger('bia'), '20:course:atenas:true', 'trocar de casa depois não muda a marca');

select pg_temp.done('comum', 'ana');
select pg_temp.done('vale5', 'ana');
reset role;
select pg_temp.act_as('lider');
select public.approve_activity_response(pg_temp.ref('comum'), pg_temp.person('ana'));
select is(pg_temp.ledger('ana'), '30:course:atenas:false', 'atividade de 0 ponto não gera lançamento');
select public.approve_activity_response(pg_temp.ref('vale5'), pg_temp.person('ana'));
select is(pg_temp.ledger('ana'), '30:course:atenas:false,5:activity:atenas:false', 'atividade com pontos lança como atividade');
select pg_temp.done('vale5', 'lider');
select throws_ok($$ select public.approve_activity_response(pg_temp.ref('vale5'), pg_temp.person('lider')) $$, '42501', null, 'ninguém aprova a própria');
select is(pg_temp.ledger('lider'), '', 'e nada foi lançado');
reset role;
-- Quem publicou escolheu o valor: não ganha os pontos, mesmo aprovado por outra pessoa (como na medalha, ADR 0021 §9).
select pg_temp.act_as('nat');
select lives_ok($$ select public.approve_activity_response(pg_temp.ref('vale5'), pg_temp.person('lider')) $$, 'outra pessoa aprova quem publicou');
select is(pg_temp.ledger('lider'), '', 'quem publicou não ganha os próprios pontos');
reset role;

-- 3. Só INSERT ------------------------------------------------------------------------------------------------------
select throws_ok($$ update public.points_ledger set points = 999 $$, '42501', null, 'UPDATE bloqueado até para o dono do banco');
select throws_ok($$ update public.points_ledger set profile_id = null $$, '42501', null, 'nem para soltar o dono de uma conta que existe');
select throws_ok($$ delete from public.points_ledger $$, '42501', null, 'DELETE bloqueado');
select throws_ok($$ truncate public.points_ledger $$, '42501', null, 'TRUNCATE bloqueado');
select throws_ok($$ insert into public.points_ledger (profile_id, unit_id, activity_id, points, reason)
  values (pg_temp.person('ana'), pg_temp.ref('reg_a'), pg_temp.ref('casa'), 30, 'course') $$, '23505', null, 'uma resposta lança uma vez só (índice único)');
select pg_temp.act_as('nat');
select throws_ok($$ select count(*) from public.points_ledger $$, '42501', null, 'ninguém lê o livro direto pela API');
select throws_ok($$ insert into public.points_ledger (profile_id, unit_id, points, reason) values (pg_temp.person('ana'), pg_temp.ref('br'), 5, 'activity') $$,
  '42501', null, 'nem grava');
reset role;

-- 4. Quem vê ----------------------------------------------------------------------------------------------------------
select pg_temp.act_as('ana');
select is((select string_agg(points || ':' || title || ':' || can_adjust, ',' order by id) from public.person_points(pg_temp.person('ana'))),
  '30:Curso casa:false,5:Vale cinco:false', 'a pessoa vê o próprio extrato');
select is((select string_agg(house_key || ':' || points || ':' || elective_points, ',') from public.person_points_by_house(pg_temp.person('ana'))),
  'atenas:35:0', 'e a soma por casa');
select is((select string_agg(points::text, ',') from public.person_points(pg_temp.person('ana'), null, 1)), '5', 'em páginas, do mais novo ao mais antigo');
select is((select string_agg(points::text, ',') from public.person_points(pg_temp.person('ana'), pg_temp.entry('ana', 'vale5'))), '30',
  'a página seguinte começa depois do último visto');
select is((select count(*)::int from public.person_points(pg_temp.person('bia'))), 0, 'colega não vê os pontos do outro');
select is((select count(*)::int from public.person_points_by_house(pg_temp.person('bia'))), 0, 'nem a soma');
reset role;
select pg_temp.act_as('bia');
select is((select string_agg(house_key || ':' || points || ':' || elective_points, ',') from public.person_points_by_house(pg_temp.person('bia'))),
  'atenas:20:20', 'a soma separa os optativos');
select is((select count(*)::int from public.person_points(pg_temp.person('ana'))), 0, 'monitora de equipe não vê quem está fora dela');
reset role;
-- O líder de casa é monitor da região no banco (#582), mas aqui só vê o que foi creditado à casa dele.
insert into public.points_ledger (profile_id, unit_id, house_key, activity_id, points, reason)
values (pg_temp.person('bia'), pg_temp.ref('reg_a'), 'esparta', gen_random_uuid(), 10, 'activity');
select pg_temp.act_as('lider');
select is((select string_agg(points || ':' || house_key, ',') from public.person_points(pg_temp.person('bia'))), '20:atenas',
  'o líder vê o lançamento da casa dele, de pessoa de qualquer casa, e não o de outra casa');
select is((select string_agg(house_key || ':' || points, ',') from public.person_points_by_house(pg_temp.person('bia'))), 'atenas:20',
  'e a soma dele só tem a própria casa');
select is((select bool_or(can_adjust) from public.person_points(pg_temp.person('bia'))), false, 'sem poder corrigir');
reset role;
select pg_temp.act_as('caio');
select is((select count(*)::int from public.person_points(pg_temp.person('bia'))), 2, 'o gestor da região vê o extrato inteiro');
reset role;
select pg_temp.act_as('sp');
select is((select count(*)::int from public.person_points(pg_temp.person('ana'))), 2, 'a gestão do estado vê');
select is((select string_agg(house_key || ':' || points, ',') from public.person_points_by_house(pg_temp.person('bia'))), 'atenas:20,esparta:10',
  'com a soma de todas as casas');
reset role;
select pg_temp.act_as('mg');
select is((select count(*)::int from public.person_points(pg_temp.person('ana'))), 0, 'a de outro estado não');
reset role;
select pg_temp.act_as('wait');
select is((select count(*)::int from public.person_points(pg_temp.person('ana'))), 0, 'quem está na espera não lê nada');
reset role;

-- 5. Correção -----------------------------------------------------------------------------------------------------------
select pg_temp.act_as('lider');
select throws_ok($$ select public.adjust_points(pg_temp.entry('ana', 'casa'), 5, 'error') $$, '42501', null, 'o líder de casa não corrige');
reset role;
select pg_temp.act_as('mg');
select throws_ok($$ select public.adjust_points(pg_temp.entry('ana', 'casa'), 5, 'error') $$, '42501', null, 'gestão de outro estado não corrige');
reset role;
select pg_temp.act_as('caio');
select throws_ok($$ select public.adjust_points(pg_temp.entry('ana', 'casa'), 5, 'porque sim') $$, '22023', null, 'motivo fora da lista → recusado');
select throws_ok($$ select public.adjust_points(pg_temp.entry('ana', 'casa'), 31, 'error') $$, '22023', null, 'não tira mais do que foi lançado');
select throws_ok($$ select public.adjust_points(pg_temp.entry('ana', 'casa'), 0, 'error') $$, '22023', null, 'nem zero ou menos');
select lives_ok($$ select public.adjust_points(pg_temp.entry('ana', 'casa'), 20, 'error') $$, 'o gestor da região corrige');
select throws_ok($$ select public.adjust_points(pg_temp.entry('ana', 'casa'), 11, 'fraud') $$, '22023', null, 'a segunda correção conta a primeira');
select throws_ok($$ select public.adjust_points(pg_temp.entry('ana', 'casa', true), 1, 'error') $$, '22023', null, 'não se corrige uma correção');
reset role;
select is(pg_temp.ledger('ana'), '30:course:atenas:false,5:activity:atenas:false,-20:adjustment:atenas:false', 'a correção é um lançamento negativo na mesma casa');
select is((select concat_ws(':', (a.actor_id = pg_temp.person('caio'))::text, a.reason) from public.audit_log as a
  where a.event = 'points_adjusted' and a.target_id = pg_temp.person('ana')), 'true:error', 'a auditoria grava quem corrigiu e o motivo');
insert into public.role_assignments (profile_id, role, unit_id) values (pg_temp.person('ana'), 'manager', pg_temp.ref('reg_a'));
select pg_temp.act_as('ana');
select throws_ok($$ select public.adjust_points(pg_temp.entry('ana', 'casa'), 5, 'error') $$, '42501', null, 'ninguém corrige os próprios pontos');

-- 6. LGPD ------------------------------------------------------------------------------------------------------------------
select is((select string_agg(p->>'points', ',') from jsonb_array_elements((public.export_own_data())->'points') as p), '30,5,-20',
  'os pontos vêm em Baixar meus dados');
reset role;
delete from auth.users where id = pg_temp.person('ana');
select is((select concat_ws(':', count(*), count(l.profile_id), sum(l.points)) from public.points_ledger as l
  where l.activity_id in (pg_temp.ref('casa'), pg_temp.ref('vale5'))), '3:0:15', 'conta excluída: os lançamentos ficam, sem dono');

select * from finish();
rollback;
