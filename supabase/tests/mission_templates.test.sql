-- Modelos de missão (#719, ADR 0025): quem cria, em que âncora e para que esferas; quem vê nos dois sentidos (abaixo da
-- âncora vê, acima não); o dono que perde o poder; usar o modelo copia tarefas, datas, dependências e subitens; arquivar;
-- exclusão da conta. Pessoas e árvore fictícias, só nesta transação.
begin;
create extension if not exists pgtap with schema extensions;

select plan(53);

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
select pg_temp.add_unit('state', 'br', 'mg', 'MG');
select pg_temp.add_unit('region', 'mg', 'cen');
select pg_temp.add_unit('team', 'cen', 'eq3');

create temp table unit_ids (slug text primary key, id uuid not null);
insert into unit_ids select slug, id from public.units;
grant select on unit_ids to authenticated;
create function pg_temp.unit(p_slug text) returns uuid language sql stable as $$ select id from unit_ids where slug = p_slug $$;

create temp table people (name text primary key, id uuid not null unique);
insert into people values
  ('nat',   '00000000-0000-0000-0000-000000000440'),  -- gestor nacional (acima da âncora estadual)
  ('est',   '00000000-0000-0000-0000-000000000441'),  -- gestor do estado sp
  ('reg',   '00000000-0000-0000-0000-000000000442'),  -- gestor da região abc
  ('mon',   '00000000-0000-0000-0000-000000000443'),  -- monitor da equipe 1
  ('lead',  '00000000-0000-0000-0000-000000000444'),  -- líder da equipe 1
  ('m1',    '00000000-0000-0000-0000-000000000445'),  -- membro da equipe 1
  ('o1',    '00000000-0000-0000-0000-000000000446'),  -- membro da equipe 2
  ('est2',  '00000000-0000-0000-0000-000000000447'),  -- gestor do estado mg
  ('lead3', '00000000-0000-0000-0000-000000000448'),  -- líder da equipe 3 (mg)
  ('hc',    '00000000-0000-0000-0000-000000000449'),  -- coordenador de casa na região abc
  ('hc2',   '00000000-0000-0000-0000-00000000044a');  -- coordenador de casa na região cen (mg)
insert into auth.users (id, email) select id, name || '.440@exemplo.org' from people;
create function pg_temp.person(p_name text) returns uuid language sql stable as $$ select id from people where name = p_name $$;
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
delete from public.unit_members where profile_id in (select id from people);
insert into public.unit_members (unit_id, profile_id, member_role) values
  (pg_temp.unit('eq1'), pg_temp.person('lead'), 'lead'),
  (pg_temp.unit('eq1'), pg_temp.person('m1'), 'member'),
  (pg_temp.unit('eq2'), pg_temp.person('o1'), 'member'),
  (pg_temp.unit('eq3'), pg_temp.person('lead3'), 'lead');
insert into public.role_assignments (profile_id, role, unit_id) values
  (pg_temp.person('nat'), 'manager', pg_temp.unit('br')),
  (pg_temp.person('est'), 'manager', pg_temp.unit('sp')),
  (pg_temp.person('reg'), 'manager', pg_temp.unit('abc')),
  (pg_temp.person('mon'), 'monitor', pg_temp.unit('eq1')),
  (pg_temp.person('est2'), 'manager', pg_temp.unit('mg'));
insert into public.role_assignments (profile_id, role, unit_id, house_key) values
  (pg_temp.person('hc'), 'house_coordinator', pg_temp.unit('abc'), 'g-' || pg_temp.person('hc')::text),
  (pg_temp.person('hc2'), 'house_coordinator', pg_temp.unit('cen'), 'g-' || pg_temp.person('hc2')::text);

create temp table ids (name text primary key, id uuid not null);
grant select, insert on ids to authenticated;
create function pg_temp.id(p_name text) returns uuid language sql stable as $$ select id from ids where name = p_name $$;
create function pg_temp.sees(p_template text) returns int language sql stable as $$
  select count(*)::int from public.mission_templates where id = pg_temp.id(p_template)
$$;
create function pg_temp.ttask(p_name text, p_template text, p_start int, p_due int) returns void language sql as $$
  insert into ids select p_name, public.add_mission_template_task(pg_temp.id(p_template), 'Tarefa ' || p_name, null, false, p_start, p_due)
