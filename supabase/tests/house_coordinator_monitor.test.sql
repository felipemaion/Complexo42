-- Coordenador de casa da região como monitor da região (#582, ADR 0011 §6). Dados fictícios.
-- 1. Ganha o escopo de monitor só na região, e nada de gestor (fila de espera, bloqueio, conceder, estado).
-- 2. Vê exatamente o que um monitor nomeado da mesma região vê: nem mais, nem menos.
-- 3. Dono de missão nas equipes da região; revogado, a monitoria some e a missão é solta.
-- O coordenador de casa fora de região (estado) continua sem escopo. A unidade que deixa de ser região: matriz.
begin;
create extension if not exists pgtap with schema extensions;

select plan(33);

truncate public.badge_images, public.profile_badges, public.badges, public.questionnaire_data_grants, public.role_assignments, public.unit_members, public.house_members, public.news_reads, public.news,
  public.mission_template_items, public.mission_template_dependencies, public.mission_template_tasks, public.mission_template_spheres, public.mission_templates, public.team_task_items, public.team_task_dependencies, public.team_tasks, public.team_missions, public.unit_coverage, public.contact_requests, public.team_swap_requests, public.profile_region_overrides, public.relocation_requests, public.activity_link_checks, public.activity_response_links, public.activity_courses, public.activity_responses, public.activities, public.units, public.series_events, public.series_trail_items, public.series_trail_links, public.series_trail_videos;

create function pg_temp.add_unit(p_type text, p_parent text, p_slug text, p_state char(2) default null)
returns void language sql as $$
  insert into public.units (type_id, parent_id, slug, name, state_code, path)
  select t.id, (select u.id from public.units as u where u.slug = p_parent), p_slug, p_slug, p_state, p_slug::extensions.ltree
  from public.unit_types as t where t.key = p_type
$$;
--   br ─┬─ sp (SP) ─┬─ abc ─┬─ eq1
--       │           │       └─ eq2
--       │           └─ zl ──── eqz
--       └─ mg (MG) ──── central ──── eqm
select pg_temp.add_unit('national', null, 'br');
select pg_temp.add_unit('state', 'br', 'sp', 'SP');
select pg_temp.add_unit('region', 'sp', 'abc');
select pg_temp.add_unit('team', 'abc', 'eq1');
select pg_temp.add_unit('team', 'abc', 'eq2');
select pg_temp.add_unit('region', 'sp', 'zl');
select pg_temp.add_unit('team', 'zl', 'eqz');
select pg_temp.add_unit('state', 'br', 'mg', 'MG');
select pg_temp.add_unit('region', 'mg', 'central');
select pg_temp.add_unit('team', 'central', 'eqm');

create temp table unit_ids (slug text primary key, id uuid not null);
insert into unit_ids select slug, id from public.units;
grant select on unit_ids to authenticated;
create function pg_temp.unit(p_slug text) returns uuid language sql stable as $$ select id from unit_ids where slug = p_slug $$;

create temp table people (name text primary key, id uuid not null unique);
insert into people values
  ('hc',   '00000000-0000-0000-0000-000000058201'),  -- coordenador da casa P na região ABC
  ('mon',  '00000000-0000-0000-0000-000000058202'),  -- monitor nomeado da região ABC (a régua)
  ('hcs',  '00000000-0000-0000-0000-000000058203'),  -- coordenador da casa P no estado SP
  ('spm',  '00000000-0000-0000-0000-000000058204'),  -- gestor de SP
  ('a1',   '00000000-0000-0000-0000-000000058205'),  -- equipe 1, casa P
  ('a2',   '00000000-0000-0000-0000-000000058206'),  -- equipe 2, casa Q
  ('a3',   '00000000-0000-0000-0000-000000058207'),  -- equipe 1, casa P, conta suspensa
  ('w1',   '00000000-0000-0000-0000-000000058208'),  -- equipe 1, casa P, na espera
  ('z1',   '00000000-0000-0000-0000-000000058209'),  -- equipe da ZL (outra região), casa P
  ('m1',   '00000000-0000-0000-0000-00000000058a'),  -- equipe de MG, casa P
  ('mm',   '00000000-0000-0000-0000-00000000058b');  -- monitor de MG (papel fora da região)
insert into auth.users (id, email) select id, name || '.582@exemplo.org' from people;
create function pg_temp.person(p_name text) returns uuid language sql stable as $$ select id from people where name = p_name $$;
-- `security definer`: troca de pessoa também com o papel `authenticated` ativo.
create function pg_temp.login(p_name text) returns void language sql security definer as $$
  select set_config('request.jwt.claims', json_build_object('sub', pg_temp.person(p_name), 'role', 'authenticated')::text, true);
$$;
grant select on people to authenticated;

insert into public.profiles (id, display_name_enc, municipality_code, state_code, consent_version)
select id, 'v1.AAAAAAAAAAAAAAAA.BBBBBBBBBBBBBBBBBBBBBB', 3550308, 'SP', 'v1' from people;
insert into public.consent_acceptances (user_id, version) select id, 'v1' from public.profiles on conflict do nothing;
update public.profiles set access_status = 'active', status = 'active' where id in (select id from people);
update public.profiles set access_status = 'waitlisted' where id = pg_temp.person('w1');
update public.profiles set status = 'suspended' where id = pg_temp.person('a3');
-- Casas: P e Q; quem coordena tem uma casa só dele (membro de verdade exige casa aceita).
insert into public.houses (key, active) values ('casa-p582', true), ('casa-q582', true) on conflict (key) do nothing;
insert into public.houses (key, active) select 'g-' || id::text, true from people on conflict do nothing;
insert into public.house_members (profile_id, house_key, join_method, joined_at, accepted_at)
select p.id, case when p.name = 'a2' then 'casa-q582' when p.name in ('a1', 'a3', 'w1', 'z1', 'm1') then 'casa-p582' else 'g-' || p.id::text end,
       'self', now() - interval '20 days', now() - interval '19 days'
from people as p on conflict do nothing;
delete from public.unit_members where profile_id in (select id from people);
insert into public.unit_members (unit_id, profile_id) values
  (pg_temp.unit('eq1'), pg_temp.person('a1')),
  (pg_temp.unit('eq2'), pg_temp.person('a2')),
  (pg_temp.unit('eq1'), pg_temp.person('a3')),
  (pg_temp.unit('eq1'), pg_temp.person('w1')),
  (pg_temp.unit('eqz'), pg_temp.person('z1')),
  (pg_temp.unit('eqm'), pg_temp.person('m1'));
insert into public.role_assignments (profile_id, role, unit_id) values
  (pg_temp.person('mon'), 'monitor', pg_temp.unit('abc')),
  (pg_temp.person('spm'), 'manager', pg_temp.unit('sp')),
  (pg_temp.person('mm'), 'monitor', pg_temp.unit('central'));
insert into public.role_assignments (profile_id, role, unit_id, house_key) values
  (pg_temp.person('hc'), 'house_coordinator', pg_temp.unit('abc'), 'casa-p582'),
  (pg_temp.person('hcs'), 'house_coordinator', pg_temp.unit('sp'), 'casa-p582');

set local role authenticated;

-- ---------------------------------------------------------------------------------------
-- 1. Monitor só na região, nada de gestor
-- ---------------------------------------------------------------------------------------
select pg_temp.login('hc');
select set_eq($$ select unit_id, role from app.my_scopes() $$, $$ values (pg_temp.unit('abc'), 'monitor') $$,
  'o coordenador de casa da região tem o escopo de monitor da região, e só ele');
select ok(app.can_manage_unit(pg_temp.unit('abc')) and app.can_manage_unit(pg_temp.unit('eq1')),
  'gerencia a região e as equipes dela');
select ok(not app.can_manage_unit(pg_temp.unit('sp')), 'NÃO gerencia o estado');
select ok(not app.can_manage_unit(pg_temp.unit('zl')) and not app.can_manage_unit(pg_temp.unit('eqz')),
  'NÃO gerencia outra região nem as equipes dela');
select ok(not app.can_manage_unit(pg_temp.unit('central')), 'NÃO gerencia região de outro estado');
select lives_ok($$ select public.create_team(pg_temp.unit('abc'), 'Equipe nova 582') $$, 'cria equipe na região');
select throws_ok($$ select public.create_team(pg_temp.unit('zl'), 'Equipe fora 582') $$, '42501', null,
  'NÃO cria equipe em outra região');
select throws_ok($$ select public.create_team(pg_temp.unit('sp'), 'Equipe estadual 582') $$, '42501', null,
  'NÃO cria equipe estadual');
select throws_ok($$ select public.create_region(pg_temp.unit('sp'), 'Região nova 582') $$, '42501', null,
  'NÃO cria região');
select ok(not app.can_decide_access(pg_temp.person('w1')), 'NÃO decide a fila de espera');
select is((select count(*) from public.list_waitlist(50, null, null)), 0::bigint, 'NÃO vê a fila de espera');
select ok(not app.can_block_member(pg_temp.person('a1')), 'NÃO bloqueia membro');
select is(
  array[app.can_grant_role('monitor', pg_temp.unit('eq1'), pg_temp.person('a1')),
        app.can_grant_role('manager', pg_temp.unit('eq1'), pg_temp.person('a1')),
        app.can_grant_role('spokesperson', pg_temp.unit('eq1'), pg_temp.person('a1')),
        app.can_grant_role('house_coordinator', pg_temp.unit('eq1'), pg_temp.person('a1'))],
  array[false, false, false, false],
  'can_grant_role = false: NÃO concede monitor, gestor, porta-voz nem coordenador de casa');
select is_empty($$ select 1 from public.role_assignments where unit_id not in (pg_temp.unit('abc'), pg_temp.unit('eq1'), pg_temp.unit('eq2')) $$,
  'NÃO lê papel fora da região');
select lives_ok($$ select * from public.member_map('rmsp') $$, 'abre o mapa dos membros');

-- O coordenador de casa do estado não vira monitor de nada.
select pg_temp.login('hcs');
select is_empty($$ select 1 from app.my_scopes() $$, 'coordenador de casa do estado: sem escopo de monitor');
select ok(not app.can_manage_unit(pg_temp.unit('abc')), 'coordenador de casa do estado NÃO gerencia a região');
select throws_ok($$ select * from public.member_map('rmsp') $$, '42501', null, 'coordenador de casa do estado NÃO abre o mapa');

-- ---------------------------------------------------------------------------------------
-- 2. Os mesmos dados pessoais que um monitor nomeado da região
-- ---------------------------------------------------------------------------------------
create temp table seen (actor text, what text, target text, extra text);
grant insert, select on seen to authenticated;
create function pg_temp.collect(p_actor text) returns void language plpgsql as $$
begin
  perform pg_temp.login(p_actor);
  insert into seen
  select p_actor, op, t.name, null
  from people as t
  cross join (values ('profile'), ('whatsapp'), ('email'), ('social'), ('photo'), ('quest_data')) as o (op)
  where t.name not in ('hc', 'mon')
    and case op
          when 'profile' then app.can_view_profile(t.id)
          when 'photo' then app.can_view_photo(t.id)
          when 'quest_data' then app.can_read_questionnaire_data(t.id)
          else app.can_view_contact(t.id, op)
        end;
  insert into seen select p_actor, 'profiles', p.id::text, null from public.profiles as p
    where p.id not in (pg_temp.person('hc'), pg_temp.person('mon'));
  insert into seen select p_actor, 'background', b.profile_id::text, null from public.profile_background as b;
  insert into seen select p_actor, 'unit_members', m.profile_id::text, m.unit_id::text from public.unit_members as m;
  insert into seen select p_actor, 'house_members', h.profile_id::text, h.house_key from public.house_members as h
    where h.profile_id not in (pg_temp.person('hc'), pg_temp.person('mon'));
  insert into seen select p_actor, 'roles', r.profile_id::text, r.role from public.role_assignments as r
    where r.profile_id not in (pg_temp.person('hc'), pg_temp.person('mon'));
end;
$$;
grant execute on function pg_temp.collect(text) to authenticated;
select pg_temp.collect('hc');
select pg_temp.collect('mon');
select set_eq(
  $$ select what, target, extra from seen where actor = 'hc' and what in ('profile', 'whatsapp', 'email', 'social', 'photo', 'quest_data') $$,
  $$ select what, target, extra from seen where actor = 'mon' and what in ('profile', 'whatsapp', 'email', 'social', 'photo', 'quest_data') $$,
  'perfil, contato (whatsapp, e-mail, redes), foto e questionário: o mesmo que o monitor nomeado');
select set_eq($$ select target from seen where actor = 'hc' and what = 'profiles' $$,
  $$ select target from seen where actor = 'mon' and what = 'profiles' $$, 'perfis pela RLS: os mesmos');
select set_eq($$ select target from seen where actor = 'hc' and what = 'background' $$,
  $$ select target from seen where actor = 'mon' and what = 'background' $$, 'formação pela RLS: a mesma');
select set_eq($$ select target, extra from seen where actor = 'hc' and what = 'unit_members' $$,
  $$ select target, extra from seen where actor = 'mon' and what = 'unit_members' $$, 'vínculos de equipe: os mesmos');
select set_eq($$ select target, extra from seen where actor = 'hc' and what = 'house_members' $$,
  $$ select target, extra from seen where actor = 'mon' and what = 'house_members' $$, 'vínculos de casa: os mesmos');
select set_eq($$ select target, extra from seen where actor = 'hc' and what = 'roles' $$,
  $$ select target, extra from seen where actor = 'mon' and what = 'roles' $$, 'papéis de terceiros: os mesmos');
-- Controle: a régua não é vazia nem passa da região.
select ok(exists (select 1 from seen where actor = 'hc' and what = 'profile' and target = 'a2'),
  'controle: vê o perfil de outra casa na região (a2)');
select ok(not exists (select 1 from seen where actor in ('hc', 'mon') and what = 'profile' and target in ('z1', 'm1')),
  'controle: NÃO vê o perfil de quem é de outra região, mesmo da casa dele (z1, m1)');

-- ---------------------------------------------------------------------------------------
-- 3. Dono de missão e revogação
-- ---------------------------------------------------------------------------------------
create temp table ids (name text primary key, id uuid);
grant insert, select on ids to authenticated;
select pg_temp.login('spm');
select lives_ok(
  $$ insert into ids select 'mis1', public.create_team_mission(pg_temp.unit('eq1'), 'Missão 582', null, pg_temp.person('hc'), current_date + 30) $$,
  'o coordenador de casa da região pode ser dono de missão numa equipe da região');
select throws_ok(
  $$ select public.create_team_mission(pg_temp.unit('eqz'), 'Missão fora 582', null, pg_temp.person('hc'), current_date + 30) $$,
  '22023', null, 'NÃO pode ser dono de missão em equipe de outra região');

reset role;
update public.role_assignments set revoked_at = now() where profile_id = pg_temp.person('hc') and role = 'house_coordinator';
select is((select owner_id from public.team_missions where id = (select id from ids where name = 'mis1')), null::uuid,
  'revogado o coordenador de casa, a missão dele na região fica sem dono');
set local role authenticated;
select pg_temp.login('hc');
select is_empty($$ select 1 from app.my_scopes() $$, 'revogado, a monitoria some');
select ok(not app.can_manage_unit(pg_temp.unit('eq1')), 'revogado, NÃO gerencia a equipe');
select ok(not app.can_view_profile(pg_temp.person('a2')), 'revogado, NÃO vê o perfil de outra casa');
select throws_ok($$ select * from public.member_map('rmsp') $$, '42501', null, 'revogado, NÃO abre o mapa');

select * from finish();
rollback;
