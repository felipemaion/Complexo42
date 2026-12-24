-- Séries dos líderes de casa sem líder da mesma casa acima, para a Nacional (#823, ADR 0029 §2 e §6): quem entra na lista, quem
-- a lê e o que ela faz. Dados fictícios.
begin;
create extension if not exists pgtap with schema extensions;

select plan(32);

truncate public.badge_images, public.profile_badges, public.badges, public.questionnaire_data_grants, public.role_assignments, public.unit_members, public.series_trail_items, public.series_trail_links, public.series_trail_videos, public.series_events, public.house_members, public.news_reads, public.news,
  public.mission_template_items, public.mission_template_dependencies, public.mission_template_tasks, public.mission_template_spheres, public.mission_templates, public.team_task_items, public.team_task_dependencies, public.team_tasks, public.team_missions, public.unit_coverage, public.contact_requests, public.team_swap_requests, public.profile_region_overrides, public.relocation_requests, public.activity_link_checks, public.activity_response_links, public.activity_courses, public.activity_responses, public.activities, public.units;
delete from public.cycles;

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
select pg_temp.add_unit('region', 'sp', 'zl');
select pg_temp.add_unit('team', 'zl', 'eqz');

create temp table unit_ids (slug text primary key, id uuid not null);
insert into unit_ids select slug, id from public.units;
grant select on unit_ids to authenticated;
create function pg_temp.unit(p_slug text) returns uuid language sql stable as $$ select id from unit_ids where slug = p_slug $$;

create temp table people (name text primary key, id uuid not null unique);
insert into people values
  ('nat',   '00000000-0000-0000-0000-000000082301'),  -- gestora da Nacional
  ('spm',   '00000000-0000-0000-0000-000000082302'),  -- gestor de SP
  ('regm',  '00000000-0000-0000-0000-000000082303'),  -- gestor do ABC
  ('mon',   '00000000-0000-0000-0000-000000082304'),  -- monitor do ABC
  ('lsp',   '00000000-0000-0000-0000-000000082305'),  -- líder da casa em SP: ninguém da casa acima
  ('labc',  '00000000-0000-0000-0000-000000082306'),  -- líder da casa no ABC: abaixo de lsp
  ('lsp2',  '00000000-0000-0000-0000-000000082307'),  -- outro líder em SP, do mesmo nível de lsp
  ('lx',    '00000000-0000-0000-0000-000000082308'),  -- líder de casa sem séries
  ('ana',   '00000000-0000-0000-0000-000000082309');  -- membro da casa, sem papel  -- membro, casa sem séries, ABC
insert into auth.users (id, email) select id, name || '.605@exemplo.org' from people;
create function pg_temp.person(p_name text) returns uuid language sql stable as $$ select id from people where name = p_name $$;
create function pg_temp.login(p_name text) returns void language sql security definer as $$
  select set_config('request.jwt.claims', json_build_object('sub', pg_temp.person(p_name), 'role', 'authenticated')::text, true);
$$;
grant select on people to authenticated;

insert into public.profiles (id, display_name_enc, municipality_code, state_code, consent_version)
select id, 'v1.AAAAAAAAAAAAAAAA.BBBBBBBBBBBBBBBBBBBBBB', 3550308, 'SP', 'v1' from people;
insert into public.consent_acceptances (user_id, version) select id, app.current_consent_version() from public.profiles on conflict do nothing;
update public.profiles set access_status = 'active', status = 'active' where id in (select id from people);
insert into public.houses (key, active) values ('atenas', true), ('casa-x605', true) on conflict (key) do nothing;
insert into public.houses (key, active) select 'g-' || id::text, true from people on conflict do nothing;
insert into public.house_members (profile_id, house_key, join_method, joined_at, accepted_at)
select p.id,
       case when p.name in ('lsp', 'labc', 'lsp2', 'ana') then 'atenas' when p.name = 'lx' then 'casa-x605' else 'g-' || p.id::text end,
       'self', now() - interval '20 days', now() - interval '19 days'
from people as p on conflict do nothing;
delete from public.unit_members where profile_id in (select id from people);
insert into public.unit_members (unit_id, profile_id) select pg_temp.unit('eq1'), id from people;
insert into public.role_assignments (profile_id, role, unit_id) values
  (pg_temp.person('nat'), 'manager', pg_temp.unit('br')),
  (pg_temp.person('spm'), 'manager', pg_temp.unit('sp')),
  (pg_temp.person('regm'), 'manager', pg_temp.unit('abc')),
  (pg_temp.person('mon'), 'monitor', pg_temp.unit('abc'));
insert into public.role_assignments (profile_id, role, unit_id, house_key) values
  (pg_temp.person('lsp'), 'house_coordinator', pg_temp.unit('sp'), 'atenas'),
  (pg_temp.person('lsp2'), 'house_coordinator', pg_temp.unit('sp'), 'atenas'),
  (pg_temp.person('labc'), 'house_coordinator', pg_temp.unit('abc'), 'atenas'),
  (pg_temp.person('lx'), 'house_coordinator', pg_temp.unit('sp'), 'casa-x605');

insert into public.series_trail_houses (house_key, active_since) values ('atenas', now() - interval '19 days')
on conflict (house_key) do update set active_since = excluded.active_since;
create function pg_temp.enc() returns text language sql immutable as $$ select 'v1.AAAAAAAAAAAAAAAA.BBBBBBBBBBBBBBBBBBBBBB' $$;
grant execute on function pg_temp.enc() to authenticated;
create function pg_temp.listed() returns text language sql as $$
  select coalesce(string_agg(p.name, ',' order by p.name), '')
  from public.series_without_house_leader() as l join people as p on p.id = l.profile_id
$$;
grant execute on function pg_temp.listed() to authenticated;
create function pg_temp.waiting() returns integer language sql as $$
  select coalesce((select total from public.coordination_pending() where queue = 'series'), 0)
$$;
grant execute on function pg_temp.waiting() to authenticated;

select ok(not has_function_privilege('anon', 'public.series_without_house_leader()', 'execute'), 'anônimo não executa');
select ok(not has_function_privilege('authenticated', 'app.has_series_reviewer(uuid)', 'execute'), 'a regra interna não se chama pela API');

set local role authenticated;
select pg_temp.login('nat');
select is(pg_temp.listed(), 'lsp,lsp2', 'a Nacional vê os líderes sem líder da mesma casa acima; não o de baixo, o membro que tem líder nem o de casa sem séries');
select is((select level from public.series_without_house_leader() where profile_id = pg_temp.person('lsp')), 'd', 'com a série');
select is((select house_key || ':' || unit_name from public.series_without_house_leader() where profile_id = pg_temp.person('lsp')), 'atenas:sp', 'a casa e a unidade que lidera');
select ok((select in_trail and not has_video and delivered = 0 and erase_at is null from public.series_without_house_leader() where profile_id = pg_temp.person('lsp')), 'na trilha, sem vídeo e sem nada a conferir');
select is(pg_temp.waiting(), 0, 'sem envio, nada em "Para fazer agora"');

-- Só a Nacional
select pg_temp.login('spm');
select is(pg_temp.listed(), '', 'gestor de estado não vê');
select pg_temp.login('regm');
select is(pg_temp.listed(), '', 'gestor de região não vê');
select pg_temp.login('mon');
select is(pg_temp.listed(), '', 'monitor não vê');
select pg_temp.login('labc');
select is(pg_temp.listed(), '', 'líder de casa não vê');
select pg_temp.login('lsp');
select is(pg_temp.listed(), '', 'nem quem está na lista');

-- O que espera conferência vem primeiro
select lives_ok($$ select public.save_series_item('columns', '["nature","health","technology"]'::jsonb, true) $$, 'lsp entrega uma etapa');
select lives_ok($$ select public.save_series_item('analysis', to_jsonb(pg_temp.enc()), true) $$, 'e a análise');
select pg_temp.login('nat');
select is((select profile_id from public.series_without_house_leader() limit 1), pg_temp.person('lsp'), 'quem espera conferência vem primeiro');
select is((select delivered from public.series_without_house_leader() where profile_id = pg_temp.person('lsp')), 2, 'com quantas etapas esperam');
select ok((select erase_at > now() from public.series_without_house_leader() where profile_id = pg_temp.person('lsp')), 'e até quando conferir');
select is(pg_temp.waiting(), 1, '"Para fazer agora" conta trilhas, não etapas');
select pg_temp.login('spm');
select is(pg_temp.waiting(), 0, 'e só para a Nacional');
select pg_temp.login('nat');

-- A Nacional faz o que a tela oferece
select lives_ok(format($$ select public.set_series_video(%L, 'https://youtu.be/a') $$, pg_temp.person('lsp')), 'informa o vídeo');
select lives_ok(format($$ select public.review_series_item(%L, 'columns', 'incomplete') $$, pg_temp.person('lsp')), 'devolve');
select lives_ok(format($$ select public.review_series_item(%L, 'analysis', null) $$, pg_temp.person('lsp')), 'confirma');
select is((select delivered from public.series_without_house_leader() where profile_id = pg_temp.person('lsp')), 0, 'nada mais espera');
select is(pg_temp.waiting(), 0, 'nem em "Para fazer agora"');
select lives_ok(format($$ select public.set_series(%L, 'b', 'direct_entry') $$, pg_temp.person('lsp')), 'muda a série');
select ok((select level = 'b' and not in_trail and not overdue from public.series_without_house_leader() where profile_id = pg_temp.person('lsp')), 'fora da primeira série, segue na lista sem trilha');

-- A lista é o avesso de quem algum líder pode conferir
select pg_temp.login('lsp');
select ok(app.can_manage_series(pg_temp.person('labc')), 'o de baixo tem quem confira: o líder acima');
select ok(not app.can_manage_series(pg_temp.person('lsp2')), 'o do mesmo nível não');

-- Um líder acima, na raiz, tira os dois da lista; se perde o acesso ou o papel, eles voltam
reset role;
insert into public.role_assignments (profile_id, role, unit_id, house_key) values (pg_temp.person('ana'), 'house_coordinator', pg_temp.unit('br'), 'atenas');
set local role authenticated;
select pg_temp.login('nat');
select is(pg_temp.listed(), 'ana', 'com líder nacional da casa, só ele fica sem ninguém acima');
reset role;
update public.profiles set access_status = 'blocked' where id = pg_temp.person('ana');
set local role authenticated;
select is(pg_temp.listed(), 'lsp,lsp2', 'líder acima sem acesso não confere: os de baixo voltam');
reset role;
update public.profiles set access_status = 'active' where id = pg_temp.person('ana');
update public.role_assignments set revoked_at = now() where profile_id = pg_temp.person('ana');
set local role authenticated;
select is(pg_temp.listed(), 'lsp,lsp2', 'papel retirado também');

-- Quem ainda não aceitou a versão vigente do termo não tem dado de série lido por outro
reset role;
delete from public.consent_acceptances where user_id = pg_temp.person('lsp2');
set local role authenticated;
select is(pg_temp.listed(), 'lsp', 'sem o aceite vigente, fica fora da lista');

select * from finish();
rollback;