$$;
create function pg_temp.mission_task(p_mission text, p_title text) returns public.team_tasks language sql stable security definer as $$
  select * from public.team_tasks where mission_id = pg_temp.id(p_mission) and title = p_title
$$;
create function pg_temp.count_in(p_table text, p_mission text) returns int language plpgsql stable security definer as $$
declare n int;
begin
  execute format('select count(*)::int from public.%I where mission_id = $1', p_table) into n using pg_temp.id(p_mission);
  return n;
end $$;

-- ---------------------------------------------------------------------------------------
-- Superfície
-- ---------------------------------------------------------------------------------------
select is_empty($$
  select t || ' ' || p
  from unnest(array['mission_templates', 'mission_template_spheres', 'mission_template_tasks', 'mission_template_dependencies',
    'mission_template_items']) as t
  cross join unnest(array['INSERT', 'UPDATE', 'DELETE', 'TRUNCATE']) as p
  where has_table_privilege('authenticated', 'public.' || t, p) $$, 'a API não grava direto nos modelos');
select ok(not has_table_privilege('anon', 'public.mission_templates', 'SELECT'), 'anon não lê modelos');
select is((select count(*)::int from pg_proc where pronamespace = 'public'::regnamespace
    and (proname like '%mission_template%' or proname = 'create_team_mission_from_template')
    and has_function_privilege('authenticated', oid, 'execute') and not has_function_privilege('anon', oid, 'execute')), 12,
  'as doze funções dos modelos (com salvar a missão como modelo) são de quem está logado, não de anon');
select ok(not has_function_privilege('authenticated', 'app.lock_own_template(uuid)', 'execute'), 'as travas internas não ficam expostas');

set local role authenticated;

-- ---------------------------------------------------------------------------------------
-- Criar: âncora e esferas
-- ---------------------------------------------------------------------------------------
select pg_temp.login('est');
select lives_ok($$ insert into ids select 't1', public.create_mission_template(pg_temp.unit('sp'), 'Mutirão de limpeza', 'Do começo ao fim',
  array['state', 'regional', 'monitor', 'team']) $$, 'o gestor estadual cria um modelo no estado, para as esferas de baixo');
select lives_ok($$ insert into ids select 't5', public.create_mission_template(pg_temp.unit('sp'), 'Para as casas', null, array['house']) $$,
  'e um para a coordenação de casa');
select throws_ok($$ select public.create_mission_template(pg_temp.unit('sp'), 'Outro modelo', null, array['national']) $$,
  '22023', null, 'o estadual não oferece o modelo ao nacional');
select pg_temp.login('m1');
select throws_ok($$ select public.create_mission_template(pg_temp.unit('eq1'), 'Do membro', null, array[]::text[]) $$,
  '42501', null, 'membro não cria modelo');
select pg_temp.login('lead');
select lives_ok($$ insert into ids select 't2', public.create_mission_template(pg_temp.unit('eq1'), 'Da equipe', null, array['team']) $$,
  'o líder cria modelo para a própria equipe (T5)');
select throws_ok($$ select public.create_mission_template(pg_temp.unit('eq1'), 'Mais longe', null, array['regional']) $$,
  '22023', null, 'o líder não oferece além da equipe');
select throws_ok($$ select public.create_mission_template(pg_temp.unit('eq2'), 'De outra', null, array['team']) $$,
  '42501', null, 'o líder não cria na equipe de outro');
select pg_temp.login('reg');
select lives_ok($$ insert into ids select 't3', public.create_mission_template(pg_temp.unit('abc'), 'Rascunho meu', null, array[]::text[]) $$,
  'o gestor regional cria um "Só eu"');
select lives_ok($$ insert into ids select 't4', public.create_mission_template(pg_temp.unit('abc'), 'Da região', null, array['monitor']) $$,
  'e um compartilhado');

-- ---------------------------------------------------------------------------------------
-- Tarefas, dependências e subitens do modelo
-- ---------------------------------------------------------------------------------------
select pg_temp.login('est');
select lives_ok($$ select pg_temp.ttask('a', 't1', 0, 7), pg_temp.ttask('b', 't1', 0, 5), pg_temp.ttask('c', 't1', 8, 14) $$,
  'o dono acrescenta tarefas com "dia +N"');
