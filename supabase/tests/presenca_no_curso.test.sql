-- Presença no curso presencial (#741): quem conduz marca, a pessoa vê a própria, ninguém mais lê. Pessoas fictícias.
begin;
create extension if not exists pgtap with schema extensions;

select plan(24);

truncate public.badge_images, public.profile_badges, public.badges, public.news_reads, public.news, public.questionnaire_data_grants,
  public.role_assignments, public.unit_members, public.contact_requests, public.team_swap_requests, public.house_members, public.mission_template_items, public.mission_template_dependencies, public.mission_template_tasks, public.mission_template_spheres, public.mission_templates, public.team_task_items, public.team_task_dependencies, public.team_tasks,
  public.team_missions, public.unit_coverage, public.profile_region_overrides, public.activity_link_checks, public.activity_response_links, public.course_attendance, public.activity_courses, public.activity_responses, public.activities, public.units;

create function pg_temp.add_unit(p_type text, p_parent text, p_slug text, p_state char(2) default null) returns void language sql as $$
  insert into public.units (type_id, parent_id, slug, name, state_code, path)
  select t.id, u.id, p_slug, p_slug, p_state, (coalesce(u.path::text || '.', '') || p_slug)::extensions.ltree
  from public.unit_types as t left join public.units as u on u.slug = p_parent where t.key = p_type
$$;
select pg_temp.add_unit('national', null, 'br');
select pg_temp.add_unit('state', 'br', 'sp', 'SP');
select pg_temp.add_unit('region', 'sp', 'reg_a');
select pg_temp.add_unit('region', 'sp', 'reg_b');
select pg_temp.add_unit('team', 'reg_a', 'team_a');

create temp table people (name text primary key, id uuid not null unique, house text, unit text);
insert into people values
  ('ana',    '00000000-0000-0000-0000-000000074001', 'atenas',  'reg_a'),  -- da casa de origem
  ('bia',    '00000000-0000-0000-0000-000000074002', 'esparta', 'team_a'), -- outra casa, mesma regional
  ('caio',   '00000000-0000-0000-0000-000000074003', 'esparta', 'reg_b'),  -- outra casa, outra regional
  ('lider',  '00000000-0000-0000-0000-000000074004', 'atenas',  'reg_a'),  -- líder de Atenas em reg_a
  ('lider2', '00000000-0000-0000-0000-000000074005', 'esparta', 'reg_a'),  -- líder de Esparta em reg_a
  ('nat',    '00000000-0000-0000-0000-000000074006', 'esparta', null);     -- gestão da raiz
grant select on people to authenticated;

insert into auth.users (id, email) select id, name || '740@exemplo.org' from people;
insert into public.profiles (id, display_name_enc, municipality_code, consent_version)
select id, 'v1.AAAAAAAAAAAAAAAA.' || rpad(name, 22, 'x'), 3550308, 'v1' from people;
update public.profiles set access_status = 'active', status = 'active';
insert into public.consent_acceptances (user_id, version) select id, app.current_consent_version() from people;
insert into public.house_members (profile_id, house_key, join_method, joined_at, accepted_at)
select id, house, 'self', now() - interval '8 days', now() - interval '8 days' from people;
delete from public.unit_members;
insert into public.unit_members (unit_id, profile_id)
select u.id, p.id from people as p join public.units as u on u.slug = p.unit;
insert into public.role_assignments (profile_id, role, unit_id)
select p.id, 'manager', u.id from people as p, public.units as u where p.name = 'nat' and u.slug = 'br';
insert into public.role_assignments (profile_id, role, unit_id, house_key)
select p.id, 'house_coordinator', u.id, p.house from people as p, public.units as u
where p.name in ('lider', 'lider2') and u.slug = 'reg_a';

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
-- Cria o curso e guarda o id com um apelido. Online e presencial começam amanhã, das 19h às 21h.
create function pg_temp.course(
  p_key text, p_format text, p_audience text, p_url text default null, p_place text default null,
  p_house text default 'atenas', p_unit text default 'reg_a', p_starts timestamptz default null, p_ends timestamptz default null,
  p_due date default current_date + 7
) returns void language sql as $$
  insert into refs values (p_key, public.create_course(pg_temp.ref(p_unit), p_house, 'Gestão de crise', 'Curso curto.', p_due,
    p_format, p_audience, p_url, p_place,
    coalesce(p_starts, case when p_format <> 'video' then date_trunc('day', now()) + interval '1 day 19 hours' end),
    coalesce(p_ends, case when p_format <> 'video' then date_trunc('day', now()) + interval '1 day 21 hours' end)))
$$;
create function pg_temp.mark(p_course text, p_person text, p_value text) returns text language sql as $$
  select format('select public.set_course_attendance(%L, %L::jsonb)', pg_temp.ref(p_course),
    format('{"%s": %s}', pg_temp.person(p_person), p_value))
$$;
grant execute on function pg_temp.mark(text, text, text), pg_temp.ref(text), pg_temp.person(text) to authenticated;

select ok(not has_function_privilege('anon', 'public.set_course_attendance(uuid, jsonb)', 'execute'), 'anônimo não marca');
select ok(not has_table_privilege('authenticated', 'public.course_attendance', 'select'), 'a presença não se lê pela API');

select pg_temp.act_as('lider');
select pg_temp.course('pres', 'in_person', 'unit', p_place => 'Sede da região');
select pg_temp.course('video', 'video', 'house', p_url => 'https://youtu.be/abc');
select throws_ok(pg_temp.mark('pres', 'ana', 'true'), '42501', null, 'antes do início ninguém marca');
reset role;
update public.activity_courses set starts_at = now() - interval '2 hours', ends_at = now() - interval '1 hour'
where activity_id = pg_temp.ref('pres');

select pg_temp.act_as('lider');
select is((select count(*)::int from public.course_attendance_list(pg_temp.ref('pres'))), 1, 'a lista é a da casa, sem quem marca');
select throws_ok(pg_temp.mark('video', 'ana', 'true'), '42501', null, 'vídeo não tem presença');
select throws_ok(pg_temp.mark('pres', 'lider', 'true'), '42501', null, 'ninguém marca a própria');
select throws_ok(pg_temp.mark('pres', 'bia', 'true'), '42501', null, 'de outra casa e sem resposta não está na lista');
select throws_ok(pg_temp.mark('pres', 'ana', '"sim"'), '22023', null, 'só verdadeiro, falso ou nulo');
select lives_ok(pg_temp.mark('pres', 'ana', 'true'), 'marca presente');
select is((select present from public.course_attendance_list(pg_temp.ref('pres'))), true, 'a lista mostra a marca');

select pg_temp.act_as('lider2');
select throws_ok(pg_temp.mark('pres', 'ana', 'false'), '42501', null, 'líder de outra casa não marca');
select throws_ok(format('select * from public.course_attendance_list(%L)', pg_temp.ref('pres')), '42501', null, 'nem vê a lista');

select pg_temp.act_as('ana');
select throws_ok(pg_temp.mark('pres', 'ana', 'true'), '42501', null, 'a própria pessoa não marca');
select is((select present from public.my_course_attendance()), true, 'e vê a própria');
select is((select jsonb_array_length(public.export_own_data() -> 'course_attendance')), 1, 'a exportação leva');
select pg_temp.act_as('bia');
select is((select count(*)::int from public.my_course_attendance()), 0, 'outra pessoa não vê a de ninguém');

-- "Faltou": a presença é a prova. Um "feito" ainda não confirmado volta atrás e não se marca de novo; corrigida, libera.
reset role;
delete from public.activity_responses where activity_id = pg_temp.ref('pres');
select pg_temp.act_as('ana');
select public.start_activity(pg_temp.ref('pres'));
select public.deliver_activity(pg_temp.ref('pres'));
select pg_temp.act_as('lider');
select lives_ok(pg_temp.mark('pres', 'ana', 'false'), 'marca falta');
reset role;
select is((select status from public.activity_responses where activity_id = pg_temp.ref('pres')), 'doing', 'o feito sem confirmação volta atrás');
select pg_temp.act_as('ana');
select throws_ok(format('select public.deliver_activity(%L)', pg_temp.ref('pres')), '22023', null, 'quem faltou não marca feito');
select pg_temp.act_as('lider');
select lives_ok(pg_temp.mark('pres', 'ana', 'true'), 'o condutor corrige');
select pg_temp.act_as('ana');
select lives_ok(format('select public.deliver_activity(%L)', pg_temp.ref('pres')), 'presente, marca feito');

select pg_temp.act_as('lider');
select lives_ok(pg_temp.mark('pres', 'ana', 'null'), 'apaga a marca');
reset role;
select is((select count(*)::int from public.course_attendance), 0, 'sem marca, sem linha');
delete from auth.users where id = pg_temp.person('ana');
select is((select count(*)::int from public.course_attendance where profile_id = pg_temp.person('ana')), 0, 'excluir a conta leva a presença');

select * from finish();
rollback;
