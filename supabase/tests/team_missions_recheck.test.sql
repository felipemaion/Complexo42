-- Missões de equipe (#430): permissão depois das travas e revogação de papel. Dados fictícios.
begin;
create extension if not exists pgtap with schema extensions;

select plan(13);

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
  ('hc',      '00000000-0000-0000-0000-000000000438'),  -- coordenador de casa na região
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
values (pg_temp.person('hc'), 'house_coordinator', pg_temp.unit('abc'), 'g-' || pg_temp.person('m1')::text);

-- Cenário: o líder tem uma missão, uma tarefa entregue por m1 e uma sua a fazer.
create temp table ids (name text primary key, id uuid not null);
grant all on ids to authenticated;
create function pg_temp.id(p_name text) returns uuid language sql stable as $$ select id from ids where name = p_name $$;
create function pg_temp.owner(p_name text) returns uuid language sql stable security definer as $$
  select owner_id from public.team_missions where id = pg_temp.id(p_name) $$;
set local role authenticated;
select pg_temp.login('lead');
insert into ids select 'mis', public.create_team_mission(pg_temp.unit('eq1'), 'Missão', null, pg_temp.person('lead'), current_date + 30);
insert into ids select 'done', public.create_team_task(pg_temp.id('mis'), 'Entregue', null, pg_temp.person('m1'), current_date + 3);
insert into ids select 'own', public.create_team_task(pg_temp.id('mis'), 'Do membro', null, pg_temp.person('m2'), current_date + 3);
select pg_temp.login('m1');
select public.start_team_task(pg_temp.id('done'));
select public.deliver_team_task(pg_temp.id('done'));

-- Coordenador que não é membro: ao deixar de coordenar, a missão fica sem responsável (ADR 0019 §5).
select pg_temp.login('nat');
insert into ids select 'mis_nat', public.create_team_mission(pg_temp.unit('eq1'), 'Do gestor', null, pg_temp.person('nat'), current_date + 30);
insert into ids select 'mis_mon', public.create_team_mission(pg_temp.unit('eq1'), 'Do coordenador', null, pg_temp.person('mon'), current_date + 30);
reset role;
insert into public.role_assignments (profile_id, role, unit_id) values
  (pg_temp.person('mon'), 'monitor', pg_temp.unit('abc')), (pg_temp.person('lead'), 'monitor', pg_temp.unit('eq1'));
update public.role_assignments set revoked_at = now() where profile_id = pg_temp.person('mon') and unit_id = pg_temp.unit('eq1');
select is(pg_temp.owner('mis_mon'), pg_temp.person('mon'), 'com outro papel que cobre a equipe, continua responsável');
update public.role_assignments set revoked_at = now() where profile_id = pg_temp.person('mon') and unit_id = pg_temp.unit('abc');
select is(pg_temp.owner('mis_mon'), null, 'sem papel e sem ser membro, a missão fica sem responsável');
select is(pg_temp.owner('mis_nat'), pg_temp.person('nat'), 'a revogação de um não mexe na missão de outro');
select is(
  (select count(*)::int from public.team_task_events where mission_id = pg_temp.id('mis_mon') and event = 'mission_owner_changed' and subject_id is null),
  1, 'a saída do responsável fica na trilha');
update public.role_assignments set revoked_at = now() where profile_id = pg_temp.person('lead') and unit_id = pg_temp.unit('eq1');
select is(pg_temp.owner('mis'), pg_temp.person('lead'), 'quem é membro continua responsável sem o papel');

-- A permissão é conferida DEPOIS da trava da equipe. Sem concorrência real: a trava é trocada, só nesta transação, por
-- uma que antes aplica o que a coordenação teria confirmado enquanto a chamada esperava.
create or replace function app.lock_active_team(p_team uuid) returns void language plpgsql security definer set search_path = '' as $$
begin
  update public.unit_members set member_role = 'member' where unit_id = p_team and profile_id = (select auth.uid()) and left_at is null;
  perform 1 from public.units as u where u.id = p_team and u.status = 'active' for share;
end;
$$;
set local role authenticated;
select pg_temp.login('lead');
select throws_ok($$ select public.create_team_mission(pg_temp.unit('eq1'), 'Nova', null, pg_temp.person('lead'), current_date) $$,
  '42501', null, 'ex-líder enquanto esperava: NÃO cria missão');
select throws_ok($$ select public.update_team_mission(pg_temp.id('mis'), 'Outra', null, null, current_date) $$,
  '42501', null, 'ex-líder enquanto esperava: NÃO edita missão');
select throws_ok($$ select public.create_team_task(pg_temp.id('mis'), 'Para outro', null, pg_temp.person('m1'), current_date) $$,
  '42501', null, 'ex-líder enquanto esperava: NÃO distribui tarefa');
select throws_ok($$ select public.approve_team_task(pg_temp.id('done')) $$,
  '42501', null, 'ex-líder enquanto esperava: NÃO aprova');
select throws_ok($$ select public.reassign_team_task(pg_temp.id('own'), pg_temp.person('m1')) $$,
  '42501', null, 'ex-líder enquanto esperava: NÃO reatribui');
reset role;
create or replace function app.lock_active_team(p_team uuid) returns void language plpgsql security definer set search_path = '' as $$
begin
  update public.unit_members set left_at = now() where unit_id = p_team and profile_id = (select auth.uid()) and left_at is null;
  perform 1 from public.units as u where u.id = p_team and u.status = 'active' for share;
end;
$$;
set local role authenticated;
select pg_temp.login('m2');
select throws_ok($$ select public.create_team_task(pg_temp.id('mis'), 'Para mim', null, pg_temp.person('m2'), current_date) $$,
  '42501', null, 'removido enquanto esperava: NÃO cria tarefa');
select throws_ok($$ select public.start_team_task(pg_temp.id('own')) $$,
  '42501', null, 'removido enquanto esperava: NÃO inicia');
reset role;
select is((select count(*)::int from public.team_missions where unit_id = pg_temp.unit('eq1')), 3, 'nada foi criado');

select * from finish();
rollback;
