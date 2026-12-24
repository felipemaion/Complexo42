-- O coordenador regional publica, cuida e aprova só na própria região (#704, ADR 0021 §2).
-- Pessoas fictícias, só nesta transação.
begin;
create extension if not exists pgtap with schema extensions;

select plan(18);

truncate public.badge_images, public.profile_badges, public.badges, public.news_reads, public.news, public.questionnaire_data_grants,
  public.role_assignments, public.unit_members, public.contact_requests, public.team_swap_requests, public.series_events, public.series_trail_items, public.series_trail_links, public.series_trail_videos, public.house_members, public.mission_template_items, public.mission_template_dependencies, public.mission_template_tasks, public.mission_template_spheres, public.mission_templates, public.team_task_items, public.team_task_dependencies, public.team_tasks,
  public.team_missions, public.unit_coverage, public.profile_region_overrides, public.relocation_requests, public.activity_link_checks, public.activity_response_links, public.activity_courses, public.activity_responses, public.activities, public.units;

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
  ('ana',   '00000000-0000-0000-0000-000000052701', 'atenas',  'reg_a'),
  ('bia',   '00000000-0000-0000-0000-000000052702', 'esparta', 'team_a'), -- outra casa, numa equipe de reg_a
  ('caio',  '00000000-0000-0000-0000-000000052703', 'atenas',  'reg_b'),  -- outra região
  ('davi',  '00000000-0000-0000-0000-000000052704', 'atenas',  'reg_m'),  -- outro estado
  ('eva',   '00000000-0000-0000-0000-000000052705', 'atenas',  null),     -- sem região
  ('lider', '00000000-0000-0000-0000-000000052706', 'atenas',  'reg_a'),  -- líder de Atenas em reg_a
  ('sp',    '00000000-0000-0000-0000-000000052707', 'esparta', 'sp'),     -- gestão de SP
  ('mg',    '00000000-0000-0000-0000-000000052708', 'esparta', 'mg'),     -- gestão de MG
  ('nat',   '00000000-0000-0000-0000-000000052709', 'esparta', null),     -- gestão da raiz
  ('wait',  '00000000-0000-0000-0000-00000005270a', null,      'reg_a'),  -- na espera
  ('ra',    '00000000-0000-0000-0000-00000005270b', 'esparta', 'reg_a'),  -- gestão de reg_a
  ('rb',    '00000000-0000-0000-0000-00000005270c', 'esparta', 'reg_b');  -- gestão de reg_b
grant select on people to authenticated;

insert into auth.users (id, email) select id, name || '527@exemplo.org' from people;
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
select p.id, 'manager', u.id from (values ('sp', 'sp'), ('mg', 'mg'), ('nat', 'br'), ('ra', 'reg_a'), ('rb', 'reg_b')) as v (person, unit)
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
create function pg_temp.seen() returns text language sql stable as $$
  select coalesce(string_agg(r.key, ',' order by r.key), '') from public.activities as a join refs as r on r.val = a.id
$$;

select pg_temp.act_as('ra');
select lives_ok($$ select pg_temp.publish('regional', 'reg_a') $$, 'o gestor da região publica na própria região');
select throws_ok($$ select pg_temp.publish('x', 'reg_b') $$, '42501', null, 'outra região → negado');
select throws_ok($$ select pg_temp.publish('x', 'reg_m') $$, '42501', null, 'região de outro estado → negado');
select throws_ok($$ select pg_temp.publish('x', 'sp') $$, '42501', null, 'o regional não publica no estado');
select is((select string_agg(origin, ',') from public.activity_targets()), 'region', 'o destino oferecido é a própria região');
select is(public.activity_staff(), true, 'o regional entra nas telas de quem publica');
select lives_ok($$ select public.set_activity_due(pg_temp.ref('regional'), current_date + 9) $$, 'edita o prazo');

reset role;
select pg_temp.act_as('ana');
select is((select string_agg(origin, ',') from public.my_activities()), 'region', 'quem é da região recebe, com a origem regional');
select lives_ok($$ select public.start_activity(pg_temp.ref('regional')); select public.deliver_activity(pg_temp.ref('regional')) $$, 'e entrega');
select is((select jsonb_path_query_first(public.export_own_data()::jsonb, '$.**.origin') #>> '{}'), 'region', 'a exportação diz que é regional');

reset role;
select pg_temp.act_as('caio');
select is((select count(*)::int from public.my_activities()), 0, 'quem é de outra região não recebe');
select throws_ok($$ select public.start_activity(pg_temp.ref('regional')) $$, '42501', null, 'nem inicia');

reset role;
select pg_temp.act_as('sp');
select throws_ok($$ select public.close_activity(pg_temp.ref('regional')) $$, '42501', null, 'o estado não encerra a regional');
select throws_ok($$ select public.approve_activity_response(pg_temp.ref('regional'), pg_temp.person('ana')) $$, '42501', null, 'nem aprova');

reset role;
select pg_temp.act_as('rb');
select throws_ok($$ select public.approve_activity_response(pg_temp.ref('regional'), pg_temp.person('ana')) $$, '42501', null, 'gestor de outra região não aprova');
select throws_ok($$ select public.close_activity(pg_temp.ref('regional')) $$, '42501', null, 'nem encerra');

reset role;
select pg_temp.act_as('ra');
select lives_ok($$ select public.approve_activity_response(pg_temp.ref('regional'), pg_temp.person('ana')) $$, 'o gestor da região aprova');
select lives_ok($$ select public.close_activity(pg_temp.ref('regional')) $$, 'e encerra');

select * from finish();
rollback;
