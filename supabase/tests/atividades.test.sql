-- Atividades da Nacional, do estado e da casa (#527, ADR 0021): quem publica, quem recebe, quem aprova e quem lê.
-- Pessoas fictícias, só nesta transação.
begin;
create extension if not exists pgtap with schema extensions;

select plan(49);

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

-- 1. Publicar ---------------------------------------------------------------------------------------
select pg_temp.act_as('nat');
select lives_ok($$ select pg_temp.publish('nacional', 'br') $$, 'a Nacional publica para todos');
select pg_temp.act_as('sp');
select lives_ok($$ select pg_temp.publish('estadual', 'sp') $$, 'o estado publica no próprio estado');
select throws_ok($$ select pg_temp.publish('x', 'mg') $$, '42501', null, 'estado publicando em outro estado → negado');
select throws_ok($$ select pg_temp.publish('x', 'br') $$, '42501', null, 'estado publicando como Nacional → negado');
select throws_ok($$ select pg_temp.publish('x', 'reg_a') $$, '42501', null, 'atividade de região sem casa → negado');
select pg_temp.act_as('nat');
select throws_ok($$ select pg_temp.publish('x', 'sp') $$, '42501', null, 'o gestor é o da própria unidade-alvo');
select pg_temp.act_as('lider');
select lives_ok($$ select pg_temp.publish('casa', 'reg_a', 'atenas') $$, 'o líder publica para a própria casa e região');
select throws_ok($$ select pg_temp.publish('x', 'reg_a', 'esparta') $$, '42501', null, 'líder publicando para outra casa → negado');
select throws_ok($$ select pg_temp.publish('x', 'reg_b', 'atenas') $$, '42501', null, 'líder publicando para outra região → negado');
select lives_ok($$ select pg_temp.publish('individual', 'reg_a', 'atenas', 'ana') $$, 'atividade para uma pessoa da casa');
select throws_ok($$ select pg_temp.publish('x', 'reg_a', 'atenas', 'bia') $$, '42501', null, 'atribuir a quem não é da casa → negado');
select throws_ok($$ select pg_temp.publish('x', 'reg_a', 'atenas', 'caio') $$, '42501', null, 'atribuir a quem é de outra região → negado');
select pg_temp.act_as('ana');
select throws_ok($$ select pg_temp.publish('x', 'sp') $$, '42501', null, 'membro comum não publica');
select throws_ok($$ insert into public.activities (unit_id, title, due_on) values (pg_temp.ref('br'), 'abc', current_date) $$, '42501', null, 'sem escrita direta na atividade');
select throws_ok($$ insert into public.activity_responses (activity_id, profile_id, status) values (pg_temp.ref('nacional'), pg_temp.person('ana'), 'approved') $$, '42501', null, 'sem escrita direta na resposta');

reset role;
select is(app.person_under(pg_temp.person('bia'), pg_temp.ref('reg_a')), true, 'quem está numa equipe segue na região dela');
select pg_temp.act_as('ana');

-- 2. Quem recebe ------------------------------------------------------------------------------------
select is(pg_temp.seen(), 'casa,estadual,individual,nacional', 'ana recebe as quatro');
select pg_temp.act_as('bia');
select is(pg_temp.seen(), 'estadual,nacional', 'outra casa não recebe a da casa nem a individual; a equipe não tira do estado');
select pg_temp.act_as('caio');
select is(pg_temp.seen(), 'estadual,nacional', 'outra região não recebe a da casa');
select pg_temp.act_as('davi');
select is(pg_temp.seen(), 'nacional', 'outro estado só recebe a da Nacional');
select pg_temp.act_as('eva');
select is(pg_temp.seen(), 'nacional', 'sem região recebe a da Nacional');
select pg_temp.act_as('wait');
select is(pg_temp.seen(), '', 'na espera não recebe nada');

-- 3. Responder, aprovar e devolver -------------------------------------------------------------------
select pg_temp.act_as('davi');
select throws_ok($$ select public.start_activity(pg_temp.ref('casa')) $$, '42501', null, 'não responde o que não recebe');
select pg_temp.act_as('ana');
select throws_ok($$ select public.deliver_activity(pg_temp.ref('casa')) $$, '22023', null, 'não entrega sem começar');
select lives_ok($$ select public.start_activity(pg_temp.ref('casa')), public.deliver_activity(pg_temp.ref('casa')) $$, 'começa e entrega');
select throws_ok($$ select public.approve_activity_response(pg_temp.ref('casa'), pg_temp.person('ana')) $$, '42501', null, 'aprovar a própria → negado');
select throws_ok($$ select public.refuse_activity(pg_temp.ref('nacional'), 'no_time') $$, '22023', null, 'atividade coletiva não se recusa');
select lives_ok($$ select public.refuse_activity(pg_temp.ref('individual'), 'no_time') $$, 'a individual se recusa com motivo da lista');

select pg_temp.act_as('mg');
select throws_ok($$ select public.approve_activity_response(pg_temp.ref('casa'), pg_temp.person('ana')) $$, '42501', null, 'gestão de outro estado não aprova');
select pg_temp.act_as('lider');
select lives_ok($$ select public.return_activity_response(pg_temp.ref('casa'), pg_temp.person('ana')) $$, 'o líder devolve');
select pg_temp.act_as('ana');
select lives_ok($$ select public.deliver_activity(pg_temp.ref('casa')) $$, 'entrega de novo');
select pg_temp.act_as('lider');
select lives_ok($$ select public.approve_activity_response(pg_temp.ref('casa'), pg_temp.person('ana')) $$, 'o líder aprova');
select pg_temp.act_as('caio');
select public.start_activity(pg_temp.ref('estadual')), public.deliver_activity(pg_temp.ref('estadual'));
select pg_temp.act_as('lider');
select throws_ok($$ select public.approve_activity_response(pg_temp.ref('estadual'), pg_temp.person('caio')) $$, '42501', null, 'líder de outra região não aprova');
select pg_temp.act_as('sp');
select lives_ok($$ select public.approve_activity_response(pg_temp.ref('estadual'), pg_temp.person('caio')) $$, 'quem publicou aprova');

-- 4. Quem lê as respostas: casa (ana), individual (ana) e estadual (caio) ----------------------------
select pg_temp.act_as('bia');
select is((select count(*)::int from public.activity_responses), 0, 'colega não lê resposta');
select is((select count(*)::int from public.activity_events), 0, 'nem a trilha');
select pg_temp.act_as('mg');
select is((select count(*)::int from public.activity_responses), 0, 'gestão de outro estado não lê');
select pg_temp.act_as('lider');
select is((select count(*)::int from public.activity_responses), 2, 'o líder, monitor da região, lê só as de quem é dela');
select pg_temp.act_as('sp');
select is((select count(*)::int from public.activity_responses), 3, 'a gestão de SP lê as do estado');

-- 5. Encerrar, cancelar e sair -------------------------------------------------------------------------
select pg_temp.act_as('bia');
select throws_ok($$ select public.close_activity(pg_temp.ref('estadual')) $$, '42501', null, 'membro comum não encerra');
select pg_temp.act_as('sp');
select lives_ok($$ select public.close_activity(pg_temp.ref('estadual')) $$, 'o estado encerra a própria');
select lives_ok($$ select public.cancel_activity(pg_temp.ref('casa')) $$, 'o estado cuida da atividade de casa do seu território');
select pg_temp.act_as('ana');
select throws_ok($$ select public.start_activity(pg_temp.ref('estadual')) $$, '22023', null, 'encerrada não aceita resposta');

-- Entrega que ficou para trás: a encerrada se aprova mas não se devolve; a cancelada não se aprova.
reset role;
insert into public.activity_responses (activity_id, profile_id, status, delivered_at)
select pg_temp.ref(v.atividade), pg_temp.person(v.pessoa), 'delivered', now()
from (values ('estadual', 'bia'), ('casa', 'eva')) as v (atividade, pessoa);
select pg_temp.act_as('sp');
select throws_ok($$ select public.return_activity_response(pg_temp.ref('estadual'), pg_temp.person('bia')) $$, '22023', null, 'encerrada não se devolve');
select lives_ok($$ select public.approve_activity_response(pg_temp.ref('estadual'), pg_temp.person('bia')) $$, 'encerrada se aprova');
select pg_temp.act_as('nat');
select throws_ok($$ select public.approve_activity_response(pg_temp.ref('casa'), pg_temp.person('eva')) $$, '22023', null, 'cancelada não se aprova');
select pg_temp.act_as('ana');
select is(jsonb_array_length(public.export_own_data() -> 'activities'), 2, 'sai em "Baixar meus dados": as duas que respondeu');

reset role;
select throws_ok($$ delete from public.activity_events $$, '42501', null, 'a trilha só aceita inserção');
delete from auth.users where id = pg_temp.person('ana');
select is((select count(*)::int from public.activity_responses where profile_id = pg_temp.person('ana'))
        + (select count(*)::int from public.activities where id = pg_temp.ref('individual')), 0,
  'excluir a conta apaga as respostas e a atividade individual');

select * from finish();
rollback;
