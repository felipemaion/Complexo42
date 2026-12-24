-- Dependências entre tarefas (#719, ADR 0024): quem liga e desliga, mesma missão, sem ciclo, teto de anteriores,
-- iniciar esperando a anterior terminar (entregue ou aprovada), anterior cancelada libera, "Começa em", leitura só da
-- equipe e nenhuma escrita direta. Pessoas e árvore fictícias, só nesta transação.
begin;
create extension if not exists pgtap with schema extensions;

select plan(48);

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
insert into public.role_assignments (profile_id, role, unit_id) values (pg_temp.person('mon'), 'monitor', pg_temp.unit('eq1'));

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

-- ---------------------------------------------------------------------------------------
-- Superfície
-- ---------------------------------------------------------------------------------------
select is_empty($$
  select p from unnest(array['INSERT', 'UPDATE', 'DELETE', 'TRUNCATE']) as p
  where has_table_privilege('authenticated', 'public.team_task_dependencies', p) $$, 'a API não grava direto nas dependências');
select ok(not has_table_privilege('anon', 'public.team_task_dependencies', 'SELECT'), 'anon não lê dependências');
select is((select count(*)::int from pg_proc where pronamespace = 'public'::regnamespace
    and proname in ('add_team_task_dependency', 'remove_team_task_dependency', 'set_team_task_start', 'set_team_task_requires_approval')
    and has_function_privilege('authenticated', oid, 'execute') and not has_function_privilege('anon', oid, 'execute')), 4,
  'as quatro funções novas são de quem está logado, não de anon');
select ok(app.team_task_is_finished('delivered', false) and app.team_task_is_finished('approved', false)
    and app.team_task_is_finished('approved', true) and not app.team_task_is_finished('delivered', true)
    and not app.team_task_is_finished('doing', false) and not app.team_task_is_finished('todo', false),
  'P1: a entrega basta; com "Requer aprovação da entrega", só a aprovação');
select ok(app.team_task_must_wait(), 'P2: esperar a anterior é obrigatório');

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
-- Ligar: quem pode e as regras
-- ---------------------------------------------------------------------------------------
select pg_temp.login('lead');
select lives_ok($$ select pg_temp.link('b', 'a') $$, 'o líder liga: b depois de a');
select pg_temp.login('mon');
select lives_ok($$ select pg_temp.link('c', 'b') $$, 'a coordenação da equipe liga: c depois de b');
select pg_temp.login('lead');
select throws_ok($$ select pg_temp.link('a', 'c') $$, '22023', null, 'ciclo indireto é recusado (a → c → b → a)');
select throws_ok($$ select pg_temp.link('a', 'b') $$, '22023', null, 'ciclo direto é recusado');
select throws_ok($$ select pg_temp.link('a', 'a') $$, '22023', null, 'tarefa não depende de si mesma');
select throws_ok($$ select pg_temp.link('b', 'a') $$, '22023', null, 'a mesma ligação não entra duas vezes');
select throws_ok($$ select pg_temp.link('x', 'a') $$, '22023', null, 'não liga tarefas de missões diferentes');
select is((select related_task_id from public.team_task_events where task_id = pg_temp.id('b') and event = 'task_dependency_added'),
  pg_temp.id('a'), 'o evento guarda a anterior');
select throws_ok($$ insert into public.team_task_dependencies (task_id, depends_on, mission_id, unit_id)
  values (pg_temp.id('d'), pg_temp.id('a'), pg_temp.id('mis1'), pg_temp.unit('eq1')) $$, '42501', null, 'nem o líder escreve direto');

select pg_temp.login('m1');
select lives_ok($$ select pg_temp.link('s2', 's1') $$, 'o membro liga duas tarefas que criou para si');
select throws_ok($$ select pg_temp.link('s2', 'a') $$, '42501', null, 'o membro não liga a uma tarefa que não criou');
select throws_ok($$ select pg_temp.link('d', 'c') $$, '42501', null, 'o membro não liga tarefas alheias');
select pg_temp.login('lead2');
select throws_ok($$ select pg_temp.link('d', 'c') $$, '42501', null, 'o líder de outra equipe não liga');
select is((select count(*)::int from public.team_task_dependencies where mission_id = pg_temp.id('mis1')), 0,
  'outra equipe não lê as dependências');
select throws_ok($$ select pg_temp.link('y', 'a') $$, '22023', null, 'nem liga a tarefa da própria equipe a uma de outra');
select pg_temp.login('m2');
select is((select count(*)::int from public.team_task_dependencies where mission_id = pg_temp.id('mis1')), 3,
  'o membro da equipe lê as dependências da missão');

-- Teto de 10 anteriores
select pg_temp.login('lead');
select pg_temp.task('p' || n, 'm2') from generate_series(1, 11) as n;
select pg_temp.link('e', 'p' || n) from generate_series(1, 10) as n;
select throws_ok($$ select pg_temp.link('e', 'p11') $$, '22023', null, 'no máximo 10 anteriores por tarefa');

-- ---------------------------------------------------------------------------------------
-- Iniciar espera a anterior terminar (P1, P2)
-- ---------------------------------------------------------------------------------------
select pg_temp.login('m2');
select throws_ok($$ select public.start_team_task(pg_temp.id('b')) $$, '22023', null, 'não inicia enquanto a anterior está em A fazer');
select pg_temp.login('m1');
select public.start_team_task(pg_temp.id('a'));
select pg_temp.login('m2');
select throws_ok($$ select public.start_team_task(pg_temp.id('b')) $$, '22023', null, 'nem com a anterior em Fazendo');
select pg_temp.login('m1');
select public.deliver_team_task(pg_temp.id('a'));
select pg_temp.login('m2');
select lives_ok($$ select public.start_team_task(pg_temp.id('b')) $$, 'sem a marca, a anterior entregue já libera a seguinte');
select pg_temp.login('lead');
select throws_ok($$ select pg_temp.link('b', 'd') $$, '22023', null, 'só tarefa em A fazer ganha anterior');
select pg_temp.link('d', 'c');
select public.cancel_team_task(pg_temp.id('c'));
select pg_temp.login('m2');
select lives_ok($$ select public.start_team_task(pg_temp.id('d')) $$, 'anterior cancelada libera a seguinte');
select pg_temp.login('lead');
select throws_ok($$ select pg_temp.link('p1', 'c') $$, '22023', null, 'tarefa cancelada não vira anterior');
select pg_temp.login('m1');
select lives_ok($$ select public.start_team_task(pg_temp.id('s1')) $$, 'sem anterior, inicia como antes');

-- "Requer aprovação da entrega" (P1, gestor)
select pg_temp.login('lead');
insert into ids select 'r', public.create_team_task(pg_temp.id('mis1'), 'Tarefa r', null, pg_temp.person('m1'), current_date + 7, true);
select pg_temp.task('q', 'm2');
select pg_temp.link('q', 'r');
select is((select requires_approval from public.team_tasks where id = pg_temp.id('r')), true, 'a marca fica gravada na tarefa');
select pg_temp.login('m1');
select public.start_team_task(pg_temp.id('r'));
select public.deliver_team_task(pg_temp.id('r'));
select pg_temp.login('m2');
select throws_ok($$ select public.start_team_task(pg_temp.id('q')) $$, '22023', null,
  'anterior entregue COM a marca segura a seguinte: a entrega não basta');
select pg_temp.login('lead');
select public.approve_team_task(pg_temp.id('r'));
select pg_temp.login('m2');
select lives_ok($$ select public.start_team_task(pg_temp.id('q')) $$, 'aprovada a anterior, a seguinte inicia');

-- ---------------------------------------------------------------------------------------
-- Desligar
-- ---------------------------------------------------------------------------------------
select pg_temp.login('m1');
select throws_ok($$ select public.remove_team_task_dependency(pg_temp.id('e'), pg_temp.id('p1')) $$, '42501', null,
  'o membro não desliga tarefas alheias');
select pg_temp.login('lead');
select lives_ok($$ select public.remove_team_task_dependency(pg_temp.id('e'), pg_temp.id('p1')) $$, 'o líder desliga');
select is((select count(*)::int from public.team_task_dependencies where task_id = pg_temp.id('e')), 9, 'a ligação sai');
select ok(exists (select 1 from public.team_task_events where task_id = pg_temp.id('e') and event = 'task_dependency_removed'
  and related_task_id = pg_temp.id('p1')), 'e o evento fica na trilha');
select throws_ok($$ select public.remove_team_task_dependency(pg_temp.id('e'), pg_temp.id('p1')) $$, '22023', null,
  'desligar o que não está ligado é erro');

-- ---------------------------------------------------------------------------------------
-- "Começa em" (P3)
-- ---------------------------------------------------------------------------------------
select lives_ok($$ select public.set_team_task_start(pg_temp.id('e'), current_date + 1) $$, 'o líder define o início');
select throws_ok($$ select public.set_team_task_start(pg_temp.id('e'), current_date + 8) $$, '22023', null,
  'o início não passa do prazo');
select throws_ok($$ select public.set_team_task_due(pg_temp.id('e'), current_date) $$, '22023',
  'o prazo não pode vir antes do início', 'o prazo novo não vem antes do início, com mensagem clara');
select lives_ok($$ select public.set_team_task_due(pg_temp.id('e'), current_date + 1) $$, 'o prazo pode cair no dia do início');
select pg_temp.login('m2');
select throws_ok($$ select public.set_team_task_start(pg_temp.id('e'), current_date) $$, '42501', null,
  'o responsável não muda o início de tarefa que não criou');
select pg_temp.login('m1');
select lives_ok($$ select public.set_team_task_start(pg_temp.id('s2'), null) $$, 'o membro limpa o início da que criou para si');

-- Mudar a marca (decisão do gestor): quem pode editar a tarefa, só antes da entrega, com evento
select pg_temp.login('lead');
select lives_ok($$ select public.set_team_task_requires_approval(pg_temp.id('e'), true) $$, 'o líder passa a exigir a aprovação');
select ok(exists (select 1 from public.team_task_events where task_id = pg_temp.id('e') and event = 'task_approval_required'),
  'a mudança fica na trilha');
select throws_ok($$ select public.set_team_task_requires_approval(pg_temp.id('a'), true) $$, '22023', null,
  'depois da entrega a marca não muda');
select pg_temp.login('m2');
select throws_ok($$ select public.set_team_task_requires_approval(pg_temp.id('e'), false) $$, '42501', null,
  'o responsável não muda a marca de tarefa que não criou');
select pg_temp.login('m1');
select lives_ok($$ select public.set_team_task_requires_approval(pg_temp.id('s2'), true) $$, 'o membro muda a marca na que criou para si');

select * from finish();
rollback;
