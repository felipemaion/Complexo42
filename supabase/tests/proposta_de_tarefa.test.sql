-- Proposta de tarefa (#704, ADR 0021 §4): o membro propõe numa missão aberta; quem conduz a equipe aceita (com
-- responsável e prazo) ou recusa. Proposta só aparece para quem conduz e para o autor. Pessoas fictícias.
begin;
create extension if not exists pgtap with schema extensions;

select plan(26);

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
create function pg_temp.unit(p_slug text) returns uuid language sql stable as $$ select id from unit_ids where slug = p_slug $$;

create temp table people (name text primary key, id uuid not null unique);
insert into people values
  ('lead', '00000000-0000-0000-0000-000000000291'),  -- líder da equipe 1, não liberou nada
  ('m1',   '00000000-0000-0000-0000-000000000292'),  -- membro da equipe 1: quem olha; liberou o WhatsApp para a equipe
  ('m2',   '00000000-0000-0000-0000-000000000293'),  -- membro da equipe 1: liberou WhatsApp e e-mail para a equipe
  ('o1',   '00000000-0000-0000-0000-000000000294');  -- membro comum da equipe 2, liberou o e-mail para a equipe dele
insert into auth.users (id, email) select id, name || '.29@exemplo.invalid' from people;
create function pg_temp.person(p_name text) returns uuid language sql stable as $$ select id from people where name = p_name $$;
-- `security definer`: troca de pessoa também com o papel `authenticated` ativo.
create function pg_temp.login(p_name text) returns void language sql security definer as $$
  select set_config('request.jwt.claims', json_build_object('sub', pg_temp.person(p_name), 'role', 'authenticated')::text, true);
$$;
grant select on people, unit_ids to authenticated;

insert into public.profiles (id, display_name_enc, municipality_code, state_code, consent_version)
select id, 'v1.AAAAAAAAAAAAAAAA.BBBBBBBBBBBBBBBBBBBBBB', 3550308, 'SP', 'v1' from people;
insert into public.consent_acceptances (user_id, version) select id, 'v1' from public.profiles on conflict do nothing;
update public.profiles set access_status = 'active', status = 'active' where id in (select id from people);
-- Cada um na sua casa: o que se vê aqui vem só da equipe, nunca de "mesma casa".
insert into public.houses (key, active) select 'g-' || id::text, true from people on conflict do nothing;
insert into public.house_members (profile_id, house_key, join_method, joined_at, accepted_at)
select id, 'g-' || id::text, 'self', now() - interval '20 days', now() - interval '19 days' from people on conflict do nothing;
-- O perfil novo já ganha um vínculo de unidade; aqui cada um vai direto para a sua equipe.
delete from public.unit_members where profile_id in (select id from people);
insert into public.unit_members (unit_id, profile_id, member_role) values
  (pg_temp.unit('eq1'), pg_temp.person('lead'), 'lead'),
  (pg_temp.unit('eq1'), pg_temp.person('m1'), 'member'),
  (pg_temp.unit('eq1'), pg_temp.person('m2'), 'member'),
  (pg_temp.unit('eq2'), pg_temp.person('o1'), 'member');
insert into public.contact_visibility (profile_id, kind, scope) values
  (pg_temp.person('m2'), 'whatsapp', 'team'),
  (pg_temp.person('m2'), 'email', 'team'),
  (pg_temp.person('o1'), 'email', 'team'),
  (pg_temp.person('m1'), 'whatsapp', 'team');

set local role authenticated;

select pg_temp.login('lead');
create temp table board as
select public.create_team_mission(pg_temp.unit('eq1'), 'Mutirão', null, pg_temp.person('lead'), current_date + 7) as mission_id;

select pg_temp.login('m1');
select lives_ok($$ create temp table mine as select public.propose_team_task((select mission_id from board), 'Mapear escolas', null) as id $$, 'o membro propõe');
select is((select count(*)::int from public.team_tasks where id = (select id from mine) and status = 'proposed' and due_on is null), 1, 'nasce proposta, sem prazo, e o autor a vê');
select throws_ok($$ select public.accept_team_task_proposal((select id from mine), pg_temp.person('m1'), current_date + 3) $$, '42501', null, 'o autor não aceita a própria');
select throws_ok($$ select public.reject_team_task_proposal((select id from mine)) $$, '42501', null, 'nem recusa');
select pg_temp.login('m2');
select is((select count(*)::int from public.team_tasks), 0, 'o colega não vê a proposta');
select pg_temp.login('o1');
select throws_ok($$ select public.propose_team_task((select mission_id from board), 'De fora', null) $$, '42501', null, 'quem é de outra equipe não propõe');

