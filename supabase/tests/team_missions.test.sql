-- Missões e tarefas de equipe (#430, ADR 0019): quem vê, cria, distribui, recusa, entrega, aprova, devolve e cancela; a
-- trilha só-inserção; a recusa em lista fechada; a saída da equipe; exportação e exclusão. A API não grava direto: tudo
-- passa por funções. Pessoas e árvore fictícias, só nesta transação.
begin;
create extension if not exists pgtap with schema extensions;

select plan(122);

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
create function pg_temp.status(p_name text) returns text language sql stable security definer as $$
  select status from public.team_tasks where id = pg_temp.id(p_name)
$$;
create function pg_temp.assignee(p_name text) returns uuid language sql stable security definer as $$
  select assignee_id from public.team_tasks where id = pg_temp.id(p_name)
$$;
create function pg_temp.events(p_name text) returns text[] language sql stable security definer as $$
  select array_agg(event order by id) from public.team_task_events where task_id = pg_temp.id(p_name)
$$;
create function pg_temp.task(p_name text, p_assignee text, p_mission text default 'mis1') returns void language sql as $$
  insert into ids select p_name, public.create_team_task(pg_temp.id(p_mission), 'Tarefa ' || p_name, null,
    pg_temp.person(p_assignee), current_date + 7)
$$;

-- ---------------------------------------------------------------------------------------
-- Superfície: sem escrita direta e nada para anon
-- ---------------------------------------------------------------------------------------
select is_empty($$
  select t || ' ' || p from unnest(array['public.team_missions', 'public.team_tasks', 'public.team_task_events']) as t,
    unnest(array['INSERT', 'UPDATE', 'DELETE', 'TRUNCATE']) as p
  where has_table_privilege('authenticated', t, p) $$, 'a API não grava direto nas tabelas de missão');
select is_empty($$
  select t from unnest(array['public.team_missions', 'public.team_tasks', 'public.team_task_events']) as t
  where has_table_privilege('anon', t, 'SELECT') $$, 'anon não lê');
create temp view mission_functions as
  select p.oid, p.proname from pg_proc as p
  where p.pronamespace = 'public'::regnamespace
    and p.proname in ('create_team_mission', 'update_team_mission', 'complete_team_mission', 'cancel_team_mission',
      'create_team_task', 'reassign_team_task', 'set_team_task_due', 'start_team_task', 'deliver_team_task',
      'approve_team_task', 'return_team_task', 'refuse_team_task', 'cancel_team_task');
select is((select count(*)::int from mission_functions where has_function_privilege('authenticated', oid, 'execute')), 13,
  'as 13 funções de missão e tarefa existem para quem está logado');
select is_empty($$ select proname::text from mission_functions where has_function_privilege('anon', oid, 'execute') $$,
  'anon não executa nenhuma');

set local role authenticated;

-- ---------------------------------------------------------------------------------------
-- Missão: coordenação ou líder
-- ---------------------------------------------------------------------------------------
select pg_temp.login('lead');
select lives_ok($$ insert into ids select 'mis1', public.create_team_mission(pg_temp.unit('eq1'), 'Missão um', 'Descrição', pg_temp.person('m1'), current_date + 30) $$,
  'o líder cria missão na própria equipe');
select pg_temp.login('mon');
select lives_ok($$ insert into ids select 'mis2', public.create_team_mission(pg_temp.unit('eq1'), 'Missão dois', null, pg_temp.person('mon'), current_date + 30) $$,
  'o coordenador da equipe cria missão e pode ser o responsável');
select pg_temp.login('nat');
select lives_ok($$ insert into ids select 'mis3', public.create_team_mission(pg_temp.unit('eq1'), 'Missão três', null, pg_temp.person('lead'), current_date + 30) $$,
  'a coordenação acima da equipe também cria');
select pg_temp.login('lead2');
insert into ids select 'mis_eq2', public.create_team_mission(pg_temp.unit('eq2'), 'Missão da dois', null, pg_temp.person('o1'), current_date + 30);

select pg_temp.login('m1');
select throws_ok($$ select public.create_team_mission(pg_temp.unit('eq1'), 'Do membro', null, pg_temp.person('m1'), current_date) $$, '42501', null,
  'o membro comum NÃO cria missão, mesmo sendo responsável por outra');
select pg_temp.login('lead2');
select throws_ok($$ select public.create_team_mission(pg_temp.unit('eq1'), 'De fora', null, pg_temp.person('m1'), current_date) $$, '42501', null,
  'o líder de outra equipe NÃO cria aqui');
select pg_temp.login('spk');
select throws_ok($$ select public.create_team_mission(pg_temp.unit('eq1'), 'Do porta-voz', null, pg_temp.person('m1'), current_date) $$, '42501', null,
  'o porta-voz NÃO cria missão');
select pg_temp.login('tech');
select throws_ok($$ select public.create_team_mission(pg_temp.unit('eq1'), 'Do técnico', null, pg_temp.person('m1'), current_date) $$, '42501', null,
  'o admin técnico NÃO cria missão');
select pg_temp.login('lead');
select throws_ok($$ select public.create_team_mission(pg_temp.unit('eq1'), 'Responsável de fora', null, pg_temp.person('o1'), current_date) $$, '22023', null,
  'o responsável precisa ser da equipe ou coordená-la');
select throws_ok($$ select public.create_team_mission(pg_temp.unit('eq1'), 'ab', null, pg_temp.person('m1'), current_date) $$, '22023', null, 'título curto é recusado');
select throws_ok($$ select public.create_team_mission(pg_temp.unit('eq1'), 'Sem prazo', null, pg_temp.person('m1'), null) $$, '22023', null, 'sem prazo é recusado');
select throws_ok($$ select public.create_team_mission(pg_temp.unit('abc'), 'Fora de equipe', null, pg_temp.person('m1'), current_date) $$, '42501', null,
  'o líder não cria missão fora da equipe');
select pg_temp.login('nat');
select throws_ok($$ select public.create_team_mission(pg_temp.unit('abc'), 'Região não é equipe', null, pg_temp.person('nat'), current_date) $$, '42501', null,
  'missão só em unidade do tipo equipe');

select pg_temp.login('m1');
select throws_ok($$ select public.update_team_mission(pg_temp.id('mis1'), 'Mudada', null, null, current_date) $$, '42501', null,
  'o responsável pela missão não ganha poder de editar');
select pg_temp.login('lead');
select lives_ok($$ select public.update_team_mission(pg_temp.id('mis1'), 'Missão um', 'Nova descrição', pg_temp.person('m2'), current_date + 40) $$,
  'o líder edita a missão');
select results_eq(
  $$ select event from public.team_task_events where mission_id = pg_temp.id('mis1') order by id $$,
  array['mission_created', 'mission_owner_changed', 'mission_due_changed'], 'criação, troca de responsável e de prazo ficam registradas');

-- ---------------------------------------------------------------------------------------
-- Tarefa: criar e distribuir
-- ---------------------------------------------------------------------------------------
select lives_ok($$ select pg_temp.task('t1', 'm1') $$, 'o líder cria e distribui para um membro');
select is(pg_temp.status('t1'), 'todo', 'nasce em A fazer');
select is(pg_temp.events('t1'), array['task_created', 'task_assigned'], 'criada e atribuída ficam registradas');
select pg_temp.login('m2');
select lives_ok($$ select pg_temp.task('t_self', 'm2') $$, 'o membro cria tarefa para si');
select throws_ok($$ select pg_temp.task('x', 'm1') $$, '42501', null, 'o membro NÃO cria tarefa para outro');
select pg_temp.login('lead2');
select throws_ok($$ select pg_temp.task('x', 'm1') $$, '42501', null, 'o líder de outra equipe NÃO cria tarefa aqui');
select pg_temp.login('o1');
select throws_ok($$ select pg_temp.task('x', 'o1') $$, '42501', null, 'membro de outra equipe NÃO cria tarefa para si nesta');
select pg_temp.login('spk');
select throws_ok($$ select pg_temp.task('x', 'm1') $$, '42501', null, 'o porta-voz NÃO cria tarefa');
select pg_temp.login('mon');
select throws_ok($$ select pg_temp.task('x', 'mon') $$, '22023', null, 'quem não é membro não recebe tarefa');
select throws_ok($$ select pg_temp.task('x', 'o1') $$, '22023', null, 'pessoa de outra equipe não recebe tarefa');

-- ---------------------------------------------------------------------------------------
-- Ciclo: iniciar, entregar, devolver, aprovar
-- ---------------------------------------------------------------------------------------
select pg_temp.login('lead');
select throws_ok($$ select public.start_team_task(pg_temp.id('t1')) $$, '42501', null, 'iniciar é só do responsável');
select pg_temp.login('m1');
select throws_ok($$ select public.deliver_team_task(pg_temp.id('t1')) $$, '22023', null, 'não entrega sem iniciar');
select lives_ok($$ select public.start_team_task(pg_temp.id('t1')) $$, 'o responsável inicia');
select lives_ok($$ select public.deliver_team_task(pg_temp.id('t1')) $$, 'o responsável entrega');
select throws_ok($$ select public.approve_team_task(pg_temp.id('t1')) $$, '42501', null, 'o membro NÃO aprova');
select throws_ok($$ select public.refuse_team_task(pg_temp.id('t1'), 'no_time') $$, '22023', null, 'entregue não se recusa');
select pg_temp.login('lead');
select throws_ok($$ select public.reassign_team_task(pg_temp.id('t1'), pg_temp.person('lead')) $$, '22023', null,
  'entregue não se reatribui (fecha o atalho de aprovar o trabalho de outro como próprio)');
select lives_ok($$ select public.return_team_task(pg_temp.id('t1')) $$, 'o líder devolve');
select is(pg_temp.status('t1'), 'doing', 'devolvida volta a Fazendo');
select pg_temp.login('m1');
select lives_ok($$ select public.deliver_team_task(pg_temp.id('t1')) $$, 'entrega de novo');
select pg_temp.login('lead');
select lives_ok($$ select public.approve_team_task(pg_temp.id('t1')) $$, 'o líder aprova');
select is(pg_temp.events('t1'),
  array['task_created', 'task_assigned', 'task_started', 'task_delivered', 'task_returned', 'task_delivered', 'task_approved'],
  'a trilha conta a história inteira');
select is(
  (select e.actor_id::text || ' ' || e.subject_id::text from public.team_task_events as e where e.task_id = pg_temp.id('t1') and e.event = 'task_approved'),
  pg_temp.person('lead')::text || ' ' || pg_temp.person('m1')::text, 'a aprovação diz quem aprovou e quem fez (evidência)');
select throws_ok($$ select public.cancel_team_task(pg_temp.id('t1')) $$, '22023', null, 'aprovada não se cancela');
select throws_ok($$ select public.set_team_task_due(pg_temp.id('t1'), current_date + 1) $$, '22023', null, 'aprovada não muda de prazo');

-- Ninguém aprova nem devolve a própria
select pg_temp.task('t_lead', 'lead');
select public.start_team_task(pg_temp.id('t_lead'));
select public.deliver_team_task(pg_temp.id('t_lead'));
select throws_ok($$ select public.approve_team_task(pg_temp.id('t_lead')) $$, '42501', null, 'o líder NÃO aprova a própria tarefa');
select throws_ok($$ select public.return_team_task(pg_temp.id('t_lead')) $$, '42501', null, 'o líder NÃO devolve a própria tarefa');
select pg_temp.login('mon');
select lives_ok($$ select public.approve_team_task(pg_temp.id('t_lead')) $$, 'a tarefa do líder vai à coordenação');

-- ---------------------------------------------------------------------------------------
-- Prazo e cancelamento: o membro só na que criou para si
-- ---------------------------------------------------------------------------------------
select pg_temp.login('lead');
select pg_temp.task('t2', 'm2');
select pg_temp.login('m2');
select lives_ok($$ select public.set_team_task_due(pg_temp.id('t_self'), current_date + 9) $$, 'o membro muda o prazo da que criou para si');
select is(
  (select old_due_on::text || ' ' || new_due_on::text from public.team_task_events where task_id = pg_temp.id('t_self') and event = 'task_due_changed'),
  (current_date + 7)::text || ' ' || (current_date + 9)::text, 'o prazo antigo e o novo ficam registrados');
select throws_ok($$ select public.set_team_task_due(pg_temp.id('t2'), current_date + 9) $$, '42501', null, 'o membro NÃO muda o prazo da tarefa que recebeu');
select throws_ok($$ select public.cancel_team_task(pg_temp.id('t2')) $$, '42501', null, 'o membro NÃO cancela a tarefa que recebeu');
select pg_temp.login('m1');
select throws_ok($$ select public.cancel_team_task(pg_temp.id('t_self')) $$, '42501', null, 'o membro NÃO cancela a tarefa de outro');
select throws_ok($$ select public.set_team_task_due(pg_temp.id('t_self'), current_date) $$, '42501', null, 'o membro NÃO muda o prazo da tarefa de outro');
select throws_ok($$ select public.start_team_task(pg_temp.id('t2')) $$, '42501', null, 'o membro NÃO inicia a tarefa de outro');
select throws_ok($$ select public.reassign_team_task(pg_temp.id('t2'), pg_temp.person('m1')) $$, '42501', null, 'o membro NÃO reatribui');
select pg_temp.login('m2');
select lives_ok($$ select public.cancel_team_task(pg_temp.id('t_self')) $$, 'o membro cancela a que criou para si');
select is(pg_temp.status('t_self'), 'cancelled', 'fica cancelada, não some');

-- ---------------------------------------------------------------------------------------
-- Recusa: lista fechada, só a recebida de outro; volta para quem distribuiu
-- ---------------------------------------------------------------------------------------
select pg_temp.task('t_self2', 'm2');
select throws_ok($$ select public.refuse_team_task(pg_temp.id('t_self2'), 'no_time') $$, '42501', null, 'a que criou para si não se recusa');
select pg_temp.login('m1');
select throws_ok($$ select public.refuse_team_task(pg_temp.id('t2'), 'no_time') $$, '42501', null, 'não se recusa a tarefa de outro');
select pg_temp.login('m2');
select throws_ok($$ select public.refuse_team_task(pg_temp.id('t2'), 'estou doente') $$, '22023', null, 'texto livre é recusado');
select throws_ok($$ select public.refuse_team_task(pg_temp.id('t2'), null) $$, '22023', null, 'sem motivo é recusado');
select lives_ok($$ select public.refuse_team_task(pg_temp.id('t2'), 'not_my_skill') $$, 'o responsável recusa com um motivo da lista');
select is(pg_temp.status('t2') || ' ' || coalesce(pg_temp.assignee('t2')::text, 'ninguem'), 'todo ninguem', 'volta a A fazer, sem responsável');
select is(
  (select assigned_by from public.team_tasks where id = pg_temp.id('t2')), pg_temp.person('lead'), 'continua com quem distribuiu');

-- Sigilo: quem lê a recusa
select isnt_empty($$ select 1 from public.team_task_events where task_id = pg_temp.id('t2') and event = 'task_refused' $$, 'quem recusou lê a própria recusa');
select pg_temp.login('m1');
select is_empty($$ select 1 from public.team_task_events where task_id = pg_temp.id('t2') $$, 'outro membro NÃO lê a trilha dessa tarefa nem a recusa');
select is_empty($$ select 1 from public.team_task_events where refusal_reason is not null $$, 'nenhum motivo de recusa chega a outro membro');
select pg_temp.login('lead');
select is((select refusal_reason from public.team_task_events where task_id = pg_temp.id('t2') and event = 'task_refused'), 'not_my_skill', 'o líder lê o motivo');
select pg_temp.login('mon');
select isnt_empty($$ select 1 from public.team_task_events where task_id = pg_temp.id('t2') and event = 'task_refused' $$, 'a coordenação lê');
select pg_temp.login('lead2');
select is_empty($$ select 1 from public.team_task_events where unit_id = pg_temp.unit('eq1') $$, 'o líder de outra equipe NÃO lê a trilha desta');

-- Redistribuir
select pg_temp.login('lead');
select lives_ok($$ select public.reassign_team_task(pg_temp.id('t2'), pg_temp.person('m1')) $$, 'o líder redistribui');
select is(pg_temp.assignee('t2'), pg_temp.person('m1'), 'com novo responsável');
select throws_ok($$ select public.reassign_team_task(pg_temp.id('t2'), pg_temp.person('m1')) $$, '22023', null, 'reatribuir para a mesma pessoa não é mudança');
select throws_ok($$ select public.reassign_team_task(pg_temp.id('t2'), pg_temp.person('o1')) $$, '22023', null, 'não reatribui para fora da equipe');
select pg_temp.login('m1');
select public.start_team_task(pg_temp.id('t2'));
select lives_ok($$ select public.refuse_team_task(pg_temp.id('t2'), 'conflict') $$, 'recusa também em Fazendo');

-- ---------------------------------------------------------------------------------------
-- Quem vê missões e tarefas
-- ---------------------------------------------------------------------------------------
select pg_temp.login('m1');
select is((select count(*)::int from public.team_missions), 3, 'o membro vê as missões da própria equipe, e só elas');
select isnt_empty($$ select 1 from public.team_tasks where id = pg_temp.id('t_lead') $$, 'o membro vê as tarefas da equipe');
select pg_temp.login('nat');
select is((select count(*)::int from public.team_missions), 4, 'a coordenação nacional vê as de todas as equipes');
select pg_temp.login('o1');
select is((select count(*)::int from public.team_missions), 1, 'outra equipe vê só a sua');
select is_empty($$ select 1 from public.team_tasks where unit_id = pg_temp.unit('eq1') $$, 'e nenhuma tarefa desta');
select pg_temp.login('spk');
select is_empty($$ select id from public.team_missions union all select id from public.team_tasks union all select unit_id from public.team_task_events $$,
  'o porta-voz NÃO vê missão, tarefa nem trilha');
select pg_temp.login('hc');
select is_empty($$ select id from public.team_missions union all select id from public.team_tasks union all select unit_id from public.team_task_events $$,
  'o coordenador de casa NÃO vê');
select pg_temp.login('tech');
select is_empty($$ select id from public.team_missions union all select id from public.team_tasks union all select unit_id from public.team_task_events $$,
  'o admin técnico NÃO vê');

-- Escrita direta
select pg_temp.login('lead');
select throws_ok($$ update public.team_tasks set status = 'approved' $$, '42501', null, 'UPDATE direto é recusado');
select throws_ok($$ delete from public.team_missions $$, '42501', null, 'DELETE direto é recusado');
select throws_ok($$ insert into public.team_task_events (unit_id, mission_id, event) values (pg_temp.unit('eq1'), pg_temp.id('mis1'), 'task_approved') $$,
  '42501', null, 'INSERT direto na trilha é recusado');
reset role;
select throws_ok($$ update public.team_task_events set event = 'task_approved' $$, '42501', null, 'a trilha não se altera nem pelo dono do banco');
select throws_ok($$ delete from public.team_task_events $$, '42501', null, 'nem se apaga');
select throws_ok($$ truncate public.team_task_events $$, '42501', null, 'nem se esvazia');
select throws_ok($$ insert into public.team_task_events (unit_id, mission_id, task_id, event) values (gen_random_uuid(), gen_random_uuid(), gen_random_uuid(), 'task_refused') $$,
  '23514', null, 'recusa sem motivo não entra');

-- ---------------------------------------------------------------------------------------
-- Concluir e cancelar missão
-- ---------------------------------------------------------------------------------------
set local role authenticated;
select pg_temp.login('lead');
select throws_ok($$ select public.complete_team_mission(pg_temp.id('mis1')) $$, '22023', null, 'não conclui com tarefa em aberto');
select pg_temp.task('t_mis2', 'm1', 'mis2');
select pg_temp.login('m1');
select throws_ok($$ select public.cancel_team_mission(pg_temp.id('mis2')) $$, '42501', null, 'o membro NÃO cancela missão');
select throws_ok($$ select public.complete_team_mission(pg_temp.id('mis2')) $$, '42501', null, 'nem conclui');
select pg_temp.login('lead');
select lives_ok($$ select public.cancel_team_mission(pg_temp.id('mis2')) $$, 'o líder cancela a missão');
select is(pg_temp.status('t_mis2'), 'cancelled', 'as tarefas em aberto são canceladas junto');
select throws_ok($$ select pg_temp.task('x', 'm1', 'mis2') $$, '22023', null, 'missão fechada não recebe tarefa');
select pg_temp.task('t_ok', 'm1', 'mis3');
select pg_temp.login('m1');
select public.start_team_task(pg_temp.id('t_ok'));
select public.deliver_team_task(pg_temp.id('t_ok'));
select pg_temp.login('lead');
select throws_ok($$ select public.complete_team_mission(pg_temp.id('mis3')) $$, '22023', null, 'entregue sem aprovação impede concluir');
select public.approve_team_task(pg_temp.id('t_ok'));
select lives_ok($$ select public.complete_team_mission(pg_temp.id('mis3')) $$, 'conclui com tudo aprovado ou cancelado');

-- ---------------------------------------------------------------------------------------
-- Saída da equipe
-- ---------------------------------------------------------------------------------------
select pg_temp.task('s_todo', 'm2');
select pg_temp.task('s_doing', 'm2');
select pg_temp.task('s_deliv', 'm2');
select public.update_team_mission(pg_temp.id('mis1'), 'Missão um', null, pg_temp.person('m2'), current_date + 40);
select pg_temp.login('m2');
select public.start_team_task(pg_temp.id('s_doing'));
select public.start_team_task(pg_temp.id('s_deliv'));
select public.deliver_team_task(pg_temp.id('s_deliv'));
select pg_temp.login('mon');
select ok(public.remove_team_member(pg_temp.unit('eq1'), pg_temp.person('m2')), 'a pessoa sai da equipe');
select is(pg_temp.status('s_todo') || ' ' || pg_temp.status('s_doing') || ' ' || pg_temp.status('s_deliv'), 'todo todo delivered',
  'A fazer e Fazendo voltam a A fazer; a entregue aguarda aprovação');
select ok(pg_temp.assignee('s_todo') is null and pg_temp.assignee('s_doing') is null and pg_temp.assignee('s_deliv') = pg_temp.person('m2'),
  'só as não entregues perdem o responsável');
select is((pg_temp.events('s_doing'))[4], 'task_unassigned', 'a saída fica registrada');
select ok((select owner_id is null from public.team_missions where id = pg_temp.id('mis1')), 'a missão fica sem responsável');

-- Ex-membro
select pg_temp.login('m2');
select is((select array_agg(distinct status order by status) from public.team_tasks), array['delivered'],
  'o ex-membro vê só as tarefas em que segue como responsável');
select is((select count(*)::int from public.team_missions), 1, 'e só a missão delas');
select throws_ok($$ select pg_temp.task('x', 'm2') $$, '42501', null, 'o ex-membro NÃO cria tarefa');
select throws_ok($$ select public.cancel_team_task(pg_temp.id('s_deliv')) $$, '42501', null, 'o ex-membro NÃO cancela');

-- Devolver a entregue de quem já saiu: não há para quem devolver
select pg_temp.login('lead');
select lives_ok($$ select public.return_team_task(pg_temp.id('s_deliv')) $$, 'devolve a entregue de quem saiu');
select ok(pg_temp.status('s_deliv') = 'todo' and pg_temp.assignee('s_deliv') is null, 'ela volta para redistribuir');

-- Ex-líder perde tudo na hora
select pg_temp.login('mon');
select public.set_team_lead(pg_temp.unit('eq1'), pg_temp.person('m1'));
select pg_temp.login('lead');
select throws_ok($$ select public.create_team_mission(pg_temp.unit('eq1'), 'Ex-líder', null, pg_temp.person('m1'), current_date) $$, '42501', null,
  'o ex-líder NÃO cria missão');
select throws_ok($$ select pg_temp.task('x', 'm1') $$, '42501', null, 'o ex-líder NÃO distribui');
select is_empty($$ select 1 from public.team_task_events where event = 'task_refused' $$, 'o ex-líder NÃO lê mais as recusas dos outros');

-- Conta não ativa
reset role;
update public.profiles set access_status = 'blocked' where id = pg_temp.person('m1');
set local role authenticated;
select pg_temp.login('m1');
select is_empty($$ select id from public.team_tasks union all select id from public.team_missions union all select unit_id from public.team_task_events $$,
  'quem foi bloqueado não vê nada, nem o próprio');
reset role;
update public.profiles set access_status = 'active' where id = pg_temp.person('m1');

-- ---------------------------------------------------------------------------------------
-- "Baixar meus dados" e exclusão da conta
-- ---------------------------------------------------------------------------------------
create temp table exported (data jsonb);
grant select, insert on exported to authenticated;
set local role authenticated;
select pg_temp.login('m1');
insert into exported select public.export_own_data();
select ok((select jsonb_array_length(data -> 'team_tasks') > 0 from exported), 'o arquivo traz as tarefas da pessoa');
select is(
  (select jsonb_array_length(data -> 'team_tasks') from exported),
  (select count(*)::int from public.team_tasks where assignee_id = pg_temp.person('m1')), 'só aquelas em que ela é a responsável');
select ok(
  (select exists (select 1 from jsonb_array_elements(data -> 'team_events') as e where e ->> 'refusal_reason' = 'conflict') from exported),
  'o motivo das próprias recusas vai no arquivo');
select ok(
  (select not exists (select 1 from jsonb_array_elements(data -> 'team_events') as e where e ->> 'refusal_reason' = 'not_my_skill') from exported),
  'o motivo da recusa de outra pessoa não vai');
select ok(
  (select not exists (select 1 from people as p, exported as x
    where (x.data -> 'team_tasks')::text || (x.data -> 'team_missions')::text || (x.data -> 'team_events')::text like '%' || p.id::text || '%')),
  'nenhum id de pessoa no que vem das missões');

reset role;
select set_config('request.jwt.claims', '', true);
delete from auth.users where id = pg_temp.person('m1');
select is_empty($$
  select id from public.team_tasks where pg_temp.person('m1') in (assignee_id, assigned_by, created_by, approved_by)
  union all select id from public.team_missions where pg_temp.person('m1') in (owner_id, created_by) $$,
  'excluída a conta, nenhuma tarefa ou missão cita a pessoa');
select is(pg_temp.status('t1'), 'approved', 'o trabalho aprovado continua, sem dono');
select is_empty($$ select 1 from public.team_tasks where status = 'doing' and assignee_id is null $$, 'nenhuma tarefa fica em Fazendo sem responsável');
select isnt_empty($$ select 1 from public.team_task_events where subject_id = pg_temp.person('m1') $$, 'a trilha guarda o uuid solto, como o audit_log');

select * from finish();
rollback;
