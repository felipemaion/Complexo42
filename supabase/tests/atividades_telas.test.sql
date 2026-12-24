-- Leituras das telas de atividades (#527, parte 2): o que cada um vê e o que não vaza. Pessoas fictícias.
begin;
create extension if not exists pgtap with schema extensions;

select plan(19);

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
select pg_temp.add_unit('region', 'sp', 'reg_a');
select pg_temp.add_unit('region', 'sp', 'reg_b');

create temp table people (name text primary key, id uuid not null unique, house text, unit text);
insert into people values
  ('ana',   '00000000-0000-0000-0000-000000052711', 'atenas',  'reg_a'),
  ('bia',   '00000000-0000-0000-0000-000000052712', 'esparta', 'reg_a'),
  ('caio',  '00000000-0000-0000-0000-000000052713', 'atenas',  'reg_b'),
  ('lider', '00000000-0000-0000-0000-000000052716', 'atenas',  'reg_a'),
  ('sp',    '00000000-0000-0000-0000-000000052717', 'esparta', 'sp'),
  ('nat',   '00000000-0000-0000-0000-000000052719', 'esparta', null);
grant select on people to authenticated;

insert into auth.users (id, email) select id, name || '5272@exemplo.org' from people;
insert into public.profiles (id, display_name_enc, municipality_code, consent_version)
select id, 'v1.AAAAAAAAAAAAAAAA.' || rpad(name, 22, 'x'), 3550308, 'v1' from people;
update public.profiles set access_status = 'active', status = 'active' where id in (select id from people);
insert into public.consent_acceptances (user_id, version) select id, app.current_consent_version() from people;
insert into public.house_members (profile_id, house_key, join_method, joined_at, accepted_at)
select id, house, 'self', now() - interval '8 days', now() - interval '8 days' from people;
delete from public.unit_members;
insert into public.unit_members (unit_id, profile_id)
select u.id, p.id from people as p join public.units as u on u.slug = p.unit;
insert into public.role_assignments (profile_id, role, unit_id)
select p.id, 'manager', u.id from (values ('sp', 'sp'), ('nat', 'br')) as v (person, unit)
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

select pg_temp.act_as('nat');
insert into refs values ('nacional', public.create_activity(pg_temp.ref('br'), null, null, 'Da Nacional', '', current_date + 9));
select pg_temp.act_as('lider');
insert into refs values ('casa', public.create_activity(pg_temp.ref('reg_a'), 'atenas', null, 'Da casa', '', current_date + 2));

select is((select string_agg(origin, ',' order by origin) from public.activity_targets()), 'house', 'o líder publica só na casa dele');
select is((select count(*)::int from public.activity_house_people(pg_temp.ref('reg_a'), 'atenas')), 2, 'da casa e da região: ana e o líder');
select is((select count(*)::int from public.activity_house_people(pg_temp.ref('reg_a'), 'esparta')), 0, 'outra casa: ninguém');
select pg_temp.act_as('sp');
select is((select string_agg(origin, ',' order by origin) from public.activity_targets()), 'state', 'o gestor do estado publica no estado');
select is((select count(*)::int from public.activity_house_people(pg_temp.ref('reg_a'), 'atenas')), 0, 'quem não publica na casa não lista as pessoas');

select pg_temp.act_as('ana');
select is((select string_agg(title, ',' order by due_on) from public.my_activities()), 'Da casa,Da Nacional', 'ana vê as duas, por prazo');
select is((select count(*)::int from public.activity_targets()), 0, 'membro comum não publica');
select is((select count(*)::int from public.managed_activities()), 0, 'membro comum não cuida de nenhuma');
select public.start_activity(pg_temp.ref('nacional')), public.deliver_activity(pg_temp.ref('nacional'));
select is((select response_status from public.my_activities() where origin = 'national'), 'delivered', 'a própria resposta vem junto');

select pg_temp.act_as('bia');
select is((select string_agg(title, ',') from public.my_activities()), 'Da Nacional', 'outra casa só vê a da Nacional');
select is((select count(*)::int from public.activity_queue(pg_temp.ref('nacional'))), 0, 'colega não vê a fila');

-- O líder de casa aprova a resposta de quem é da casa dele, mesmo numa atividade da Nacional (ADR 0021, pergunta 3).
select pg_temp.act_as('lider');
select results_eq($$ select title, delivered, can_manage from public.managed_activities() order by title collate "C" $$,
  $$ values ('Da Nacional', 1, false), ('Da casa', 0, true) $$, 'cuida da própria e vê a entrega a aprovar');
select results_eq($$ select status, can_approve, can_return from public.activity_queue(pg_temp.ref('nacional')) $$,
  $$ values ('delivered', true, true) $$, 'a fila traz o que dá para fazer');

-- Depois de devolver, a atividade continua na lista de quem aprova.
select public.return_activity_response(pg_temp.ref('nacional'), pg_temp.person('ana'));
select is((select count(*)::int from public.managed_activities(pg_temp.ref('nacional'))), 1, 'a tela não some depois de devolver');
select pg_temp.act_as('ana');
select public.deliver_activity(pg_temp.ref('nacional'));
select pg_temp.act_as('nat');
select public.close_activity(pg_temp.ref('nacional'));
select results_eq($$ select can_approve, can_return from public.activity_queue(pg_temp.ref('nacional')) $$,
  $$ values (true, false) $$, 'encerrada: aprova, não devolve');
select public.cancel_activity(pg_temp.ref('nacional'));
select results_eq($$ select can_approve, can_return from public.activity_queue(pg_temp.ref('nacional')) $$,
  $$ values (false, false) $$, 'cancelada: nem aprova nem devolve');
select pg_temp.act_as('ana');
select is((select string_agg(title, ',') from public.my_activities()), 'Da casa', 'a cancelada sai da lista');
select pg_temp.act_as('caio');
select is((select count(*)::int from public.my_activities()), 0, 'outra região, depois do cancelamento: nada');

-- A própria entrega não é "para aprovar": ninguém aprova a si mesmo.
select pg_temp.act_as('lider');
select public.start_activity(pg_temp.ref('casa'));
select public.deliver_activity(pg_temp.ref('casa'));
select is((select delivered from public.managed_activities(pg_temp.ref('casa'))), 0, 'a contagem só traz o que a pessoa pode aprovar');

select * from finish();
rollback;
