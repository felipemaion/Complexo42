-- Linha do tempo da equipe (#433, ADR 0019 §4 e §7). Dados fictícios.
begin;
create extension if not exists pgtap with schema extensions;

select plan(21);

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
  ('tech',    '00000000-0000-0000-0000-000000000439'),
  ('m3',      '00000000-0000-0000-0000-00000000043a');  -- admin técnico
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
delete from public.unit_members where profile_id in (select id from people);
insert into public.unit_members (unit_id, profile_id, member_role) values
  (pg_temp.unit('eq1'), pg_temp.person('lead'), 'lead'),
  (pg_temp.unit('eq1'), pg_temp.person('m1'), 'member'),
  (pg_temp.unit('eq1'), pg_temp.person('m2'), 'member'),
  (pg_temp.unit('eq1'), pg_temp.person('m3'), 'member'),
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
grant all on ids to authenticated;
create function pg_temp.id(p_name text) returns uuid language sql stable as $$ select id from ids where name = p_name $$;
-- m1 inicia e recusa; a tarefa vai para m2, que inicia e é tirado da equipe; m3 só assiste.
set local role authenticated;
select pg_temp.login('lead');
insert into ids select 'mis', public.create_team_mission(pg_temp.unit('eq1'), 'Missão', null, pg_temp.person('lead'), current_date + 30);
insert into ids select 'mis2', public.create_team_mission(pg_temp.unit('eq1'), 'Outra', null, pg_temp.person('lead'), current_date + 30);
insert into ids select 'task', public.create_team_task(pg_temp.id('mis'), 'Tarefa', null, pg_temp.person('m1'), current_date + 3);
select public.set_team_task_due(pg_temp.id('task'), current_date + 5);
select pg_temp.login('m1');
select public.start_team_task(pg_temp.id('task'));
select public.refuse_team_task(pg_temp.id('task'), 'no_time');
select pg_temp.login('lead');
select public.reassign_team_task(pg_temp.id('task'), pg_temp.person('m2'));
select pg_temp.login('m2');
select public.start_team_task(pg_temp.id('task'));
select pg_temp.login('mon');
select public.remove_team_member(pg_temp.unit('eq1'), pg_temp.person('m2'));

select ok(not has_function_privilege('anon', 'public.team_timeline(uuid, uuid, bigint, integer)', 'execute'), 'anon não executa team_timeline');
select ok((select prosecdef and proconfig @> array['search_path=""'] from pg_proc where oid = 'public.team_timeline(uuid, uuid, bigint, integer)'::regprocedure),
  'team_timeline é security definer com search_path vazio');
select pg_temp.login('m3');
select is((select count(*)::int from public.team_timeline(pg_temp.unit('eq1'))), 10, 'o membro comum vê todos os acontecimentos');
select is((select count(*)::int from public.team_timeline(pg_temp.unit('eq1')) where subject_id is not null or subject_name_enc is not null), 0,
  'o membro comum não recebe o alvo de ninguém');
select is((select count(*)::int from public.team_timeline(pg_temp.unit('eq1')) where event in ('task_refused', 'task_unassigned') or refusal_reason is not null), 0,
  'o membro comum não vê recusa, saída nem motivo');
select results_eq(
  $$ select event, actor_id, actor_name_enc, old_due_on, new_due_on, count(*)::int from public.team_timeline(pg_temp.unit('eq1')) where event = 'task_released' group by 1, 2, 3, 4, 5 $$,
  $$ values ('task_released', null::uuid, null::text, null::date, null::date, 2) $$,
  'recusa e saída são o mesmo evento, indistinguíveis');
select is((select count(*)::int from public.team_timeline(pg_temp.unit('eq1')) where actor_id in (pg_temp.person('m1'), pg_temp.person('m2'))), 0,
  'quem foi responsável não aparece nem como ator');
select ok(exists (select 1 from public.team_timeline(pg_temp.unit('eq1')) where event = 'task_due_changed' and old_due_on = current_date + 3 and new_due_on = current_date + 5),
  'mudança de prazo mostra o antigo e o novo');

select pg_temp.login('m1');
select ok(not app.can_run_team(pg_temp.unit('eq1')), 'quem recusou aqui é um membro comum');
select results_eq(
  $$ select refusal_reason, subject_id, actor_id from public.team_timeline(pg_temp.unit('eq1')) where event = 'task_refused' $$,
  $$ values ('no_time', pg_temp.person('m1'), pg_temp.person('m1')) $$,
  'quem recusou vê a própria recusa, com o motivo');
select is((select count(*)::int from public.team_timeline(pg_temp.unit('eq1')) where event = 'task_released' and actor_id is null and subject_id is null), 1,
  'e não vê de quem foi a outra saída');

select pg_temp.login('lead');
select results_eq(
  $$ select event, subject_id, refusal_reason from public.team_timeline(pg_temp.unit('eq1')) where event in ('task_refused', 'task_unassigned') order by id $$,
  $$ values ('task_refused', pg_temp.person('m1'), 'no_time'), ('task_unassigned', pg_temp.person('m2'), null) $$,
  'o líder vê o detalhe');
select pg_temp.login('mon');
select ok((select bool_and(actor_name_enc is not null) from public.team_timeline(pg_temp.unit('eq1'))), 'a coordenação recebe o nome cifrado de quem fez');
select is((select count(*)::int from public.team_timeline(pg_temp.unit('eq1'), pg_temp.id('mis2'))), 1, 'filtro por missão');
select results_eq(
  $$ select id from public.team_timeline(pg_temp.unit('eq1'), null, (select min(id) from public.team_timeline(pg_temp.unit('eq1'), null, null, 4)), 4) $$,
  $$ select id from public.team_timeline(pg_temp.unit('eq1')) order by id desc offset 4 limit 4 $$,
  'paginada por id, do mais novo para o mais antigo');

select pg_temp.login('m2');
select is_empty($$ select 1 from public.team_timeline(pg_temp.unit('eq1')) $$, 'ex-membro NÃO lê');
select pg_temp.login('lead2');
select is_empty($$ select 1 from public.team_timeline(pg_temp.unit('eq1')) $$, 'líder de outra equipe NÃO lê');
select is_empty($$ select 1 from public.team_timeline(pg_temp.unit('eq2'), pg_temp.id('mis')) $$, 'missão de outra equipe não vaza pelo filtro');
select pg_temp.login('spk');
select is_empty($$ select 1 from public.team_timeline(pg_temp.unit('eq1')) $$, 'porta-voz NÃO lê');
select pg_temp.login('hc');
select is_empty($$ select 1 from public.team_timeline(pg_temp.unit('eq1')) $$, 'coordenador de casa NÃO lê');
select pg_temp.login('tech');
select is_empty($$ select 1 from public.team_timeline(pg_temp.unit('eq1')) $$, 'admin técnico NÃO lê');

select * from finish();
rollback;
