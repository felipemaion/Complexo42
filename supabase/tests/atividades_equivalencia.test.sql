-- #639 e #633: as leituras em conjunto dão o MESMO resultado das regras linha a linha (can_see_activity,
-- can_see_response, can_approve_response, can_manage_activity), papel por papel, e quem não publica sai sem varrer nada.
begin;
create extension if not exists pgtap with schema extensions;

select plan(78);

truncate public.badge_images, public.profile_badges, public.badges, public.news_reads, public.news, public.questionnaire_data_grants,
  public.role_assignments, public.unit_members, public.contact_requests, public.series_events, public.series_trail_items, public.series_trail_links, public.series_trail_videos, public.house_members, public.mission_template_items, public.mission_template_dependencies, public.mission_template_tasks, public.mission_template_spheres, public.mission_templates, public.team_task_items, public.team_task_dependencies, public.team_tasks,
  public.team_missions, public.unit_coverage, public.profile_region_overrides, public.relocation_requests, public.activity_link_checks, public.activity_response_links, public.activity_courses, public.activity_responses, public.activities, public.team_swap_requests, public.units;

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
  ('ana',   '00000000-0000-0000-0000-000000063911', 'atenas',  'reg_a'),
  ('bia',   '00000000-0000-0000-0000-000000063912', 'esparta', 'reg_a'),
  ('caio',  '00000000-0000-0000-0000-000000063913', 'atenas',  'reg_b'),
  ('lider', '00000000-0000-0000-0000-000000063914', 'atenas',  'reg_a'),
  ('mon',   '00000000-0000-0000-0000-000000063915', 'esparta', 'reg_a'),
  ('reg',   '00000000-0000-0000-0000-000000063916', 'esparta', 'reg_b'),
  ('sp',    '00000000-0000-0000-0000-000000063917', 'esparta', 'sp'),
  ('nat',   '00000000-0000-0000-0000-000000063918', 'esparta', null),
  ('coest', '00000000-0000-0000-0000-000000063919', 'esparta', 'sp'),     -- coordenador de casa na unidade estadual
  ('sem',   '00000000-0000-0000-0000-000000063920', null,      'reg_a'),  -- sem casa aberta
  ('saiu',  '00000000-0000-0000-0000-000000063921', 'atenas',  'reg_a');  -- saiu da unidade
grant select on people to authenticated;

insert into auth.users (id, email) select id, name || '639@exemplo.org' from people;
insert into public.profiles (id, display_name_enc, municipality_code, consent_version)
select id, 'v1.AAAAAAAAAAAAAAAA.' || rpad(name, 22, 'x'), 3550308, 'v1' from people;
update public.profiles set access_status = 'active', status = 'active' where id in (select id from people);
insert into public.consent_acceptances (user_id, version) select id, app.current_consent_version() from people;
insert into public.house_members (profile_id, house_key, join_method, joined_at, accepted_at)
select id, house, 'self', now() - interval '8 days', now() - interval '8 days' from people where house is not null;
delete from public.unit_members;
insert into public.unit_members (unit_id, profile_id)
select u.id, p.id from people as p join public.units as u on u.slug = p.unit;
insert into public.role_assignments (profile_id, role, unit_id)
select p.id, v.role, u.id from (values ('sp', 'manager', 'sp'), ('nat', 'manager', 'br'), ('reg', 'manager', 'reg_b'), ('mon', 'monitor', 'reg_a')) as v (person, role, unit)
join people as p on p.name = v.person join public.units as u on u.slug = v.unit;
insert into public.role_assignments (profile_id, role, unit_id, house_key)
select p.id, 'house_coordinator', u.id, 'esparta' from people as p, public.units as u where p.name = 'coest' and u.slug = 'sp';
insert into public.role_assignments (profile_id, role, unit_id, house_key)
select p.id, 'house_coordinator', u.id, 'atenas' from people as p, public.units as u where p.name = 'lider' and u.slug = 'reg_a';

-- Atividades de todo tipo, com respostas em todos os estados (inseridas como dono: a escrita tem os seus testes).
insert into public.activities (id, unit_id, house_key, assignee_id, title, due_on, status, closed_at)
select ('00000000-0000-4000-8000-0000000639' || v.n)::uuid, u.id, v.house, p.id, 'Atividade ' || v.n, current_date + 5, v.status,
  case when v.status <> 'open' then now() end
from (values ('01', 'br', null, null, 'open'), ('02', 'sp', null, null, 'closed'), ('03', 'br', 'atenas', null, 'open'),
    ('04', 'reg_a', 'atenas', null, 'open'), ('05', 'reg_a', 'atenas', 'ana', 'open'), ('06', 'sp', 'esparta', null, 'cancelled'),
    ('07', 'br', null, null, 'cancelled')) as v (n, unit, house, person, status)
