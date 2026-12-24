-- Pontos da tarefa de equipe (ADR 0019 §3): na aprovação ganha só o responsável; quem criou não ganha os próprios pontos;
-- o valor vem da lista e só de quem conduz a equipe. Pessoas e árvore fictícias, só nesta transação.
begin;
create extension if not exists pgtap with schema extensions;

select plan(27);

truncate public.badge_images, public.profile_badges, public.badges, public.questionnaire_data_grants, public.role_assignments, public.unit_members, public.contact_requests, public.team_swap_requests, public.series_events, public.series_trail_items, public.series_trail_links, public.series_trail_videos, public.house_members, public.news_reads, public.news,
  public.mission_template_items, public.mission_template_dependencies, public.mission_template_tasks, public.mission_template_spheres, public.mission_templates, public.team_task_items, public.team_task_dependencies, public.team_tasks, public.team_missions, public.unit_coverage, public.profile_region_overrides, public.relocation_requests, public.activity_link_checks, public.activity_response_links, public.activity_courses, public.activity_responses, public.activities, public.units;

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

create temp table unit_ids (slug text primary key, id uuid not null);
insert into unit_ids select slug, id from public.units;
grant select on unit_ids to authenticated;
create function pg_temp.unit(p_slug text) returns uuid language sql stable as $$ select id from unit_ids where slug = p_slug $$;

