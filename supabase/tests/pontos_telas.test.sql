-- Pontos nas telas (#32, ADR 0006): as leituras devolvem o valor e a medalha, a edição do curso troca o valor numa
-- transação só, a troca vai à trilha e a tela sabe o que a pessoa que olha pode ver. Pessoas fictícias, só nesta transação.
begin;
create extension if not exists pgtap with schema extensions;

select plan(39);

truncate public.badge_images, public.profile_badges, public.badges, public.news_reads, public.news, public.questionnaire_data_grants,
  public.role_assignments, public.unit_members, public.contact_requests, public.team_swap_requests, public.relocation_requests, public.series_events, public.series_trail_items, public.series_trail_links, public.series_trail_videos, public.house_members, public.mission_template_items, public.mission_template_dependencies, public.mission_template_tasks, public.mission_template_spheres, public.mission_templates, public.team_task_items, public.team_task_dependencies, public.team_tasks,
  public.team_missions, public.unit_coverage, public.profile_region_overrides, public.activity_link_checks, public.activity_response_links, public.activity_courses, public.activity_responses, public.activities, public.units;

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
  ('ana',   '00000000-0000-0000-0000-000000073301', 'atenas',  'reg_a'),
  ('bia',   '00000000-0000-0000-0000-000000073302', 'esparta', 'team_a'), -- outra casa, numa equipe de reg_a
  ('caio',  '00000000-0000-0000-0000-000000073303', 'atenas',  'reg_b'),  -- outra região
  ('davi',  '00000000-0000-0000-0000-000000073304', 'atenas',  'reg_m'),  -- outro estado
  ('eva',   '00000000-0000-0000-0000-000000073305', 'atenas',  null),     -- sem região
  ('lider', '00000000-0000-0000-0000-000000073306', 'atenas',  'reg_a'),  -- líder de Atenas em reg_a
  ('sp',    '00000000-0000-0000-0000-000000073307', 'esparta', 'sp'),     -- gestão de SP
  ('mg',    '00000000-0000-0000-0000-000000073308', 'esparta', 'mg'),     -- gestão de MG
  ('nat',   '00000000-0000-0000-0000-000000073309', 'esparta', null),     -- gestão da raiz
  ('wait',  '00000000-0000-0000-0000-00000007330a', null,      'reg_a');  -- na espera
grant select on people to authenticated;

insert into auth.users (id, email) select id, name || '733@exemplo.org' from people;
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
update public.profiles set profile_completed_at = now() where id in (select id from people);
-- Bia vira monitora da equipe dela; o gestor de reg_a é Caio, que mora em outra região.
insert into public.role_assignments (profile_id, role, unit_id)
select pg_temp.person(p), r, pg_temp.ref(u) from (values ('caio', 'manager', 'reg_a'), ('bia', 'monitor', 'team_a')) as v (p, r, u);

create function pg_temp.course(p_key text, p_audience text, p_points int default null) returns void language sql as $$
  insert into refs values (p_key, public.create_course(pg_temp.ref('reg_a'), 'atenas', 'Curso ' || p_key, '', current_date + 7,
    'video', p_audience, 'https://youtu.be/abc', null, null, null, p_points))
$$;
create function pg_temp.done(p_key text, p_name text) returns void language plpgsql as $$
begin
  perform pg_temp.act_as(p_name);
  perform public.start_activity(pg_temp.ref(p_key));
  perform public.deliver_activity(pg_temp.ref(p_key));
end $$;
create function pg_temp.ledger(p_name text) returns text language sql stable security definer as $$
  select coalesce(string_agg(concat_ws(':', l.points, l.reason, coalesce(l.house_key, '-'), l.elective::text), ',' order by l.id), '')
  from public.points_ledger as l where l.profile_id = pg_temp.person(p_name)
$$;
create function pg_temp.entry(p_name text, p_key text, p_adjustment boolean default false) returns bigint language sql stable security definer as $$
  select l.id from public.points_ledger as l
  where l.profile_id = pg_temp.person(p_name) and l.activity_id = pg_temp.ref(p_key) and (l.reason = 'adjustment') = p_adjustment
$$;
create function pg_temp.activity_points(p_key text) returns int language sql stable security definer as $$
  select points from public.activities where id = pg_temp.ref(p_key)
$$;

create function pg_temp.edit(p_key text, p_points int default null, p_title text default null) returns void language sql as $$
  select public.update_course(pg_temp.ref(p_key), coalesce(p_title, 'Curso ' || p_key), '', current_date + 7, 'video', 'unit',
    'https://youtu.be/abc', null, null, null, p_points)
$$;
create function pg_temp.value_events(p_key text) returns text language sql stable security definer as $$
  select coalesce(string_agg(old_points || '>' || new_points, ',' order by id), '') from public.activity_events
  where activity_id = pg_temp.ref(p_key) and event = 'activity_points_changed'
$$;
insert into public.badges (scope_unit_id, name, description, rule_type)
select u.id, 'Medalha do curso', '', 'manual' from public.units as u where u.slug = 'reg_a';

-- 1. O valor e a medalha nas leituras ---------------------------------------------------------------------------------
select pg_temp.act_as('lider');
select lives_ok($$ select pg_temp.course('casa', 'house') $$, 'curso sem valor informado');
select lives_ok($$ select pg_temp.course('aberto', 'unit', 20) $$, 'curso aberto com 20 pontos');
select lives_ok($$ insert into refs values ('vale5', public.create_activity(pg_temp.ref('reg_a'), 'atenas', null, 'Vale cinco', '', current_date + 7, null, 5)) $$,
  'atividade com 5 pontos');
reset role;
update public.activities set badge_id = (select id from public.badges where name = 'Medalha do curso') where id = pg_temp.ref('aberto');
select pg_temp.act_as('lider');
select is((select points || ':' || coalesce(badge_name, '-') || ':' || points_editable from public.house_courses() where id = pg_temp.ref('casa')), '10:-:true',
  'o curso traz o valor padrão; sem resposta, o líder pode mudar');
select is((select points || ':' || badge_name || ':' || points_editable from public.house_courses() where id = pg_temp.ref('aberto')), '20:Medalha do curso:true',
  'e a medalha escolhida');
select is((select points || ':' || points_editable from public.managed_activities(pg_temp.ref('vale5'))), '5:true', 'a lista de quem publica traz o valor');
reset role;
select pg_temp.act_as('ana');
select is((select points || ':' || points_editable from public.house_courses() where id = pg_temp.ref('casa')), '10:false', 'quem recebe vê o valor e não o muda');
select is((select points || ':' || coalesce(badge_name, '-') from public.my_activities() where id = pg_temp.ref('vale5')), '5:-', 'Minhas tarefas traz o valor');
reset role;
select pg_temp.act_as('bia');
select is((select points || ':' || badge_name from public.my_activities() where id = pg_temp.ref('aberto')), '20:Medalha do curso',
  'o curso aberto mostra o valor e a medalha a quem é de outra casa');
reset role;

-- 2. Trocar o valor ---------------------------------------------------------------------------------------------------
select pg_temp.act_as('lider');
select lives_ok($$ select public.set_activity_points(pg_temp.ref('vale5'), 5) $$, 'gravar o mesmo valor é aceito');
select is(pg_temp.value_events('vale5'), '', 'e não vai à trilha');
select lives_ok($$ select public.set_activity_points(pg_temp.ref('vale5'), 20) $$, 'troca o valor da atividade');
select is(pg_temp.value_events('vale5'), '5>20', 'a troca vai à trilha, com o valor de antes e o de depois');
select lives_ok($$ select pg_temp.edit('aberto', 30) $$, 'a edição do curso leva o valor');
select is(pg_temp.activity_points('aberto'), 30, 'valor do curso trocado');
select is(pg_temp.value_events('aberto'), '20>30', 'também na trilha');
select lives_ok($$ select pg_temp.edit('aberto') $$, 'editar sem informar o valor');
select is(pg_temp.activity_points('aberto'), 30, 'mantém o que estava');
select throws_ok($$ select pg_temp.edit('aberto', 7, 'Outro nome') $$, '22023', null, 'valor fora da lista → recusado');
select is((select title from public.house_courses() where id = pg_temp.ref('aberto')), 'Curso aberto', 'e nada da edição fica');
reset role;

select pg_temp.done('aberto', 'bia');
reset role;
select pg_temp.act_as('lider');
select is((select points_editable from public.house_courses() where id = pg_temp.ref('aberto')), false, 'com resposta, a tela não oferece a troca');
select throws_ok($$ select pg_temp.edit('aberto', 5) $$, '22023', null, 'e o banco recusa');
select lives_ok($$ select pg_temp.edit('aberto', 30) $$, 'repetir o valor atual não impede de editar o resto');
select public.approve_activity_response(pg_temp.ref('aberto'), pg_temp.person('bia'));
reset role;

-- 3. O que quem olha pode ver, e o que resta de cada lançamento ----------------------------------------------------------
select pg_temp.act_as('bia');
select is(public.points_access(pg_temp.person('bia')), 'own', 'a própria pessoa');
select is(public.points_access(pg_temp.person('ana')), null, 'colega: nada');
reset role;
select pg_temp.act_as('lider');
select is(public.points_access(pg_temp.person('bia')), 'partial', 'líder da casa do curso: só os da casa dele');
select is(public.points_access(pg_temp.person('ana')), null, 'sem lançamento na casa dele, nada');
reset role;
select pg_temp.act_as('caio');
select is(public.points_access(pg_temp.person('bia')), 'full', 'gestor da região: o extrato inteiro');
select is(public.points_access(pg_temp.person('ana')), 'full', 'mesmo sem lançamento');
select is((select remaining from public.person_points(pg_temp.person('bia'))), 30, 'antes da correção resta tudo');
select lives_ok($$ select public.adjust_points(pg_temp.entry('bia', 'aberto'), 10, 'error') $$, 'corrige 10');
select is((select string_agg(points || ':' || coalesce(remaining::text, '-'), ',' order by id) from public.person_points(pg_temp.person('bia'))), '30:20,-10:-',
  'o lançamento diz quanto resta; a correção, não');
reset role;
select pg_temp.act_as('mg');
select is(public.points_access(pg_temp.person('bia')), null, 'gestão de outro estado: nada');
reset role;
select pg_temp.act_as('wait');
select is(public.points_access(pg_temp.person('wait')), null, 'quem está na espera não lê nem os próprios');
reset role;
set local role anon;
select throws_ok($$ select public.points_access('00000000-0000-0000-0000-000000073301') $$, '42501', null, 'sem sessão → recusado');
reset role;

select pg_temp.act_as('ana');
select lives_ok($$ select rule_params from public.badges $$, 'o limite da medalha por pontos pode ser lido');
select throws_ok($$ select created_by from public.badges $$, '42501', null, 'quem criou a medalha, não');
reset role;

-- 4. A trilha continua fechada ----------------------------------------------------------------------------------------
select throws_ok($$ insert into public.activity_events (activity_id, unit_id, event) values (pg_temp.ref('casa'), pg_temp.ref('reg_a'), 'activity_points_changed') $$,
  '23514', null, 'a troca de valor exige o antes e o depois');
select throws_ok($$ insert into public.activity_events (activity_id, unit_id, event, old_points, new_points) values (pg_temp.ref('casa'), pg_temp.ref('reg_a'), 'activity_closed', 1, 2) $$,
  '23514', null, 'e os outros eventos não levam pontos');

select * from finish();
rollback;