select throws_ok($$ select public.add_mission_template_task(pg_temp.id('t1'), 'Ao contrário', null, false, 9, 3) $$,
  '22023', null, 'o início relativo não passa do prazo relativo');
select lives_ok($$ select public.add_mission_template_dependency(pg_temp.id('c'), pg_temp.id('a')),
  public.add_mission_template_dependency(pg_temp.id('c'), pg_temp.id('b')) $$, '"depois de" no modelo');
select throws_ok($$ select public.add_mission_template_dependency(pg_temp.id('a'), pg_temp.id('c')) $$,
  '22023', null, 'sem ciclo no modelo');
select lives_ok($$ select public.add_mission_template_item(pg_temp.id('b'), 'Idade e peso mínimos'),
  public.add_mission_template_item(pg_temp.id('b'), 'Documento com foto'), public.add_mission_template_item(pg_temp.id('c'), 'Cartaz') $$,
  'subitens no modelo');
select throws_ok($$ select public.update_mission_template(gen_random_uuid(), 'Não existe', null, array[]::text[]) $$,
  '42501', 'sem permissão para mexer neste modelo', 'modelo inexistente responde como o de outra pessoa');
select pg_temp.login('lead');
select throws_ok($$ select public.add_mission_template_task(pg_temp.id('t1'), 'Intrusa', null, false, 0, 1) $$,
  '42501', null, 'só o dono edita');

-- ---------------------------------------------------------------------------------------
-- Quem vê: da âncora para baixo, nunca para cima
-- ---------------------------------------------------------------------------------------
select pg_temp.login('reg');
select is(pg_temp.sees('t1'), 1, 'o gestor regional, abaixo da âncora, vê o modelo estadual');
select pg_temp.login('mon');
select is(pg_temp.sees('t1'), 1, 'o monitor abaixo da âncora vê');
select pg_temp.login('lead');
select is(pg_temp.sees('t1'), 1, 'o líder de uma equipe abaixo vê (quem conduz a equipe)');
select is((select count(*)::int from public.mission_template_tasks where template_id = pg_temp.id('t1')), 3, 'e lê as tarefas');
select pg_temp.login('m1');
select is(pg_temp.sees('t1'), 0, 'o membro não vê');
select pg_temp.login('nat');
select is(pg_temp.sees('t1'), 0, 'o gestor nacional, acima da âncora estadual, não vê');
select pg_temp.login('est2');
select is(pg_temp.sees('t1'), 0, 'o gestor de outro estado não vê');
select pg_temp.login('est');
select is(pg_temp.sees('t3'), 0, 'o "Só eu" do regional não aparece para o estadual acima (T10)');
select pg_temp.login('mon');
select is(pg_temp.sees('t3'), 0, 'nem para o monitor abaixo');
select pg_temp.login('reg');
select is(pg_temp.sees('t3'), 1, 'só para o dono');
select pg_temp.login('hc');
select is(pg_temp.sees('t5'), 1, 'a coordenação de casa abaixo da âncora vê pela esfera house');
select is(pg_temp.sees('t4'), 0, 'monitor marcado não alcança o coordenador de casa');
select pg_temp.login('hc2');
select is(pg_temp.sees('t5'), 0, 'o coordenador de casa de outro estado não vê');

-- ---------------------------------------------------------------------------------------
-- Usar o modelo
-- ---------------------------------------------------------------------------------------
select pg_temp.login('lead');
select lives_ok($$ insert into ids select 'mis', public.create_team_mission_from_template(pg_temp.id('t1'), pg_temp.unit('eq1'),
  'Mutirão de março', null, pg_temp.person('lead'), current_date + 1, current_date + 40,
  jsonb_build_array(jsonb_build_object('task', pg_temp.id('a'), 'assignee', pg_temp.person('m1')))) $$,
  'o líder usa o modelo na equipe dele');