select pg_temp.login('lead');
select throws_ok($$ select public.propose_team_task((select mission_id from board), 'Da líder', null) $$, '22023', null, 'quem conduz cria direto, não propõe');
select throws_ok($$ select public.set_team_task_due((select id from mine), current_date + 1) $$, '22023', null, 'proposta não recebe prazo por fora do aceite');
select throws_ok($$ select public.cancel_team_task((select id from mine)) $$, '22023', null, 'nem é cancelada como tarefa');
select throws_ok($$ select public.accept_team_task_proposal((select id from mine), pg_temp.person('o1'), current_date + 3) $$, '22023', null, 'o responsável é da equipe');
select lives_ok($$ select public.accept_team_task_proposal((select id from mine), pg_temp.person('m2'), current_date + 3) $$, 'a líder aceita, escolhe responsável e prazo');
select is((select status || ':' || (assignee_id = pg_temp.person('m2'))::text from public.team_tasks where id = (select id from mine)), 'todo:true', 'vira tarefa a fazer');
select throws_ok($$ select public.reject_team_task_proposal((select id from mine)) $$, '22023', null, 'aceita não se recusa mais');

select pg_temp.login('m1');
create temp table other as select public.propose_team_task((select mission_id from board), 'Outra ideia', null) as id;
create temp table third as select public.propose_team_task((select mission_id from board), 'Mais uma', null) as id;
select pg_temp.login('lead');
select lives_ok($$ select public.reject_team_task_proposal((select id from other)) $$, 'a líder recusa');
select pg_temp.login('m2');
select is((select count(*)::int from public.team_tasks where id = (select id from other)), 0, 'a recusada também não aparece ao colega');
select pg_temp.login('m1');
select is((select status from public.team_tasks where id = (select id from other)), 'cancelled', 'o autor vê que foi recusada');

-- A linha do tempo (security definer) não conta ao colega quem propôs nem quem teve a proposta recusada.
select pg_temp.login('m2');
select is((select count(*)::int from public.team_timeline(pg_temp.unit('eq1'), null, null, 100) as e where e.event in ('task_proposed', 'task_proposal_rejected')), 0,
  'o colega não vê proposta nem recusa na linha do tempo');
select is((select count(*)::int from public.team_timeline(pg_temp.unit('eq1'), null, null, 2)), 2, 'o filtro vem antes do limite: a página continua cheia');
select pg_temp.login('m1');
select is((select count(*)::int from public.team_timeline(pg_temp.unit('eq1'), null, null, 100) as e where e.event in ('task_proposed', 'task_proposal_rejected')), 4,
  'o autor vê as três propostas e a recusa');
select pg_temp.login('lead');
select is((select count(*)::int from public.team_timeline(pg_temp.unit('eq1'), null, null, 100) as e where e.event in ('task_proposed', 'task_proposal_rejected')), 4,
  'quem conduz vê todas');

-- Teto de propostas abertas por pessoa na equipe.
select pg_temp.login('m1');
select lives_ok($$ select public.propose_team_task((select mission_id from board), 'Ideia ' || n, null) from generate_series(1, 4) as n $$, 'até cinco abertas');
select throws_ok($$ select public.propose_team_task((select mission_id from board), 'Sexta ideia', null) $$, '22023', 'limite de propostas abertas', 'a sexta é recusada');
select pg_temp.login('m2');
select lives_ok($$ select public.propose_team_task((select mission_id from board), 'De outro membro', null) $$, 'o teto é por pessoa');

select pg_temp.login('lead');
select lives_ok($$ select public.cancel_team_mission((select mission_id from board)) $$, 'cancelar a missão');
select is((select status from public.team_tasks where id = (select id from third)), 'cancelled', 'encerra a proposta pendente');
select is((select string_agg(event, ',' order by id) from public.team_task_events where task_id = (select id from third)), 'task_proposed,task_proposal_rejected', 'com a trilha');

select * from finish();
rollback;
