-- Quadro de nomes da equipe (#431, ADR 0019 §7). Dados fictícios.
begin;
create extension if not exists pgtap with schema extensions;

select plan(12);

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

-- Saiu da equipe, mas ainda é citado numa tarefa entregue; um citado bloqueado não aparece.
insert into public.team_missions (id, unit_id, title, owner_id, due_on) values
  ('00000000-0000-0000-0000-0000000004f1', pg_temp.unit('eq1'), 'Missão', pg_temp.person('lead'), current_date);
insert into public.team_tasks (mission_id, unit_id, title, assignee_id, assigned_by, due_on, status) values
  ('00000000-0000-0000-0000-0000000004f1', pg_temp.unit('eq1'), 'Entregue', pg_temp.person('m2'), pg_temp.person('mon'), current_date, 'delivered');
update public.unit_members set left_at = now() where profile_id = pg_temp.person('m2') and left_at is null;

select ok(not has_function_privilege('anon', 'public.team_roster(uuid)', 'execute'), 'anon não executa team_roster');
select ok((select prosecdef and proconfig @> array['search_path=""'] from pg_proc where oid = 'public.team_roster(uuid)'::regprocedure),
  'team_roster é security definer com search_path vazio');
create function pg_temp.roster() returns setof text language sql as $$
  select p.name || ':' || r.is_lead || ':' || r.is_member
  from public.team_roster(pg_temp.unit('eq1')) as r join people as p on p.id = r.profile_id order by 1
$$;
set local role authenticated;
select pg_temp.login('m1');
select results_eq($$ select pg_temp.roster() $$,
  array['lead:true:true', 'm1:false:true', 'm2:false:false', 'mon:false:false'],
  'o membro vê membros e quem aparece nas tarefas e missões, e nada mais');
select pg_temp.login('mon');
select is((select count(*)::int from public.team_roster(pg_temp.unit('eq1'))), 4, 'a coordenação vê o mesmo quadro');
select pg_temp.login('m2');
select is_empty($$ select pg_temp.roster() $$, 'ex-membro NÃO lê o quadro');
select pg_temp.login('lead2');
select is_empty($$ select pg_temp.roster() $$, 'líder de outra equipe NÃO lê');
select pg_temp.login('spk');
select is_empty($$ select pg_temp.roster() $$, 'porta-voz NÃO lê');
select pg_temp.login('hc');
select is_empty($$ select pg_temp.roster() $$, 'coordenador de casa NÃO lê');
select pg_temp.login('tech');
select is_empty($$ select pg_temp.roster() $$, 'admin técnico NÃO lê');
reset role;
update public.profiles set access_status = 'blocked' where id = pg_temp.person('mon');
set local role authenticated;
select pg_temp.login('m1');
select ok(not exists (select 1 from pg_temp.roster() as r(x) where x like 'mon:%'), 'quem não está ativo some do quadro');
select pg_temp.login('mon');
select is_empty($$ select pg_temp.roster() $$, 'quem foi bloqueado NÃO lê');
reset role;
select is(
  (select array_agg(a order by a) from unnest((select proargnames from pg_proc where oid = 'public.team_roster(uuid)'::regprocedure)) as a),
  array['display_name_enc', 'is_lead', 'is_member', 'p_team', 'profile_id'],
  'a função só devolve id, nome cifrado e as duas marcas'
);

select * from finish();
rollback;