select is((select template_id from public.team_missions where id = pg_temp.id('mis')), pg_temp.id('t1'), 'a missão guarda de onde veio');
select is(pg_temp.count_in('team_tasks', 'mis'), 3, 'as três tarefas foram copiadas');
select is((select array[starts_on, due_on] from pg_temp.mission_task('mis', 'Tarefa c')), array[current_date + 9, current_date + 15],
  'as datas vêm do "dia +N" a partir do começo');
select is((select assignee_id from pg_temp.mission_task('mis', 'Tarefa a')), pg_temp.person('m1'), 'o responsável escolhido');
select is((select assignee_id from pg_temp.mission_task('mis', 'Tarefa b')), null::uuid, 'sem escolha, fica para redistribuir');
select is(pg_temp.count_in('team_task_dependencies', 'mis'), 2, 'as dependências foram copiadas');
select is(pg_temp.count_in('team_task_items', 'mis'), 3, 'os subitens também');
insert into ids select 'mis2', public.create_team_mission_from_template(pg_temp.id('t1'), pg_temp.unit('eq1'), 'Mutirão curto', null,
  pg_temp.person('lead'), current_date + 1, current_date + 10);
select is((select array[starts_on, due_on] from pg_temp.mission_task('mis2', 'Tarefa c')), array[current_date + 9, current_date + 10],
  'o "dia +N" que passa do prazo da missão fica no prazo da missão');
select throws_ok($$ select public.create_team_mission_from_template(pg_temp.id('t1'), pg_temp.unit('eq1'), 'Com intruso', null,
  pg_temp.person('lead'), current_date, current_date + 20, jsonb_build_array(jsonb_build_object('task', pg_temp.id('a'), 'assignee', pg_temp.person('o1')))) $$,
  '22023', null, 'o responsável precisa ser da equipe');
select throws_ok($$ select public.create_team_mission_from_template(pg_temp.id('t1'), pg_temp.unit('eq1'), 'Data torta', null,
  pg_temp.person('lead'), current_date, current_date + 20, jsonb_build_array(jsonb_build_object('task', pg_temp.id('a'), 'due', 'amanhã'))) $$,
  '22023', null, 'data inválida na escolha é recusa conhecida');
select pg_temp.login('est');
select throws_ok($$ select public.create_team_mission_from_template(pg_temp.id('t1'), pg_temp.unit('eq3'), 'Em outro estado', null,
  pg_temp.person('lead3'), current_date, current_date + 20) $$, '42501', null, 'o modelo não vale fora da âncora');
select pg_temp.login('lead3');
select throws_ok($$ select public.create_team_mission_from_template(pg_temp.id('t1'), pg_temp.unit('eq3'), 'Sem ver', null,
  pg_temp.person('lead3'), current_date, current_date + 20) $$, '42501', null, 'quem não vê o modelo não usa');

-- ---------------------------------------------------------------------------------------
-- O dono perde o poder; arquivar
-- ---------------------------------------------------------------------------------------
reset role;
update public.role_assignments set revoked_at = now() where profile_id = pg_temp.person('est');
set local role authenticated;
select pg_temp.login('est');
select throws_ok($$ select public.update_mission_template(pg_temp.id('t1'), 'Mudado', null, array['team']) $$,
  '42501', null, 'o dono que perdeu o poder na âncora não edita');
select pg_temp.login('reg');
select is(pg_temp.sees('t1'), 1, 'o compartilhado continua valendo para os outros (T8)');
select pg_temp.login('nat');
select throws_ok($$ select public.archive_mission_template(pg_temp.id('t3')) $$, '42501', null, 'o "Só eu" de outro ninguém arquiva');
select lives_ok($$ select public.archive_mission_template(pg_temp.id('t1')) $$, 'a coordenação acima arquiva o compartilhado');
select pg_temp.login('reg');
select is(pg_temp.sees('t1'), 0, 'arquivado sai da lista de quem usa');

-- ---------------------------------------------------------------------------------------
-- Exclusão da conta
-- ---------------------------------------------------------------------------------------
reset role;
delete from auth.users where id = pg_temp.person('reg');
select is((select count(*)::int from public.mission_templates where id = pg_temp.id('t3')), 0, 'o "Só eu" sai com a conta');
select is((select owner_id from public.mission_templates where id = pg_temp.id('t4')), null::uuid, 'o compartilhado fica, sem o autor');

select * from finish();
rollback;
