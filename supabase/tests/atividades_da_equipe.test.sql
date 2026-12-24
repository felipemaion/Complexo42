-- O coordenador da equipe vê as atividades dos membros atuais, com a casa de origem (#704, ADR 0021 §7).
-- Pessoas fictícias, só nesta transação.
begin;
create extension if not exists pgtap with schema extensions;

select plan(12);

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
  ('lu',    '00000000-0000-0000-0000-00000005270b', 'esparta', 'team_a'), -- líder da equipe
  ('cris',  '00000000-0000-0000-0000-00000005270c', 'atenas',  'team_a'); -- membro da equipe, de Atenas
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

update public.unit_members set member_role = 'lead' where profile_id = (select id from people where name = 'lu');

select pg_temp.act_as('nat');
select pg_temp.publish('nacional', 'br');
reset role;
select pg_temp.act_as('lider');
select pg_temp.publish('casa', 'reg_a', 'atenas');
reset role;
select pg_temp.act_as('cris');
select public.start_activity(pg_temp.ref('casa'));

create function pg_temp.team_seen() returns text language sql stable as $$
  select coalesce(string_agg(p.name || ':' || r.key || ':' || a.origin || ':' || coalesce(a.house_key, '-') || ':' || coalesce(a.response_status, 'todo'), ' ' order by p.name, r.key), '')
  from public.team_member_activities(pg_temp.ref('team_a')) as a join people as p on p.id = a.profile_id join refs as r on r.val = a.activity_id
  where r.key <> 'aberto'
$$;
-- O curso aberto de Atenas (#740): o que cada membro vê e se é obrigatório para ele.
create function pg_temp.team_course() returns text language sql stable as $$
  select coalesce(string_agg(p.name || ':' || a.required::text, ',' order by p.name), '')
  from public.team_member_activities(pg_temp.ref('team_a')) as a join people as p on p.id = a.profile_id join refs as r on r.val = a.activity_id
  where r.key = 'aberto'
$$;

reset role;
select pg_temp.act_as('lu');
select is(pg_temp.team_seen(), 'bia:nacional:national:-:todo cris:casa:house:atenas:doing cris:nacional:national:-:todo',
  'a líder vê as dos membros atuais, com a casa de onde veio e o estado; não as próprias');
select is((select count(*)::int from public.activity_responses), 0, 'sem acesso direto às respostas: só pela função');
reset role;
select pg_temp.act_as('sp');
select isnt(pg_temp.team_seen(), '', 'quem coordena acima também conduz a equipe');
reset role;
select pg_temp.act_as('bia');
select is(pg_temp.team_seen(), '', 'colega não vê');
reset role;
select pg_temp.act_as('mg');
select is(pg_temp.team_seen(), '', 'gestão de outro estado não vê');
reset role;
select pg_temp.act_as('ana');
select is(pg_temp.team_seen(), '', 'quem não é da equipe não vê');
reset role;
set local role anon;
select throws_ok($$ select * from public.team_member_activities(pg_temp.ref('team_a')) $$, '42501', null, 'sem sessão: negado');

-- Curso aberto de outra casa (#740, ADR 0026): para quem não é da casa de origem é optativo, então não vira pendência
-- (nem atraso) para quem conduz a equipe; aparece só depois que a pessoa responde, marcado como optativo.
reset role;
select pg_temp.act_as('lider');
insert into refs values ('aberto', public.create_course(pg_temp.ref('reg_a'), 'atenas', 'Gestão de crise', '', current_date + 7,
  'video', 'unit', 'https://youtu.be/abc', null, null, null));
reset role;
select pg_temp.act_as('lu');
select is(pg_temp.team_course(), 'cris:true', 'o curso aberto vira pendência só para quem é da casa de origem');
reset role;
select pg_temp.act_as('bia');
select public.start_activity(pg_temp.ref('aberto'));
reset role;
select pg_temp.act_as('lu');
select is(pg_temp.team_course(), 'bia:false,cris:true', 'quem é de outra casa aparece depois de responder, como optativo');

reset role;
update public.profiles set access_status = 'waitlisted' where id = pg_temp.person('cris');
select pg_temp.act_as('lu');
select is(pg_temp.team_seen(), 'bia:nacional:national:-:todo', 'conta não liberada some, mesmo com resposta');
reset role;
update public.profiles set access_status = 'active' where id = pg_temp.person('cris');
reset role;
update public.unit_members set left_at = now() where profile_id = pg_temp.person('cris');
select pg_temp.act_as('lu');
select is(pg_temp.team_seen(), 'bia:nacional:national:-:todo', 'ex-membro some, mesmo com resposta');
reset role;
update public.unit_members set member_role = 'member' where profile_id = pg_temp.person('lu');
select pg_temp.act_as('lu');
select is(pg_temp.team_seen(), '', 'quem deixou a liderança não vê mais');

select * from finish();
rollback;
