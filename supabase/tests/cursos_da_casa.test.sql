-- Cursos da casa (#740, ADR 0026): abertura, link externo na janela, obrigatório só para a casa de origem, prazo por
-- gatilho e trilha. Pessoas fictícias, só nesta transação.
begin;
create extension if not exists pgtap with schema extensions;

select plan(72);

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
create function pg_temp.mine() returns text language sql stable as $$
  select coalesce(string_agg(r.key || ':' || m.required::text, ',' order by r.key), '')
  from public.my_activities() as m join refs as r on r.val = m.id where m.course
$$;
create function pg_temp.courses() returns text language sql stable as $$
  select coalesce(string_agg(r.key, ',' order by r.key), '') from public.house_courses() as c join refs as r on r.val = c.id
$$;
create function pg_temp.link(p_key text) returns text language sql stable as $$
  select c.url from public.house_courses() as c where c.id = pg_temp.ref(p_key)
$$;

-- 1. Criar ------------------------------------------------------------------------------------------
select pg_temp.act_as('lider');
select lives_ok($$ select pg_temp.course('video', 'video', 'house', 'https://youtu.be/abc123') $$, 'o líder cria um curso em vídeo só para a casa');
select lives_ok($$ select pg_temp.course('aberto', 'online', 'unit', 'https://meet.google.com/abc-defg-hij') $$, 'e uma aula online aberta às demais casas da regional');
select lives_ok($$ select pg_temp.course('sala', 'in_person', 'house', null, 'Auditório da sede') $$, 'e um encontro presencial');
select throws_ok($$ select pg_temp.course('x', 'video', 'house', 'https://youtu.be/abc', null, 'esparta') $$, '42501', null, 'líder criando curso de outra casa → negado');
select throws_ok($$ select pg_temp.course('x', 'video', 'house', 'https://youtu.be/abc', null, 'atenas', 'reg_b') $$, '42501', null, 'líder criando curso em outra região → negado');
select throws_ok($$ select pg_temp.course('x', 'video', 'state', 'https://youtu.be/abc') $$, '22023', null, 'abertura ao estado ainda não liberada');
select throws_ok($$ select pg_temp.course('x', 'video', 'todos', 'https://youtu.be/abc') $$, '22023', null, 'abertura desconhecida');
select throws_ok($$ select pg_temp.course('x', 'webinar', 'house', 'https://youtu.be/abc') $$, '22023', null, 'tipo desconhecido');

-- 2. Link e campos por tipo ---------------------------------------------------------------------------
select throws_ok($$ select pg_temp.course('x', 'video', 'house', 'http://youtu.be/abc') $$, '22023', null, 'link sem https → negado');
select throws_ok($$ select pg_temp.course('x', 'video', 'house', 'https://meet.google.com/abc') $$, '22023', null, 'vídeo com link de reunião → negado');
select throws_ok($$ select pg_temp.course('x', 'online', 'house', 'https://youtu.be/abc') $$, '22023', null, 'aula online com link de vídeo → negado');
select throws_ok($$ select pg_temp.course('x', 'video', 'house', 'https://youtube.com.golpe.example/v') $$, '22023', null, 'host parecido → negado');
select throws_ok($$ select pg_temp.course('x', 'video', 'house', 'https://youtube.com@golpe.example/v') $$, '22023', null, 'usuário no endereço → negado');
select throws_ok($$ select pg_temp.course('x', 'video', 'house', 'https://youtu.be/a b') $$, '22023', null, 'link com espaço → negado');
select throws_ok($$ select pg_temp.course('x', 'video', 'house', 'https://youtu.be/' || repeat('a', 300)) $$, '22023', null, 'link longo demais → negado');
select throws_ok($$ select pg_temp.course('x', 'video', 'house', null) $$, '22023', null, 'vídeo sem link → negado');
select throws_ok($$ select pg_temp.course('x', 'video', 'house', 'https://youtu.be/abc', 'Sala 2') $$, '22023', null, 'vídeo com local → negado');
select throws_ok($$ select pg_temp.course('x', 'in_person', 'house', 'https://meet.google.com/abc', 'Sala 2') $$, '22023', null, 'presencial com link → negado');
select throws_ok($$ select pg_temp.course('x', 'in_person', 'house') $$, '22023', null, 'presencial sem local → negado');
select throws_ok($$ select pg_temp.course('x', 'online', 'house', 'https://meet.google.com/abc', null, 'atenas', 'reg_a',
  now() + interval '2 days', now() + interval '1 day') $$, '22023', null, 'fim antes do início → negado');
select throws_ok($$ select pg_temp.course('x', 'online', 'house', 'https://meet.google.com/abc', null, 'atenas', 'reg_a',
  now() + interval '1 day', now() + interval '1 day 13 hours') $$, '22023', null, 'mais de 12 horas → negado');
select throws_ok($$ select pg_temp.course('x', 'online', 'house', 'https://meet.google.com/abc', null, 'atenas', 'reg_a',
  now() + interval '10 days', now() + interval '10 days 1 hour', current_date + 5) $$, '22023', null, 'prazo antes do dia do início → negado');

-- 3. Sem acesso direto ------------------------------------------------------------------------------
select throws_ok($$ select count(*) from public.activity_courses $$, '42501', null, 'nem o líder lê os detalhes direto (o link sai só pelas funções)');
select throws_ok($$ insert into public.activity_courses (activity_id, format, audience, url) values (pg_temp.ref('video'), 'video', 'unit', 'https://youtu.be/x') $$,
  '42501', null, 'sem escrita direta nos detalhes');
select pg_temp.act_as('ana');
select throws_ok($$ select pg_temp.course('x', 'video', 'house', 'https://youtu.be/abc') $$, '42501', null, 'membro comum não cria curso');

-- 4. Quem recebe e se é obrigatório -------------------------------------------------------------------
select is(pg_temp.mine(), 'aberto:true,sala:true,video:true', 'a casa de origem recebe os três, todos obrigatórios');
select pg_temp.act_as('bia');
select is(pg_temp.mine(), 'aberto:false', 'outra casa da mesma regional recebe só o aberto, como optativo');
select is((select count(*)::int from public.activities where id = pg_temp.ref('aberto')), 1, 'e lê a linha do curso aberto');
select is((select count(*)::int from public.activities where id = pg_temp.ref('video')), 0, 'mas não a do curso só da casa');
select is(pg_temp.courses(), 'aberto', 'em Minha casa, só o aberto');
select is((select required from public.house_courses() where id = pg_temp.ref('aberto')), false, 'marcado como optativo');
select is(
  (select array_agg(v order by v) from app.my_visible_activities() as v),
  (select array_agg(id order by id) from public.activities),
  'a leitura em lote bate com a política linha a linha');
select pg_temp.act_as('caio');
select is(pg_temp.mine(), '', 'outra regional não recebe nenhum');
select is(pg_temp.courses(), '', 'nem em Minha casa');

-- 5. Responder e confirmar -----------------------------------------------------------------------------
select pg_temp.act_as('bia');
select throws_ok($$ select public.start_activity(pg_temp.ref('aberto')) $$, '22023', null, 'antes do início da aula ninguém marca feito');
-- A aula começa (o horário volta a ser amanhã depois desta parte, para a janela do link abaixo).
reset role;
update public.activity_courses set starts_at = now() - interval '1 hour', ends_at = now() + interval '1 hour' where activity_id = pg_temp.ref('aberto');
select pg_temp.act_as('bia');
select lives_ok($$ select public.start_activity(pg_temp.ref('aberto')), public.deliver_activity(pg_temp.ref('aberto')) $$, 'quem é de outra casa marca feito no aberto');
select throws_ok($$ select public.start_activity(pg_temp.ref('video')) $$, '42501', null, 'e não responde o curso só da casa');
select pg_temp.act_as('lider2');
select throws_ok($$ select public.approve_activity_response(pg_temp.ref('aberto'), pg_temp.person('bia')) $$, '42501', null,
  'o líder da casa da pessoa não confirma curso de outra casa');
select pg_temp.act_as('lider');
select lives_ok($$ select public.approve_activity_response(pg_temp.ref('aberto'), pg_temp.person('bia')) $$, 'o líder da casa de origem confirma');
reset role;
update public.activity_courses set starts_at = date_trunc('day', now()) + interval '1 day 19 hours', ends_at = date_trunc('day', now()) + interval '1 day 21 hours'
where activity_id = pg_temp.ref('aberto');

-- 6. Janela do link ------------------------------------------------------------------------------------
select pg_temp.act_as('ana');
select is(pg_temp.link('video'), 'https://youtu.be/abc123', 'o vídeo mostra o link sempre');
select is(pg_temp.link('aberto'), null, 'a aula de amanhã ainda não mostra o link');
select is(pg_temp.link('sala'), null, 'o presencial não tem link');
select is((select place from public.house_courses() where id = pg_temp.ref('sala')), 'Auditório da sede', 'mas mostra o local');
select pg_temp.act_as('lider');
select is(pg_temp.link('aberto'), 'https://meet.google.com/abc-defg-hij', 'quem edita vê o link antes da hora');
reset role;
update public.activity_courses set starts_at = now() + interval '20 minutes', ends_at = now() + interval '2 hours' where activity_id = pg_temp.ref('aberto');
select pg_temp.act_as('ana');
select is(pg_temp.link('aberto'), 'https://meet.google.com/abc-defg-hij', '30 minutos antes o link aparece');
reset role;
update public.activity_courses set starts_at = now() - interval '2 hours', ends_at = now() - interval '10 minutes' where activity_id = pg_temp.ref('aberto');
select pg_temp.act_as('ana');
select is(pg_temp.link('aberto'), 'https://meet.google.com/abc-defg-hij', 'e continua até 15 minutos depois do fim');
reset role;
update public.activity_courses set ends_at = now() - interval '20 minutes' where activity_id = pg_temp.ref('aberto');
select pg_temp.act_as('ana');
select is(pg_temp.link('aberto'), null, 'depois disso some');

-- 7. Editar ------------------------------------------------------------------------------------------
select pg_temp.act_as('lider2');
select throws_ok($$ select public.update_course(pg_temp.ref('aberto'), 'Outro', null, current_date + 7, 'video', 'unit', 'https://youtu.be/x', null, null, null) $$,
  '42501', null, 'líder de outra casa não edita');
select pg_temp.act_as('ana');
select throws_ok($$ select public.update_course(pg_temp.ref('aberto'), 'Outro', null, current_date + 7, 'video', 'unit', 'https://youtu.be/x', null, null, null) $$,
  '42501', null, 'membro não edita');
select pg_temp.act_as('lider');
select lives_ok($$ select public.update_course(pg_temp.ref('aberto'), 'Gestão de crise 2', null, current_date + 9, 'video', 'house', 'https://www.youtube.com/watch?v=abc', null, null, null) $$,
  'o líder edita: vira vídeo só para a casa');
select is((select count(*)::int from public.activity_events where activity_id = pg_temp.ref('aberto') and event = 'course_updated'), 1, 'a edição fica na trilha');
select is((select count(*)::int from public.activity_events where activity_id = pg_temp.ref('aberto') and event = 'activity_due_changed'), 1, 'e a mudança de prazo também');
select lives_ok($$ select public.update_course(pg_temp.ref('aberto'), 'Gestão de crise 2', null, current_date + 9, 'video', 'house', 'https://www.youtube.com/watch?v=abc', null, null, null) $$,
  'salvar sem mudar nada');
select is((select count(*)::int from public.activity_events where activity_id = pg_temp.ref('aberto') and event in ('course_updated', 'activity_due_changed')), 2,
  'não grava evento quando nada mudou');
select is((select count(*)::int from public.activity_events where event = 'activity_created' and activity_id in (select val from refs)), 3, 'cada criação na trilha');
select pg_temp.act_as('bia');
select is(pg_temp.mine(), 'aberto:false', 'quem já respondeu continua vendo a própria resposta');
select is(pg_temp.link('aberto'), null, 'mas sem o link, que já não a alcança');
select pg_temp.act_as('caio');
select throws_ok($$ select public.update_course(pg_temp.ref('video'), 'Outro', null, current_date + 7, 'video', 'house', 'https://youtu.be/x', null, null, null) $$,
  '42501', null, 'quem não alcança o curso não edita');

-- 8. Prazo antes do início, por qualquer caminho ------------------------------------------------------
select pg_temp.act_as('lider');
select throws_ok($$ select public.set_activity_due(pg_temp.ref('sala'), current_date) $$, '22023', null, 'set_activity_due também não põe o prazo antes do início');
select lives_ok($$ select public.set_activity_due(pg_temp.ref('sala'), current_date + 3) $$, 'depois do início, pode');
select pg_temp.act_as('nat');
select throws_ok($$ select public.update_course(pg_temp.ref('video'), 'Outro', null, current_date + 7, 'video', 'house', 'https://youtu.be/x', null, null, null) $$,
  '42501', null, 'a Nacional não edita o curso da casa');

-- 9. Exportação ---------------------------------------------------------------------------------------
select pg_temp.act_as('lider');
select is((select count(*)::int from jsonb_array_elements(public.export_own_data() -> 'activities_created') as e where e -> 'course' ->> 'format' = 'in_person'), 1,
  'a exportação de quem criou traz os campos do curso');

-- 10. Novidades (#746): a tela deriva o aviso de `house_courses()`: optativo, aberto, sem resposta e de quem não edita.
create function pg_temp.invites() returns text language sql stable as $$
  select coalesce(string_agg(r.key || ':' || c.title || ':' || coalesce(c.place, '-') || ':' || coalesce(c.url, '-'), ',' order by r.key), '')
  from public.house_courses() as c join refs as r on r.val = c.id
  where not c.required and c.status = 'open' and c.response_status is null and not c.can_edit
$$;
select pg_temp.act_as('lider');
select lives_ok($$ select pg_temp.course('convite', 'in_person', 'unit', null, 'Auditório da sede') $$, 'o líder publica um encontro aberto');
select lives_ok($$ select pg_temp.course('aula', 'online', 'unit', 'https://meet.google.com/abc-defg-hij') $$, 'e uma aula online aberta');
select is(pg_temp.invites(), '', 'quem edita não recebe o aviso do próprio curso');
select pg_temp.act_as('ana');
select is(pg_temp.invites(), '', 'nem quem é da casa de origem');
select pg_temp.act_as('caio');
select is(pg_temp.invites(), '', 'nem quem é de outra regional');
select pg_temp.act_as('bia');
select is(pg_temp.invites(), 'aula:Gestão de crise:-:-,convite:Gestão de crise:Auditório da sede:-',
  'quem é de outra casa da regional recebe os dois, sem o link da aula');
select pg_temp.act_as('lider');
select lives_ok($$ select public.update_course(pg_temp.ref('convite'), 'Oratória', null, current_date + 7, 'in_person', 'unit', null, 'Sala 2',
  date_trunc('day', now()) + interval '2 days 19 hours', date_trunc('day', now()) + interval '2 days 21 hours') $$, 'o líder muda o título, o dia e o local');
select pg_temp.act_as('bia');
select is(pg_temp.invites(), 'aula:Gestão de crise:-:-,convite:Oratória:Sala 2:-', 'o aviso acompanha a edição');
select pg_temp.act_as('lider');
select lives_ok($$ select public.cancel_activity(pg_temp.ref('convite')) $$, 'o líder cancela o encontro');
select pg_temp.act_as('bia');
select is(pg_temp.invites(), 'aula:Gestão de crise:-:-', 'e o aviso some');

select * from finish();
rollback;
