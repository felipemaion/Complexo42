-- Medalha automática da atividade (#704, ADR 0021 §9): quem publica escolhe entre as que já pode conceder; o sistema a
-- concede em nome de quem publicou, se ainda puder concedê-la na hora da aprovação; nunca a quem publicou. Pessoas fictícias, só nesta transação.
begin;
create extension if not exists pgtap with schema extensions;

select plan(17);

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
  ('wait',  '00000000-0000-0000-0000-00000005270a', null,      'reg_a');  -- na espera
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
select p.id, 'manager', u.id from (values ('sp', 'sp'), ('mg', 'mg'), ('nat', 'br')) as v (person, unit)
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

update public.profiles set profile_completed_at = now() where id in (select id from people);
insert into public.badges (scope_unit_id, name, description, rule_type)
select pg_temp.ref(u), n, '', 'manual' from (values ('br', 'Presença'), ('mg', 'Mineira')) as v (u, n);
insert into refs select 'medalha', id from public.badges where name = 'Presença';
insert into refs select 'mineira', id from public.badges where name = 'Mineira';
create function pg_temp.publish_with(p_key text, p_unit text, p_badge text) returns void language sql as $$
  insert into refs values (p_key, public.create_activity(pg_temp.ref(p_unit), null, null, 'Ler o capítulo', '', current_date + 7, pg_temp.ref(p_badge)))
$$;
create function pg_temp.medals(p_name text) returns int language sql stable security definer as $$
  select count(*)::int from public.profile_badges where profile_id = pg_temp.person(p_name)
$$;

select pg_temp.act_as('sp');
select throws_ok($$ select pg_temp.publish_with('x', 'sp', 'mineira') $$, '42501', null, 'medalha que não pode conceder → negado');
select is((select string_agg(name, ',') from public.activity_badge_options()), null, 'o estado não concede a nacional: nada a oferecer');
reset role;
select pg_temp.act_as('nat');
select is((select string_agg(name, ',' order by name) from public.activity_badge_options()), 'Mineira,Presença', 'só as que já pode conceder');
select throws_ok($$ select pg_temp.publish_with('x', 'br', 'mineira') $$, '22023', null, 'a medalha precisa valer para quem recebe');
select lives_ok($$ select pg_temp.publish_with('com', 'br', 'medalha') $$, 'publica com medalha');
reset role;
select pg_temp.act_as('lider');
select lives_ok($$ select public.create_activity(pg_temp.ref('reg_a'), 'atenas', null, 'Sem medalha', '', current_date + 7) $$, 'publicar sem medalha segue igual');

reset role;
select pg_temp.act_as('ana');
select public.start_activity(pg_temp.ref('com'));
select public.deliver_activity(pg_temp.ref('com'));
select is(pg_temp.medals('ana'), 0, 'entregar ainda não dá medalha');
reset role;
select pg_temp.act_as('nat');
select lives_ok($$ select public.approve_activity_response(pg_temp.ref('com'), pg_temp.person('ana')) $$, 'aprova');
select is(pg_temp.medals('ana'), 1, 'a aprovação concede a medalha');

-- Quem publicou não recebe, mesmo aprovado por outra pessoa (direto na linha: a regra testada é a do gatilho).
select public.start_activity(pg_temp.ref('com'));
select public.deliver_activity(pg_temp.ref('com'));
reset role;
select set_config('request.jwt.claims', json_build_object('sub', pg_temp.person('lider'), 'role', 'authenticated')::text, true);
update public.activity_responses set status = 'approved', approved_at = now(), approved_by = pg_temp.person('lider')
where activity_id = pg_temp.ref('com') and profile_id = pg_temp.person('nat');
select is(pg_temp.medals('nat'), 0, 'nunca para quem publicou');
select is((select count(*)::int from public.audit_log where event = 'badge_granted' and target_id = pg_temp.person('ana')
  and actor_id = pg_temp.person('nat')), 1, 'auditoria em nome de quem aprovou');

-- O líder de casa aprova: a medalha sai, concedida por quem publicou.
insert into public.badges (scope_unit_id, name, description, rule_type) values (pg_temp.ref('br'), 'Outra', '', 'manual');
insert into refs select 'outra', id from public.badges where name = 'Outra';
select pg_temp.act_as('nat');
select pg_temp.publish_with('pelo_lider', 'br', 'outra');
reset role;
select pg_temp.act_as('ana');
select public.start_activity(pg_temp.ref('pelo_lider'));
select public.deliver_activity(pg_temp.ref('pelo_lider'));
reset role;
select pg_temp.act_as('lider');
select lives_ok($$ select public.approve_activity_response(pg_temp.ref('pelo_lider'), pg_temp.person('ana')) $$, 'o líder aprova');
reset role;
select is((select count(*)::int from public.profile_badges where profile_id = pg_temp.person('ana') and badge_id = pg_temp.ref('outra')
  and awarded_by = pg_temp.person('nat')), 1, 'a medalha sai, concedida por quem publicou');
select is((select actor_id from public.audit_log where event = 'badge_granted' and target_id = pg_temp.person('ana') order by id desc limit 1),
  pg_temp.person('lider'), 'com quem aprovou na auditoria');

-- Quem publicou perdeu o papel antes da aprovação: aprova sem medalha, e a auditoria diz por quê.
insert into public.badges (scope_unit_id, name, description, rule_type) values (pg_temp.ref('sp'), 'Paulista', '', 'manual');
insert into refs select 'paulista', id from public.badges where name = 'Paulista';
select pg_temp.act_as('sp');
select pg_temp.publish_with('estadual', 'sp', 'paulista');
reset role;
select pg_temp.act_as('ana');
select public.start_activity(pg_temp.ref('estadual'));
select public.deliver_activity(pg_temp.ref('estadual'));
reset role;
update public.role_assignments set revoked_at = now() where profile_id = pg_temp.person('sp');
select pg_temp.act_as('nat');
select lives_ok($$ select public.approve_activity_response(pg_temp.ref('estadual'), pg_temp.person('ana')) $$, 'a resposta é aprovada');
reset role;
select is((select count(*)::int from public.profile_badges where profile_id = pg_temp.person('ana') and badge_id = pg_temp.ref('paulista')), 0,
  'sem medalha');
select is((select actor_id::text || ':' || reason from public.audit_log where event = 'badge_not_granted' and target_id = pg_temp.person('ana')),
  pg_temp.person('nat')::text || ':publisher_cannot_grant', 'com o motivo na auditoria');

select * from finish();
rollback;
