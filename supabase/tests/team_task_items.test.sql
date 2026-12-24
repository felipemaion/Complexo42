-- Subitens das tarefas (#719, ADR 0025 §1): quem acrescenta, tira e marca, o teto de 20, os eventos que contam (T3),
-- tarefa fechada parada, leitura só da equipe e nenhuma escrita direta. Pessoas e árvore fictícias, só nesta transação.
begin;
create extension if not exists pgtap with schema extensions;

select plan(36);

truncate public.badge_images, public.profile_badges, public.badges, public.questionnaire_data_grants, public.role_assignments, public.unit_members, public.contact_requests, public.team_swap_requests, public.house_members, public.news_reads, public.news,
  public.mission_template_items, public.mission_template_dependencies, public.mission_template_tasks, public.mission_template_spheres, public.mission_templates, public.team_task_items, public.team_task_dependencies, public.team_tasks, public.team_missions, public.unit_coverage, public.profile_region_overrides, public.relocation_requests, public.activity_link_checks, public.activity_response_links, public.activity_courses, public.activity_responses, public.activities, public.units, public.series_events, public.series_trail_items, public.series_trail_links, public.series_trail_videos;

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
insert into public.role_assignments (profile_id, role, unit_id) values (pg_temp.person('mon'), 'monitor', pg_temp.unit('eq1')),
  (pg_temp.person('nat'), 'manager', pg_temp.unit('br'));

create temp table ids (name text primary key, id uuid not null);
grant select, insert on ids to authenticated;
create function pg_temp.id(p_name text) returns uuid language sql stable as $$ select id from ids where name = p_name $$;
create function pg_temp.task(p_name text, p_assignee text, p_mission text default 'mis1') returns void language sql as $$
  insert into ids select p_name, public.create_team_task(pg_temp.id(p_mission), 'Tarefa ' || p_name, null,
    pg_temp.person(p_assignee), current_date + 7)
$$;
create function pg_temp.link(p_task text, p_before text) returns void language sql as $$
  select public.add_team_task_dependency(pg_temp.id(p_task), pg_temp.id(p_before))
$$;
create function pg_temp.status(p_name text) returns text language sql stable security definer as $$
  select status from public.team_tasks where id = pg_temp.id(p_name)
$$;
create function pg_temp.item(p_name text, p_task text, p_title text default null) returns void language sql as $$
  insert into ids select p_name, public.add_team_task_item(pg_temp.id(p_task), coalesce(p_title, 'Subitem ' || p_name))
$$;
create function pg_temp.events(p_event text, p_item text) returns int language sql stable security definer as $$
  select count(*)::int from public.team_task_events where event = p_event and related_item_id = pg_temp.id(p_item)
$$;
-- Uma proposta de tarefa (#717) do membro m2, gravada direto: aqui só importa quem a vê na linha do tempo.
create function pg_temp.proposal_by_m2() returns void language sql security definer as $$
  insert into public.team_task_events (unit_id, mission_id, task_id, event, actor_id)
  values (pg_temp.unit('eq1'), pg_temp.id('mis1'), pg_temp.id('b'), 'task_proposed', pg_temp.person('m2'))
$$;
create function pg_temp.done_by(p_item text) returns uuid language sql stable security definer as $$
  select done_by from public.team_task_items where id = pg_temp.id(p_item)
$$;

-- ---------------------------------------------------------------------------------------
-- Superfície
-- ---------------------------------------------------------------------------------------
select is_empty($$
  select p from unnest(array['INSERT', 'UPDATE', 'DELETE', 'TRUNCATE']) as p
  where has_table_privilege('authenticated', 'public.team_task_items', p) $$, 'a API não grava direto nos subitens');
select ok(not has_table_privilege('anon', 'public.team_task_items', 'SELECT'), 'anon não lê subitens');
select is((select count(*)::int from pg_proc where pronamespace = 'public'::regnamespace
    and proname in ('add_team_task_item', 'remove_team_task_item', 'set_team_task_item_done')
    and has_function_privilege('authenticated', oid, 'execute') and not has_function_privilege('anon', oid, 'execute')), 3,
  'as três funções são de quem está logado, não de anon');
select throws_ok($$ insert into public.team_task_events (unit_id, mission_id, event) values (pg_temp.unit('eq1'), gen_random_uuid(), 'task_item_done') $$,
  '23514', null, 'evento de subitem sem o subitem é recusado');

set local role authenticated;

select pg_temp.login('lead');
insert into ids select 'mis1', public.create_team_mission(pg_temp.unit('eq1'), 'Missão um', null, pg_temp.person('lead'), current_date + 30);
insert into ids select 'mis2', public.create_team_mission(pg_temp.unit('eq1'), 'Missão dois', null, pg_temp.person('lead'), current_date + 30);
select pg_temp.task('a', 'm1'); select pg_temp.task('b', 'm2'); select pg_temp.task('c', 'm1'); select pg_temp.task('d', 'm2');
select pg_temp.task('e', 'm2'); select pg_temp.task('x', 'm1', 'mis2');
select pg_temp.login('lead2');
insert into ids select 'mis_eq2', public.create_team_mission(pg_temp.unit('eq2'), 'Missão da dois', null, pg_temp.person('o1'), current_date + 30);
select pg_temp.task('y', 'o1', 'mis_eq2');
select pg_temp.login('m1');
insert into ids select 's1', public.create_team_task(pg_temp.id('mis1'), 'Minha um', null, pg_temp.person('m1'), current_date + 5);
insert into ids select 's2', public.create_team_task(pg_temp.id('mis1'), 'Minha dois', null, pg_temp.person('m1'), current_date + 9);

-- ---------------------------------------------------------------------------------------
-- Acrescentar: quem pode editar a tarefa (ADR 0019 §7), título e teto
-- ---------------------------------------------------------------------------------------
select pg_temp.login('lead');
select lives_ok($$ select pg_temp.item('i1', 'a', 'Instagram') $$, 'o líder acrescenta um subitem');
select pg_temp.login('mon');
select lives_ok($$ select pg_temp.item('i2', 'a', 'Facebook') $$, 'a coordenação da equipe acrescenta');
select pg_temp.login('m1');
select throws_ok($$ select pg_temp.item('i3', 'a') $$, '42501', null, 'o membro não acrescenta na tarefa que o líder criou');
select lives_ok($$ select pg_temp.item('s1i', 's1', 'Ligar para o local') $$, 'o membro acrescenta na que criou para si');
select pg_temp.login('lead2');
select throws_ok($$ select pg_temp.item('i4', 'a') $$, '42501', null, 'o líder de outra equipe não acrescenta');
select pg_temp.login('lead');
select throws_ok($$ select public.add_team_task_item(pg_temp.id('a'), '   ') $$, '22023', null, 'título vazio é recusado');
select throws_ok($$ select public.add_team_task_item(pg_temp.id('a'), repeat('x', 121)) $$, '22023', null, 'título com mais de 120 é recusado');
select is((select title from public.team_task_items where id = pg_temp.id('i1')), 'Instagram', 'o título é gravado');
select lives_ok($$ select public.add_team_task_item(pg_temp.id('a'), 'Extra ' || n) from generate_series(3, 20) as n $$,
  'até 20 subitens por tarefa');
select throws_ok($$ select public.add_team_task_item(pg_temp.id('a'), 'Vigésimo primeiro') $$, '22023', null, 'o 21º é recusado');

-- ---------------------------------------------------------------------------------------
-- Marcar (T2): o responsável, o líder e a coordenação; cada marca é um evento (T3)
-- ---------------------------------------------------------------------------------------
select pg_temp.login('m1');
select lives_ok($$ select public.set_team_task_item_done(pg_temp.id('i1'), true) $$, 'o responsável marca');
select is(pg_temp.done_by('i1'), pg_temp.person('m1'), 'o subitem guarda quem marcou');
select is(pg_temp.events('task_item_done', 'i1'), 1, 'marcar grava task_item_done com o subitem');
select lives_ok($$ select public.set_team_task_item_done(pg_temp.id('i1'), true) $$, 'marcar de novo não faz nada');
select is(pg_temp.events('task_item_done', 'i1'), 1, 'marcar de novo não grava outro evento');
select pg_temp.login('m2');
select throws_ok($$ select public.set_team_task_item_done(pg_temp.id('i2'), true) $$, '42501', null, 'outro membro não marca');
select pg_temp.login('lead2');
select throws_ok($$ select public.set_team_task_item_done(pg_temp.id('i2'), true) $$, '42501', null, 'outra equipe não marca');
select pg_temp.login('lead');
select lives_ok($$ select public.set_team_task_item_done(pg_temp.id('i1'), false) $$, 'o líder desmarca');
select ok(pg_temp.done_by('i1') is null and pg_temp.events('task_item_undone', 'i1') = 1,
  'desmarcar limpa quem marcou e grava task_item_undone');
select pg_temp.login('nat');
select lives_ok($$ select public.set_team_task_item_done(pg_temp.id('i2'), true) $$, 'a coordenação acima marca');

-- ---------------------------------------------------------------------------------------
-- Leitura: a equipe e a coordenação; outra equipe não
-- ---------------------------------------------------------------------------------------
select pg_temp.login('m2');
select is((select count(*)::int from public.team_task_items where task_id = pg_temp.id('a')), 20, 'outro membro da equipe lê os subitens');
select pg_temp.login('o1');
select is((select count(*)::int from public.team_task_items), 0, 'outra equipe não lê subitem nenhum');

-- ---------------------------------------------------------------------------------------
-- Tirar e tarefa fechada
-- ---------------------------------------------------------------------------------------
select pg_temp.login('m2');
select throws_ok($$ select public.remove_team_task_item(pg_temp.id('i2')) $$, '42501', null, 'outro membro não tira');
select pg_temp.login('lead');
select lives_ok($$ select public.remove_team_task_item(pg_temp.id('i2')) $$, 'o líder tira um subitem');
select is((select item_title from public.team_timeline(pg_temp.unit('eq1')) where event = 'task_item_done' and item_title = 'Instagram' limit 1),
  'Instagram', 'a linha do tempo traz o título do subitem');
select ok(exists (select 1 from public.team_timeline(pg_temp.unit('eq1')) where event = 'task_item_done' and item_title is null),
  'subitem tirado: o evento fica, sem título ("Subitem removido")');
select pg_temp.proposal_by_m2();
select is((select count(*)::int from public.team_timeline(pg_temp.unit('eq1')) where event = 'task_proposed'), 1,
  'a linha do tempo recriada mantém a regra do #717: a líder vê a proposta');
select pg_temp.login('m1');
select is((select count(*)::int from public.team_timeline(pg_temp.unit('eq1')) where event = 'task_proposed'), 0,
  'o colega não vê a proposta de outro membro (#717)');
select pg_temp.login('lead');
select throws_ok($$ select public.remove_team_task_item(gen_random_uuid()) $$, '42501', 'sem permissão para mexer nesta tarefa', 'tirar subitem inexistente responde como outra equipe, com a mesma mensagem');
select throws_ok($$ select public.set_team_task_item_done(gen_random_uuid(), true) $$, '42501', 'sem permissão para mexer nesta tarefa', 'marcar subitem inexistente também');
select pg_temp.login('m1');
select public.start_team_task(pg_temp.id('a'));
select public.deliver_team_task(pg_temp.id('a'));
select pg_temp.login('lead');
select public.approve_team_task(pg_temp.id('a'));
select throws_ok($$ select public.set_team_task_item_done(pg_temp.id('i1'), true) $$, '22023', null, 'tarefa aprovada não marca mais');
select throws_ok($$ select public.add_team_task_item(pg_temp.id('a'), 'Depois') $$, '22023', null, 'nem ganha subitem');

select * from finish();
rollback;