create temp table people (name text primary key, id uuid not null unique);
insert into people values
  ('nat',     '00000000-0000-0000-0000-000000000430'),  -- gestor nacional (coordenação acima)
  ('mon',     '00000000-0000-0000-0000-000000000431'),  -- coordenador da equipe 1
  ('lead',    '00000000-0000-0000-0000-000000000432'),  -- líder da equipe 1
  ('m1',      '00000000-0000-0000-0000-000000000433'),  -- membro da equipe 1
  ('m2',      '00000000-0000-0000-0000-000000000434'),  -- membro da equipe 1
  ('lead2',   '00000000-0000-0000-0000-000000000435'),  -- líder da equipe 2
  ('o1',      '00000000-0000-0000-0000-000000000436'),  -- membro da equipe 2
  ('spk',     '00000000-0000-0000-0000-000000000437'),  -- porta-voz da equipe 1
  ('hc',      '00000000-0000-0000-0000-000000000438'),  -- coordenador de casa no estado (sem monitoria, #582)
  ('tech',    '00000000-0000-0000-0000-000000000439');  -- admin técnico
insert into auth.users (id, email) select id, name || '.430@exemplo.org' from people;
create function pg_temp.person(p_name text) returns uuid language sql stable as $$ select id from people where name = p_name $$;
-- `security definer`: troca de pessoa também com o papel `authenticated` ativo.
create function pg_temp.login(p_name text) returns void language sql security definer as $$
  select set_config('request.jwt.claims', json_build_object('sub', pg_temp.person(p_name), 'role', 'authenticated')::text, true);
$$;
grant select on people to authenticated;

insert into public.profiles (id, display_name_enc, municipality_code, state_code, consent_version)
select id, 'v1.AAAAAAAAAAAAAAAA.BBBBBBBBBBBBBBBBBBBBBB', 3550308, 'SP', 'v1' from people;
insert into public.consent_acceptances (user_id, version) select id, 'v1' from public.profiles on conflict do nothing;
update public.profiles set access_status = 'active', status = 'active' where id in (select id from people);
insert into public.houses (key, active) select 'g-' || id::text, true from people on conflict do nothing;
insert into public.house_members (profile_id, house_key, join_method, joined_at, accepted_at)
select id, 'g-' || id::text, 'self', now() - interval '2 days', now() - interval '1 day' from people on conflict do nothing;
-- Quem vira líder é da casa que cumpre o coordenador da equipe (#526).
update public.house_members set house_key = 'esparta' where profile_id = pg_temp.person('m1');
delete from public.unit_members where profile_id in (select id from people);
insert into public.unit_members (unit_id, profile_id, member_role) values
  (pg_temp.unit('eq1'), pg_temp.person('lead'), 'lead'),
  (pg_temp.unit('eq1'), pg_temp.person('m1'), 'member'),
  (pg_temp.unit('eq1'), pg_temp.person('m2'), 'member'),
  (pg_temp.unit('eq2'), pg_temp.person('lead2'), 'lead'),
  (pg_temp.unit('eq2'), pg_temp.person('o1'), 'member');
insert into public.role_assignments (profile_id, role, unit_id) values
  (pg_temp.person('nat'), 'manager', pg_temp.unit('br')),
  (pg_temp.person('mon'), 'monitor', pg_temp.unit('eq1')),
  (pg_temp.person('spk'), 'spokesperson', pg_temp.unit('eq1')),
  (pg_temp.person('tech'), 'tech_admin', pg_temp.unit('br'));
insert into public.role_assignments (profile_id, role, unit_id, house_key)
values (pg_temp.person('hc'), 'house_coordinator', pg_temp.unit('sp'), 'g-' || pg_temp.person('m1')::text);

create temp table ids (name text primary key, id uuid not null);
grant select, insert on ids to authenticated;
create function pg_temp.id(p_name text) returns uuid language sql stable as $$ select id from ids where name = p_name $$;
create function pg_temp.task(p_name text, p_assignee text, p_points int) returns void language sql as $$
  insert into ids select p_name, public.create_team_task(pg_temp.id('mis'), 'Tarefa ' || p_name, null, pg_temp.person(p_assignee),
    current_date + 7, false, p_points)
$$;
create function pg_temp.points(p_name text) returns int language sql stable security definer as $$
  select points from public.team_tasks where id = pg_temp.id(p_name)
$$;
create function pg_temp.ledger(p_name text) returns text language sql stable security definer as $$
  select coalesce(string_agg(concat_ws(':', l.points, l.reason, coalesce(l.house_key, '-')), ',' order by l.id), '')
  from public.points_ledger as l where l.profile_id = pg_temp.person(p_name)
$$;
create function pg_temp.entry(p_name text) returns bigint language sql stable security definer as $$
  select min(l.id) from public.points_ledger as l where l.profile_id = pg_temp.person(p_name)
$$;
create function pg_temp.done(p_task text, p_name text) returns void language plpgsql as $$
begin
  perform pg_temp.login(p_name);
  perform public.start_team_task(pg_temp.id(p_task));
  perform public.deliver_team_task(pg_temp.id(p_task));
end $$;

set local role authenticated;

-- 1. O valor, na criação ---------------------------------------------------------------------------------------------
select pg_temp.login('lead');
insert into ids select 'mis', public.create_team_mission(pg_temp.unit('eq1'), 'Missão', null, pg_temp.person('lead'), current_date + 30);
select lives_ok($$ select pg_temp.task('vale', 'm1', 20) $$, 'a líder cria a tarefa com 20 pontos');
select is(pg_temp.points('vale'), 20, 'o valor fica na tarefa');
insert into ids select 'padrao', public.create_team_task(pg_temp.id('mis'), 'Sem valor', null, pg_temp.person('m1'), current_date + 7);
select is(pg_temp.points('padrao'), 0, 'sem informar, vale 0');
select throws_ok($$ select pg_temp.task('x', 'm1', 7) $$, '22023', null, 'valor fora da lista → recusado');
select throws_ok($$ select pg_temp.task('x', 'm1', null) $$, '22023', null, 'valor nulo → recusado');
select pg_temp.task('minha', 'lead', 30);
select pg_temp.task('troca', 'm1', 10);
select pg_temp.login('m1');
select throws_ok($$ select pg_temp.task('x', 'm1', 30) $$, '42501', null, 'membro não dá pontos na tarefa que cria para si');
select lives_ok($$ select pg_temp.task('parasi', 'm1', 0) $$, 'sem pontos, o membro cria para si');

-- 2. O lançamento, na aprovação --------------------------------------------------------------------------------------
select pg_temp.done('vale', 'm1');
select is(pg_temp.ledger('m1'), '', 'entregar ainda não dá pontos');
select pg_temp.login('lead');
select public.return_team_task(pg_temp.id('vale'));
select is(pg_temp.ledger('m1'), '', 'devolver não dá pontos');
select pg_temp.login('m1');
select public.deliver_team_task(pg_temp.id('vale'));
select pg_temp.login('lead');
select lives_ok($$ select public.approve_team_task(pg_temp.id('vale')) $$, 'a líder aprova');
select is(pg_temp.ledger('m1'), '20:team_task:-', 'só o responsável ganha, sem casa creditada');
select is(pg_temp.ledger('m2') || pg_temp.ledger('lead'), '', 'os outros da equipe não ganham');
select throws_ok($$ select public.approve_team_task(pg_temp.id('vale')) $$, '22023', null, 'não aprova duas vezes');

select public.reassign_team_task(pg_temp.id('troca'), pg_temp.person('m2'));
select pg_temp.done('troca', 'm2');
select pg_temp.login('lead');
select public.approve_team_task(pg_temp.id('troca'));
select is(pg_temp.ledger('m2') || '/' || pg_temp.ledger('m1'), '10:team_task:-/20:team_task:-', 'trocou o responsável: ganha quem estava com ela na aprovação');

select pg_temp.done('minha', 'lead');
select pg_temp.login('mon');
select public.approve_team_task(pg_temp.id('minha'));
select is(pg_temp.ledger('lead'), '', 'quem criou não ganha os próprios pontos, mesmo aprovado por outra pessoa');

select pg_temp.done('padrao', 'm1');
select pg_temp.login('lead');
select public.approve_team_task(pg_temp.id('padrao'));
select is(pg_temp.ledger('m1'), '20:team_task:-', 'tarefa que vale 0 não gera lançamento');

-- 3. O extrato e a correção ------------------------------------------------------------------------------------------
select pg_temp.login('m1');
select is((select concat_ws(':', points, reason, title) from public.person_points(pg_temp.person('m1'))), '20:team_task:Tarefa vale', 'o extrato mostra o título da tarefa');
select is((select string_agg(concat_ws(':', p->>'points', p->>'reason', p->>'title'), ',') from jsonb_array_elements((public.export_own_data())->'points') as p),
  '20:team_task:Tarefa vale', 'vem em Baixar meus dados, com o título da tarefa');
select is((select string_agg(concat_ws(':', k->>'title', k->>'points'), ',' order by k->>'title') from jsonb_array_elements((public.export_own_data())->'team_tasks') as k),
  'Sem valor:0,Tarefa parasi:0,Tarefa vale:20', 'cada tarefa da pessoa sai com o seu valor, e só as dela');
select pg_temp.login('m2');
select is_empty($$ select * from public.person_points(pg_temp.person('m1')) $$, 'colega não vê os pontos do outro');
select pg_temp.login('nat');
select lives_ok($$ select public.adjust_points(pg_temp.entry('m1'), 5, 'error') $$, 'a gestão corrige');
select is((select string_agg(concat_ws(':', points, title), ',' order by id) from public.person_points(pg_temp.person('m1'))),
  '20:Tarefa vale,-5:Tarefa vale', 'a correção aponta para a mesma tarefa');
select is(jsonb_array_length((public.export_own_data())->'points'), 0, 'quem corrige não leva os pontos da pessoa no próprio arquivo');
select pg_temp.login('m1');
select is((select string_agg(concat_ws(':', p->>'points', p->>'title'), ',' order by (p->>'points')::int desc) from jsonb_array_elements((public.export_own_data())->'points') as p),
  '20:Tarefa vale,-5:Tarefa vale', 'a correção também sai com o título no arquivo');
select pg_temp.login('m2');
select is((select string_agg(p->>'title', ',') from jsonb_array_elements((public.export_own_data())->'points') as p), 'Tarefa troca', 'o colega leva só os pontos dele');

-- 4. O livro ------------------------------------------------------------------------------------------------------------
reset role;
select throws_ok(format($$ insert into public.points_ledger (profile_id, unit_id, team_task_id, points, reason) values (%L, %L, %L, 20, 'team_task') $$,
  pg_temp.person('m1'), pg_temp.unit('eq1'), pg_temp.id('vale')), '23505', null, 'uma tarefa, um lançamento');
select throws_ok(format($$ insert into public.points_ledger (profile_id, unit_id, points, reason) values (%L, %L, 20, 'team_task') $$,
  pg_temp.person('m1'), pg_temp.unit('eq1')), '23514', null, 'lançamento de tarefa sem a tarefa → recusado');

select * from finish();
rollback;