join public.units as u on u.slug = v.unit
left join people as p on p.name = v.person;
insert into public.activity_responses (activity_id, profile_id, status, delivered_at, approved_at)
select a.id, p.id, s.status, case when s.status <> 'doing' then now() end, case when s.status = 'approved' then now() end
from public.activities as a
cross join people as p
cross join lateral (select (array['doing', 'delivered', 'approved'])[1 + (abs(hashtext(a.title || p.name)) % 3)] as status) as s
where (a.assignee_id is null or a.assignee_id = p.id) and (a.house_key is null or a.house_key = p.house);

-- Todas as atividades, para percorrer a fila sem depender do que a pessoa lê na tabela.
create temp table ids as select id from public.activities;
grant select on ids to authenticated;
update public.unit_members set left_at = now() where profile_id = (select id from people where name = 'saiu');

-- Um evento por resposta, um de criação por atividade e um em que quem age e sobre quem não são a mesma pessoa.
insert into public.activity_events (activity_id, unit_id, event, actor_id, subject_id)
select r.activity_id, a.unit_id, 'response_started', r.profile_id, r.profile_id
from public.activity_responses as r join public.activities as a on a.id = r.activity_id;
insert into public.activity_events (activity_id, unit_id, event, actor_id, subject_id)
select a.id, a.unit_id, 'activity_created', p.id, null from public.activities as a, people as p where p.name = 'nat';
insert into public.activity_events (activity_id, unit_id, event, actor_id, subject_id)
select a.id, a.unit_id, 'response_returned', x.id, y.id from public.activities as a, people as x, people as y
where x.name = 'reg' and y.name = 'sem' and a.title = 'Atividade 01';

select is((select t.key from public.units as u join public.unit_types as t on t.id = u.type_id where u.parent_id is null), 'national',
  'a raiz é a Nacional');

create function pg_temp.person(p_name text) returns uuid language sql stable as $$ select id from people where name = p_name $$;
create function pg_temp.claim(p_name text) returns void language plpgsql as $$
begin
  perform set_config('request.jwt.claims', json_build_object('sub', pg_temp.person(p_name), 'role', 'authenticated')::text, true);
end $$;

-- Cada comparação: o que a pessoa lê como `authenticated` contra a regra linha a linha com o mesmo JWT.
create function pg_temp.compare(p_name text, p_read text, p_rule text) returns text language plpgsql as $$
declare
  got text;
  want text;
begin
  perform pg_temp.claim(p_name);
  perform set_config('role', 'authenticated', true);
  execute format('select coalesce(string_agg(x::text, %L order by x::text), %L) from (%s) as x', ' ', '', p_read) into got;
  perform set_config('role', 'none', true);
  execute format('select coalesce(string_agg(x::text, %L order by x::text), %L) from (%s) as x', ' ', '', p_rule) into want;
  return case when got = want then 'igual' else 'leu ' || got || ' | regra ' || want end;
end $$;

select is(pg_temp.compare(p.name,
    'select id from public.activities',
    'select id from public.activities where app.can_see_activity(id, unit_id, house_key, assignee_id)'), 'igual', p.name || ': atividades')
from people as p order by p.name;

