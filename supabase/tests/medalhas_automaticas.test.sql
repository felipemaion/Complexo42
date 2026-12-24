-- Medalhas automáticas (#36, #71; ADR 0006, revisão de 2026-12-22): limite de pontos e curso optativo cumprido. Uma vez por
-- pessoa, sem refazer a revogada, e só a quem pode receber. Pessoas fictícias, só nesta transação.
begin;
create extension if not exists pgtap with schema extensions;

select plan(28);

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
  ('ana',   '00000000-0000-0000-0000-000000073601', 'atenas',  'reg_a'),
  ('bia',   '00000000-0000-0000-0000-000000073602', 'esparta', 'team_a'), -- outra casa, numa equipe de reg_a
  ('caio',  '00000000-0000-0000-0000-000000073603', 'atenas',  'reg_b'),  -- outra região
  ('davi',  '00000000-0000-0000-0000-000000073604', 'atenas',  'reg_m'),  -- outro estado
  ('eva',   '00000000-0000-0000-0000-000000073605', 'atenas',  null),     -- sem região
  ('lider', '00000000-0000-0000-0000-000000073606', 'atenas',  'reg_a'),  -- líder de Atenas em reg_a
  ('sp',    '00000000-0000-0000-0000-000000073607', 'esparta', 'sp'),     -- gestão de SP
  ('mg',    '00000000-0000-0000-0000-000000073608', 'esparta', 'mg'),     -- gestão de MG
  ('nat',   '00000000-0000-0000-0000-000000073609', 'esparta', null),     -- gestão da raiz
  ('wait',  '00000000-0000-0000-0000-00000007360a', null,      'reg_a');  -- na espera
grant select on people to authenticated;

insert into auth.users (id, email) select id, name || '736@exemplo.org' from people;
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

insert into public.badges (scope_unit_id, name) values (pg_temp.ref('reg_a'), 'Da região'), (pg_temp.ref('mg'), 'Mineira');
insert into refs select 'da_regiao', id from public.badges where name = 'Da região';
insert into refs select 'mineira', id from public.badges where name = 'Mineira';

create function pg_temp.badge(p_key text, p_unit text, p_name text, p_threshold int) returns void language sql as $$
  insert into refs values (p_key, public.create_badge(gen_random_uuid(), pg_temp.ref(p_unit), p_name, '', 'v1.AAAAAAAAAAAAAAAA.' || rpad('img', 22, 'x'), p_threshold))
$$;
create function pg_temp.course(p_key text, p_audience text, p_points int, p_badge text default null) returns void language sql as $$
  insert into refs values (p_key, public.create_course(pg_temp.ref('reg_a'), 'atenas', 'Curso ' || p_key, '', current_date + 7,
    'video', p_audience, 'https://youtu.be/abc', null, null, null, p_points, pg_temp.ref(p_badge)))
$$;
-- A pessoa cumpre e o gestor nacional aprova.
create function pg_temp.done(p_key text, p_name text) returns void language plpgsql as $$
begin
  perform pg_temp.act_as(p_name);
  perform public.start_activity(pg_temp.ref(p_key));
  perform public.deliver_activity(pg_temp.ref(p_key));
  perform pg_temp.act_as('nat');
  perform public.approve_activity_response(pg_temp.ref(p_key), pg_temp.person(p_name));
end $$;
create function pg_temp.medals(p_name text) returns text language sql stable security definer as $$
  select coalesce(string_agg(b.name, ',' order by b.name), '')
  from public.profile_badges as a join public.badges as b on b.id = a.badge_id
  where a.profile_id = pg_temp.person(p_name) and a.revoked_at is null
$$;

-- 1. Criar com limite --------------------------------------------------------------------------------------------------
select pg_temp.act_as('sp');
select lives_ok($$ select pg_temp.badge('vinte', 'sp', 'Vinte pontos', 20) $$, 'a gestão do estado cria a medalha de 20 pontos');
select lives_ok($$ select pg_temp.badge('manual', 'sp', 'Manual', null) $$, 'sem limite, a medalha é manual');
select throws_ok($$ select pg_temp.badge('x', 'sp', 'Zero', 0) $$, '22023', null, 'limite zero → recusado');
select throws_ok($$ select pg_temp.badge('x', 'sp', 'Demais', 100001) $$, '22023', null, 'limite acima do teto → recusado');
select throws_ok($$ select pg_temp.badge('x', 'mg', 'De fora', 5) $$, '42501', null, 'fora do escopo → negado');
select throws_ok($$ select public.grant_badge(pg_temp.ref('vinte'), pg_temp.person('ana'), 'na mão') $$, '22023', null, 'a automática não se concede na mão');
reset role;
select is((select string_agg(concat_ws(':', b.name, b.rule_type, b.rule_params ->> 'points'), ',' order by b.name) from public.badges as b
  where b.id in (pg_temp.ref('vinte'), pg_temp.ref('manual'))), 'Manual:manual,Vinte pontos:points_threshold:20', 'a regra fica em rule_params');
select throws_ok($$ insert into public.badges (scope_unit_id, name, rule_type) values (pg_temp.ref('sp'), 'Sem limite', 'points_threshold') $$,
  '23514', null, 'limite de pontos sem o parâmetro → recusado');
select throws_ok($$ insert into public.badges (scope_unit_id, name, rule_params) values (pg_temp.ref('sp'), 'Com sobra', '{"points": 5}') $$,
  '23514', null, 'medalha manual com parâmetro → recusada');
select pg_temp.act_as('mg');
select pg_temp.badge('cinco_mg', 'mg', 'Cinco em MG', 5);
reset role;

-- 2. O limite, na aprovação ----------------------------------------------------------------------------------------------
select pg_temp.act_as('lider');
select pg_temp.course('c1', 'house', 10), pg_temp.course('c2', 'house', 10), pg_temp.course('c3', 'house', 10), pg_temp.course('c4', 'house', 10);
select pg_temp.done('c1', 'ana');
reset role;
select is(pg_temp.medals('ana'), '', '10 pontos: ainda não');
select pg_temp.done('c2', 'ana');
reset role;
select is(pg_temp.medals('ana'), 'Vinte pontos', '20 pontos: ganha a do estado dela, e não a de MG');
select is((select concat_ws(':', a.seq, (a.awarded_by is null)::text, a.reason) from public.profile_badges as a where a.profile_id = pg_temp.person('ana')),
  '1:true:Chegou ao limite de pontos desta medalha.', 'concedida pelo sistema');
select is((select count(*)::int from public.audit_log as a where a.event = 'badge_granted' and a.actor_id is null and a.target_id = pg_temp.person('ana')), 1,
  'e registrada na auditoria');
select pg_temp.done('c3', 'ana');
reset role;
select is((select count(*)::int from public.profile_badges as a where a.profile_id = pg_temp.person('ana')), 1, 'não concede duas vezes');
create temp table awards as select a.id from public.profile_badges as a where a.profile_id = pg_temp.person('ana');
grant select on awards to authenticated;
select pg_temp.act_as('sp');
select lives_ok($$ select public.revoke_badge((select id from awards), 'Concedida por engano') $$, 'a gestão revoga');
reset role;
select pg_temp.done('c4', 'ana');
reset role;
select is(pg_temp.medals('ana'), '', 'a revogada não volta sozinha');

-- Quem recebe os lançamentos direto na linha: a regra testada é a do gatilho.
insert into public.points_ledger (profile_id, unit_id, points, reason)
select pg_temp.person(n), pg_temp.ref('reg_b'), 20, 'activity' from unnest(array['caio', 'wait', 'sp']) as n;
select is(pg_temp.medals('caio'), 'Vinte pontos', 'conta o total, de qualquer origem');
select is(pg_temp.medals('wait'), '', 'quem está na espera não recebe');
select is(pg_temp.medals('sp'), '', 'quem criou a medalha não a recebe');
insert into public.points_ledger (profile_id, unit_id, points, reason, adjusts_id, adjustment_reason)
select l.profile_id, l.unit_id, -15, 'adjustment', l.id, 'error' from public.points_ledger as l where l.profile_id = pg_temp.person('caio');
select is(pg_temp.medals('caio'), 'Vinte pontos', 'a correção não tira a medalha');

-- 3. Curso optativo ------------------------------------------------------------------------------------------------------
select pg_temp.act_as('lider');
select throws_ok($$ select pg_temp.course('x', 'unit', 0, 'mineira') $$, '42501', null, 'curso com medalha que o líder não pode conceder → negado');
select lives_ok($$ select pg_temp.course('com_medalha', 'unit', 0, 'da_regiao') $$, 'o líder escolhe uma medalha da região no curso');
select pg_temp.course('a1', 'unit', 0), pg_temp.course('a2', 'unit', 0);
select pg_temp.done('com_medalha', 'bia');
reset role;
select is(pg_temp.medals('bia'), 'Da região', 'com medalha escolhida, sai só ela');
select pg_temp.done('a1', 'bia');
reset role;
select is(pg_temp.medals('bia'), 'Curso em outra casa,Da região', 'sem medalha escolhida, sai a automática, mesmo valendo 0 ponto');
select is((select concat_ws(':', u.slug, (b.created_by is null)::text, b.last_seq) from public.badges as b join public.units as u on u.id = b.scope_unit_id
  where b.rule_type = 'elective_course'), 'br:true:1', 'uma medalha nacional, do sistema');
select pg_temp.done('a2', 'bia');
reset role;
select is(pg_temp.medals('bia'), 'Curso em outra casa,Da região', 'uma vez por pessoa');
select pg_temp.done('a1', 'ana');
reset role;
select is(pg_temp.medals('ana'), '', 'para quem é da casa o curso é obrigatório: sem a medalha do optativo');
select throws_ok($$ insert into public.badges (scope_unit_id, name, rule_type) values (pg_temp.ref('sp'), 'Outra', 'elective_course') $$,
  '23505', null, 'só existe uma medalha de optativo');

select * from finish();
rollback;
