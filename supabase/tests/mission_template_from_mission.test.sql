-- "Salvar esta missão como modelo" (#719, ADR 0025 T7): leva títulos, descrições, aprovação, dependências, subitens e
-- os dias relativos ao começo da missão, e nenhuma pessoa. Quem conduz a equipe salva numa âncora em que pode criar
-- modelo e que contém a equipe; o modelo nasce "Só eu". Pessoas e árvore fictícias, só nesta transação.
begin;
create extension if not exists pgtap with schema extensions;

select plan(22);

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
select pg_temp.add_unit('state', 'br', 'mg', 'MG');
select pg_temp.add_unit('region', 'mg', 'cen');
select pg_temp.add_unit('team', 'cen', 'eq3');

create temp table unit_ids (slug text primary key, id uuid not null);
insert into unit_ids select slug, id from public.units;
grant select on unit_ids to authenticated;
create function pg_temp.unit(p_slug text) returns uuid language sql stable as $$ select id from unit_ids where slug = p_slug $$;

create temp table people (name text primary key, id uuid not null unique);
insert into people values
  ('nat',   '00000000-0000-0000-0000-000000000450'),  -- gestor nacional (acima da âncora estadual)
  ('est',   '00000000-0000-0000-0000-000000000451'),  -- gestor do estado sp
  ('reg',   '00000000-0000-0000-0000-000000000452'),  -- gestor da região abc
  ('mon',   '00000000-0000-0000-0000-000000000453'),  -- monitor da equipe 1
  ('lead',  '00000000-0000-0000-0000-000000000454'),  -- líder da equipe 1
  ('m1',    '00000000-0000-0000-0000-000000000455'),  -- membro da equipe 1
  ('o1',    '00000000-0000-0000-0000-000000000456'),  -- membro da equipe 2
  ('est2',  '00000000-0000-0000-0000-000000000457'),  -- gestor do estado mg
  ('lead3', '00000000-0000-0000-0000-000000000458'),  -- líder da equipe 3 (mg)
  ('hc',    '00000000-0000-0000-0000-000000000459'),  -- coordenador de casa na região abc
  ('hc2',   '00000000-0000-0000-0000-00000000045a');  -- coordenador de casa na região cen (mg)
insert into auth.users (id, email) select id, name || '.450@exemplo.org' from people;
create function pg_temp.person(p_name text) returns uuid language sql stable as $$ select id from people where name = p_name $$;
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
  (pg_temp.unit('eq2'), pg_temp.person('o1'), 'member'),
  (pg_temp.unit('eq3'), pg_temp.person('lead3'), 'lead');
insert into public.role_assignments (profile_id, role, unit_id) values
  (pg_temp.person('nat'), 'manager', pg_temp.unit('br')),
  (pg_temp.person('est'), 'manager', pg_temp.unit('sp')),
  (pg_temp.person('reg'), 'manager', pg_temp.unit('abc')),
  (pg_temp.person('mon'), 'monitor', pg_temp.unit('eq1')),
  (pg_temp.person('est2'), 'manager', pg_temp.unit('mg'));
insert into public.role_assignments (profile_id, role, unit_id, house_key) values
  (pg_temp.person('hc'), 'house_coordinator', pg_temp.unit('abc'), 'g-' || pg_temp.person('hc')::text),
  (pg_temp.person('hc2'), 'house_coordinator', pg_temp.unit('cen'), 'g-' || pg_temp.person('hc2')::text);

-- Uma missão da equipe 1, criada em 1º de março, com tarefas de pessoas, uma dependência, subitens e uma cancelada.
create function pg_temp.mission() returns uuid language sql immutable as $$ select '00000000-0000-0000-0000-0000000004a0'::uuid $$;
create function pg_temp.task(p_n int) returns uuid language sql immutable as $$ select ('00000000-0000-0000-0000-0000000004b' || p_n)::uuid $$;
insert into public.team_missions (id, unit_id, title, description, owner_id, due_on, created_by, created_at) values
  (pg_temp.mission(), pg_temp.unit('eq1'), 'Mutirão do bairro', 'Limpeza da praça', pg_temp.person('lead'), '2027-03-31', pg_temp.person('lead'), '2027-03-01 12:00-03');
insert into public.team_tasks (id, mission_id, unit_id, title, description, assignee_id, assigned_by, created_by, due_on, starts_on, requires_approval, status, created_at) values
  (pg_temp.task(1), pg_temp.mission(), pg_temp.unit('eq1'), 'Escolher o local', 'Ver com a vizinhança', pg_temp.person('m1'), pg_temp.person('lead'), pg_temp.person('lead'), '2027-03-08', null, false, 'doing', '2027-03-01 12:01-03'),
  (pg_temp.task(2), pg_temp.mission(), pg_temp.unit('eq1'), 'Divulgar nas redes', null, null, null, pg_temp.person('lead'), '2027-03-15', '2027-03-09', true, 'todo', '2027-03-01 12:02-03'),
  (pg_temp.task(3), pg_temp.mission(), pg_temp.unit('eq1'), 'Tarefa cancelada', null, null, null, pg_temp.person('lead'), '2027-03-10', null, false, 'cancelled', '2027-03-01 12:03-03');
insert into public.team_task_dependencies (task_id, depends_on, mission_id, unit_id, created_by) values
  (pg_temp.task(2), pg_temp.task(1), pg_temp.mission(), pg_temp.unit('eq1'), pg_temp.person('lead')),
  (pg_temp.task(2), pg_temp.task(3), pg_temp.mission(), pg_temp.unit('eq1'), pg_temp.person('lead'));
insert into public.team_task_items (task_id, mission_id, unit_id, position, title, created_by, done_at, done_by) values
  (pg_temp.task(2), pg_temp.mission(), pg_temp.unit('eq1'), 1, 'Cartaz', pg_temp.person('lead'), now(), pg_temp.person('m1')),
  (pg_temp.task(2), pg_temp.mission(), pg_temp.unit('eq1'), 2, 'Instagram', pg_temp.person('lead'), null, null);

create temp table ids (name text primary key, id uuid not null);
grant select, insert on ids to authenticated;
create function pg_temp.id(p_name text) returns uuid language sql stable as $$ select id from ids where name = p_name $$;
create function pg_temp.saved(p_template text, p_title text) returns public.mission_template_tasks language sql stable security definer as $$
  select * from public.mission_template_tasks where template_id = pg_temp.id(p_template) and title = p_title
$$;
create function pg_temp.save_as(p_name text, p_who text, p_anchor text, p_title text) returns void language plpgsql as $$
begin
  perform pg_temp.login(p_who);
  set local role authenticated;
  insert into ids select p_name, public.create_mission_template_from_mission(pg_temp.mission(), pg_temp.unit(p_anchor), p_title);
  reset role;
end $$;
create function pg_temp.refused(p_who text, p_mission uuid, p_anchor text, p_title text) returns text language plpgsql as $$
begin
  perform pg_temp.login(p_who);
  set local role authenticated;
  perform public.create_mission_template_from_mission(p_mission, pg_temp.unit(p_anchor), p_title);
  reset role;
  return 'aceitou';
exception when others then
  reset role;
  return sqlstate || ' ' || sqlerrm;
end $$;

-- ---------------------------------------------------------------------------------------
-- Superfície
select has_function('public', 'create_mission_template_from_mission', array['uuid', 'uuid', 'text'], 'salvar a missão como modelo existe');
select ok(not has_function_privilege('anon', 'public.create_mission_template_from_mission(uuid, uuid, text)', 'execute'), 'anon não salva modelo');

-- A missão é travada antes de contar as tarefas: o `for share` espera o `for update` de quem cria tarefa, e a contagem
-- não deixa uma corrida chegar a 51.
select ok((select position('for share' in prosrc) between 1 and position('no máximo 50' in prosrc) from pg_proc
  where proname = 'create_mission_template_from_mission'), 'trava a missão antes de contar as tarefas');

-- ---------------------------------------------------------------------------------------
-- A líder salva na própria equipe: "Só eu", sem pessoa, com os dias contados do começo da missão.
select pg_temp.save_as('tpl', 'lead', 'eq1', 'Mutirão do bairro (modelo)');
select is((select title || '|' || coalesce(description, '') || '|' || owner_id::text || '|' || status from public.mission_templates where id = pg_temp.id('tpl')),
  'Mutirão do bairro (modelo)|Limpeza da praça|' || pg_temp.person('lead')::text || '|active', 'o modelo leva o título dado, a descrição da missão e quem salvou');
select is((select count(*)::int from public.mission_template_spheres where template_id = pg_temp.id('tpl')), 0, 'o modelo nasce "Só eu"');
select is((select count(*)::int from public.mission_template_tasks where template_id = pg_temp.id('tpl')), 2, 'a tarefa cancelada não entra');
select is((select t.position || '|' || coalesce(t.start_offset_days::text, '-') || '|' || t.due_offset_days || '|' || t.requires_approval || '|' || coalesce(t.description, '') from pg_temp.saved('tpl', 'Escolher o local') as t),
  '1|-|7|false|Ver com a vizinhança', 'sem início, só o prazo em dias desde o começo; a descrição vai junto');
select is((select t.position || '|' || t.start_offset_days || '|' || t.due_offset_days || '|' || t.requires_approval from pg_temp.saved('tpl', 'Divulgar nas redes') as t),
  '2|8|14|true', 'início e prazo em dias desde o começo, e a marca de aprovação');
select is((select array_agg(d.depends_on) from public.mission_template_dependencies as d where d.task_id = (pg_temp.saved('tpl', 'Divulgar nas redes')).id),
  array[(pg_temp.saved('tpl', 'Escolher o local')).id], 'a dependência entre tarefas copiadas vai; a da cancelada, não');
select is((select array_agg(i.title order by i.position) from public.mission_template_items as i where i.template_task_id = (pg_temp.saved('tpl', 'Divulgar nas redes')).id),
  array['Cartaz', 'Instagram'], 'os subitens vão na ordem, sem a marca de feito');

-- O começo da missão é o dia em que ela nasceu, ou a primeira data de tarefa, se vier antes.
update public.team_tasks set starts_on = '2027-02-27' where id = pg_temp.task(2);
select pg_temp.save_as('cedo', 'lead', 'eq1', 'Começou antes');
select is((select t.start_offset_days || '|' || t.due_offset_days from pg_temp.saved('cedo', 'Divulgar nas redes') as t), '0|16', 'a tarefa que começa antes do dia da missão vira o dia 0');
select is((select t.due_offset_days from pg_temp.saved('cedo', 'Escolher o local') as t), 9, 'as outras contam do mesmo dia 0');
update public.team_tasks set starts_on = '2027-03-09' where id = pg_temp.task(2);

-- A gestão estadual salva com a âncora no estado; quem não conduz a equipe, não.
select pg_temp.save_as('estado', 'est', 'sp', 'Do estado');
select is((select anchor_unit_id from public.mission_templates where id = pg_temp.id('estado')), pg_temp.unit('sp'), 'a gestão estadual salva com a âncora no estado');
select is(pg_temp.refused('est2', pg_temp.mission(), 'mg', 'De fora'), '42501 sem permissão para criar modelo aqui', 'a gestão de outro estado não salva');
select is(pg_temp.refused('m1', pg_temp.mission(), 'eq1', 'Do membro'), '42501 sem permissão para criar modelo aqui', 'membro sem liderança não salva');

-- A âncora precisa conter a equipe e ser um lugar onde a pessoa cria modelo.
select is(pg_temp.refused('lead', pg_temp.mission(), 'eq2', 'Outra equipe'), '42501 sem permissão para criar modelo aqui', 'a âncora precisa conter a equipe da missão');
select is(pg_temp.refused('lead', pg_temp.mission(), 'abc', 'Acima'), '42501 sem permissão para criar modelo aqui', 'a líder não cria modelo acima da equipe');
select is(pg_temp.refused('lead', gen_random_uuid(), 'eq1', 'Nada'), '42501 sem permissão para criar modelo aqui', 'missão que não existe: a mesma recusa, sem revelar');
select is(pg_temp.refused('lead', pg_temp.mission(), 'eq1', 'x'), '22023 título ou descrição do modelo inválidos', 'o título segue a regra do modelo');

-- Dias além de 365 ficam no 365; o início nunca passa do prazo.
update public.team_tasks set due_on = '2028-06-01', starts_on = '2028-05-01' where id = pg_temp.task(2);
select pg_temp.save_as('longa', 'lead', 'eq1', 'Longa');
select is((select t.start_offset_days || '|' || t.due_offset_days from pg_temp.saved('longa', 'Divulgar nas redes') as t), '365|365', 'dias acima de 365 ficam no limite do modelo');

-- No máximo 50 tarefas, como o modelo.
insert into public.team_tasks (mission_id, unit_id, title, created_by, due_on, status)
select pg_temp.mission(), pg_temp.unit('eq1'), 'Extra ' || g, pg_temp.person('lead'), '2027-03-20', 'todo' from generate_series(1, 49) as g;
select is(pg_temp.refused('lead', pg_temp.mission(), 'eq1', 'Grande demais'), '22023 no máximo 50 tarefas por modelo', 'missão com mais de 50 tarefas não vira modelo');

-- O modelo salvo segue as regras de quem lê: o membro não vê o "Só eu" da líder.
select pg_temp.login('m1');
set local role authenticated;
select is((select count(*)::int from public.mission_templates where id = pg_temp.id('tpl')), 0, 'o "Só eu" da líder não aparece para o membro');
reset role;

select * from finish();
rollback;