select is(pg_temp.compare(p.name,
    'select activity_id, profile_id from public.activity_responses',
    'select activity_id, profile_id from public.activity_responses
     where (profile_id = auth.uid() and app.is_active_member()) or app.can_see_response(activity_id, profile_id)'), 'igual', p.name || ': respostas')
from people as p order by p.name;

select is(pg_temp.compare(p.name,
    'select id from public.activity_events',
    'select id from public.activity_events
     where app.is_active_member() and (actor_id = auth.uid() or subject_id = auth.uid() or app.can_manage_activity_by_id(activity_id))'), 'igual', p.name || ': eventos')
from people as p order by p.name;

select is(pg_temp.compare(p.name,
    'select id, delivered, approved, can_manage from public.managed_activities()',
    $rule$
      select a.id,
        (select count(*)::int from public.activity_responses as r where r.activity_id = a.id and r.status = 'delivered'
           and app.can_approve_response(a.unit_id, a.house_key, r.profile_id)) as delivered,
        (select count(*)::int from public.activity_responses as r where r.activity_id = a.id and r.status = 'approved'
           and r.profile_id <> auth.uid() and app.can_see_response(a.id, r.profile_id)) as approved,
        app.can_manage_activity(a.unit_id, a.house_key) as can_manage
      from public.activities as a
      where app.can_manage_activity(a.unit_id, a.house_key) or (a.status <> 'cancelled' and exists (
        select 1 from public.activity_responses as r where r.activity_id = a.id and app.can_approve_response(a.unit_id, a.house_key, r.profile_id)))
    $rule$), 'igual', p.name || ': as que cuida ou aprova')
from people as p order by p.name;

-- A fila, para todos: monitor e gestor de região leem sem poder aprovar.
select is(pg_temp.compare(p.name,
    'select q.profile_id, a.id, q.can_approve, q.can_return from ids as a cross join lateral public.activity_queue(a.id) as q',
    $rule$
      select r.profile_id, a.id,
        r.status = 'delivered' and app.can_approve_response(a.unit_id, a.house_key, r.profile_id) and a.status <> 'cancelled' as can_approve,
        r.status = 'delivered' and app.can_approve_response(a.unit_id, a.house_key, r.profile_id) and a.status = 'open' as can_return
      from public.activities as a join public.activity_responses as r on r.activity_id = a.id
      where r.profile_id <> auth.uid() and app.can_see_response(a.id, r.profile_id)
    $rule$), 'igual', p.name || ': fila')
from people as p order by p.name;

-- #637: o contador de entregas para aprovar bate com a regra linha a linha, pessoa por pessoa (própria, aprovada,
-- devolvida e de atividade cancelada ficam de fora).
select is(pg_temp.compare(p.name,
    'select public.activity_approvals_pending()',
    $rule$
      select count(*)::int from public.activity_responses as r join public.activities as a on a.id = r.activity_id
      where r.status = 'delivered' and a.status <> 'cancelled' and app.can_approve_response(a.unit_id, a.house_key, r.profile_id)
    $rule$), 'igual', p.name || ': entregas para aprovar')
from people as p order by p.name;
select pg_temp.claim('nat');
set local role authenticated;
select ok(public.activity_approvals_pending() > 0, 'a Nacional tem o que aprovar: a comparação não é vazia');
reset role;
select ok(not has_function_privilege('anon', 'public.activity_approvals_pending()', 'execute'), 'anônimo não chama a contagem');

-- Quem só lidera a pessoa (coordenador de casa que não publica aquele alvo) também conta: aqui, a entrega de uma
-- atividade da Nacional feita por alguém da casa que ele coordena.
update public.activity_responses set status = 'delivered', delivered_at = now(), approved_at = null
where activity_id = '00000000-0000-4000-8000-000000063901' and profile_id = pg_temp.person('ana');
select pg_temp.claim('lider');
select ok(app.leads_person(pg_temp.person('ana'), null) and not app.can_publish_activity((select id from public.units where slug = 'br'), null),
  'o líder só lidera: não publica na Nacional');
set local role authenticated;
select ok(public.activity_approvals_pending() > 0, 'e mesmo assim tem o que aprovar na conta');
reset role;
-- Ninguém que possa aprovar alguma entrega fica de fora da saída antecipada (is_activity_staff).
create function pg_temp.approver_left_out() returns text language plpgsql as $$
declare
  p record;
  left_out text := '';
begin
  for p in select name from people order by name loop
    perform pg_temp.claim(p.name);
    if not app.is_activity_staff() and exists (
      select 1 from public.activity_responses as r join public.activities as a on a.id = r.activity_id
      where app.can_approve_response(a.unit_id, a.house_key, r.profile_id)) then
      left_out := left_out || p.name || ' ';
    end if;
  end loop;
  return left_out;
end $$;
select is(pg_temp.approver_left_out(), '', 'quem pode aprovar é sempre da equipe de atividades');

-- Unidade do coordenador de casa inativa: ele ainda aprova, então a tela e as leituras continuam de acordo.
-- (Região com membros não se arquiva: eles mudam antes para a outra, e as respostas ficam.)
update public.unit_members set left_at = now() where unit_id = (select id from public.units where slug = 'reg_a') and left_at is null;
insert into public.unit_members (unit_id, profile_id) select u.id, p.id from people as p, public.units as u where p.unit = 'reg_a' and u.slug = 'reg_b';
update public.units set status = 'archived' where slug = 'reg_a';
select pg_temp.claim('lider');
set local role authenticated;
select is(public.activity_staff(), true, 'unidade arquivada: o coordenador ainda entra');
select ok((select count(*) from public.managed_activities()) > 0, 'e ainda vê o que aprovar');
reset role;

-- Quem não publica sai antes de qualquer varredura: nenhuma regra por resposta é chamada.
set local track_functions = 'all';
select pg_temp.claim('bia');
create temp table before_calls on commit drop as
select coalesce(sum(calls), 0) as n from pg_stat_xact_user_functions
where schemaname = 'app' and funcname in ('can_see_response', 'can_approve_response', 'can_manage_activity', 'can_publish_activity', 'leads_person');
set local role authenticated;
select is(public.activity_staff(), false, 'membro: não é de quem publica');
select is((select count(*)::int from public.managed_activities()), 0, 'membro: nenhuma atividade para cuidar');
select is((select count(*)::int from public.activity_queue('00000000-0000-4000-8000-000000063901')), 0, 'membro: fila vazia');
reset role;
select is((select coalesce(sum(calls), 0)::bigint from pg_stat_xact_user_functions
  where schemaname = 'app' and funcname in ('can_see_response', 'can_approve_response', 'can_manage_activity', 'can_publish_activity', 'leads_person')),
  (select n::bigint from before_calls), 'membro: saiu sem chamar regra por linha');

select * from finish();
rollback;
