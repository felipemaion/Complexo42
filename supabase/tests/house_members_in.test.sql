-- Membros da casa (#540, PR 7b): `public.house_members_in(casa, unidade)` devolve só os membros ativos da casa,
-- com vínculo de casa aberto e aceito e vínculo de território na unidade do papel ou abaixo, e só a quem coordena
-- essa casa nesse território. Dados fictícios.
begin;
create extension if not exists pgtap with schema extensions;

select plan(15);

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
  ('hc',  '00000000-0000-0000-0000-000000058801'),  -- coordenador da casa P na região ABC
  ('hcs', '00000000-0000-0000-0000-000000058802'),  -- coordenador da casa P no estado SP
  ('mon', '00000000-0000-0000-0000-000000058803'),  -- monitor da região ABC (sem papel de casa)
  ('spm', '00000000-0000-0000-0000-000000058804'),  -- gestor de SP
  ('a1',  '00000000-0000-0000-0000-000000058805'),  -- equipe 1, casa P
  ('a2',  '00000000-0000-0000-0000-000000058806'),  -- equipe 2, casa Q
  ('a3',  '00000000-0000-0000-0000-000000058807'),  -- equipe 1, casa P, conta suspensa
  ('a4',  '00000000-0000-0000-0000-000000058808'),  -- equipe 2, casa P, vínculo de casa ainda não aceito
  ('a5',  '00000000-0000-0000-0000-000000058809'),  -- equipe 2, casa P, saiu da casa
  ('z1',  '00000000-0000-0000-0000-00000005880a'),  -- equipe da ZL (outra região), casa P
  ('m1',  '00000000-0000-0000-0000-00000005880b');  -- equipe de MG, casa P
insert into auth.users (id, email) select id, name || '.588@exemplo.org' from people;
create function pg_temp.person(p_name text) returns uuid language sql stable as $$ select id from people where name = p_name $$;
create function pg_temp.login(p_name text) returns void language sql security definer as $$
  select set_config('request.jwt.claims', json_build_object('sub', pg_temp.person(p_name), 'role', 'authenticated')::text, true);
$$;
grant select on people to authenticated;

insert into public.profiles (id, display_name_enc, municipality_code, state_code, consent_version)
select id, 'v1.AAAAAAAAAAAAAAAA.BBBBBBBBBBBBBBBBBBBBBB', 3550308, 'SP', 'v1' from people;
insert into public.consent_acceptances (user_id, version) select id, 'v1' from public.profiles on conflict do nothing;
update public.profiles set access_status = 'active', status = 'active' where id in (select id from people);
update public.profiles set status = 'suspended' where id = pg_temp.person('a3');
insert into public.houses (key, active) values ('casa-p588', true), ('casa-q588', true) on conflict (key) do nothing;
insert into public.houses (key, active) select 'g-' || id::text, true from people on conflict do nothing;
insert into public.house_members (profile_id, house_key, join_method, joined_at, accepted_at, left_at)
select p.id,
       case when p.name = 'a2' then 'casa-q588' when p.name in ('a1', 'a3', 'a4', 'a5', 'z1', 'm1') then 'casa-p588' else 'g-' || p.id::text end,
       'self', now() - interval '20 days',
       case when p.name = 'a4' then null else now() - interval '19 days' end,
       case when p.name = 'a5' then now() - interval '1 day' end
from people as p on conflict do nothing;
delete from public.unit_members where profile_id in (select id from people);
insert into public.unit_members (unit_id, profile_id) values
  (pg_temp.unit('eq1'), pg_temp.person('a1')),
  (pg_temp.unit('eq2'), pg_temp.person('a2')),
  (pg_temp.unit('eq1'), pg_temp.person('a3')),
  (pg_temp.unit('eq2'), pg_temp.person('a4')),
  (pg_temp.unit('eq2'), pg_temp.person('a5')),
  (pg_temp.unit('eqz'), pg_temp.person('z1')),
  (pg_temp.unit('eqm'), pg_temp.person('m1'));
insert into public.role_assignments (profile_id, role, unit_id) values
  (pg_temp.person('mon'), 'monitor', pg_temp.unit('abc')),
  (pg_temp.person('spm'), 'manager', pg_temp.unit('sp'));
insert into public.role_assignments (profile_id, role, unit_id, house_key) values
  (pg_temp.person('hc'), 'house_coordinator', pg_temp.unit('abc'), 'casa-p588'),
  (pg_temp.person('hcs'), 'house_coordinator', pg_temp.unit('sp'), 'casa-p588');

-- Só quem está logado chama; anônimo, não.
select ok(not has_function_privilege('anon', 'public.house_members_in(text, uuid)', 'execute'), 'anônimo NÃO executa');
select ok(has_function_privilege('authenticated', 'public.house_members_in(text, uuid)', 'execute'), 'logado executa (a função recorta)');

set local role authenticated;

-- ---------------------------------------------------------------------------------------
-- Coordenador da casa P no ABC: só a1 (casa P, ativo, aceito, no ABC)
-- ---------------------------------------------------------------------------------------
select pg_temp.login('hc');
select set_eq($$ select profile_id from public.house_members_in('casa-p588', pg_temp.unit('abc')) $$,
  $$ select pg_temp.person('a1') $$,
  'coordenador do ABC vê só a1: nem outra casa (a2), nem suspenso (a3), nem não aceito (a4), nem quem saiu (a5), nem outra região (z1)');
select is((select unit_name from public.house_members_in('casa-p588', pg_temp.unit('abc'))), 'eq1', 'devolve o nome da unidade do vínculo');
select is_empty($$ select * from public.house_members_in('casa-p588', pg_temp.unit('sp')) $$, 'NÃO lê o estado: o papel dele é no ABC');
select is_empty($$ select * from public.house_members_in('casa-q588', pg_temp.unit('abc')) $$, 'NÃO lê outra casa no ABC, mesmo sendo monitor dele');
select is_empty($$ select * from public.house_members_in('casa-p588', pg_temp.unit('eq1')) $$, 'NÃO lê pela equipe: a unidade tem de ser a do papel');

-- ---------------------------------------------------------------------------------------
-- Coordenador da casa P em SP: a1 e z1 (todo o estado), não m1 (MG)
-- ---------------------------------------------------------------------------------------
select pg_temp.login('hcs');
select set_eq($$ select profile_id from public.house_members_in('casa-p588', pg_temp.unit('sp')) $$,
  $$ values (pg_temp.person('a1')), (pg_temp.person('z1')) $$,
  'coordenador de SP vê a1 e z1, NÃO m1 (MG)');
select is_empty($$ select * from public.house_members_in('casa-p588', pg_temp.unit('abc')) $$, 'NÃO lê pela região: o papel dele é no estado');

-- ---------------------------------------------------------------------------------------
-- Sem o papel de casa: nada (monitor e gestor têm as telas deles)
-- ---------------------------------------------------------------------------------------
select pg_temp.login('mon');
select is_empty($$ select * from public.house_members_in('casa-p588', pg_temp.unit('abc')) $$, 'monitor nomeado NÃO usa a lista da casa');
select pg_temp.login('spm');
select is_empty($$ select * from public.house_members_in('casa-p588', pg_temp.unit('sp')) $$, 'gestor de SP NÃO usa a lista da casa');
select pg_temp.login('a1');
select is_empty($$ select * from public.house_members_in('casa-p588', pg_temp.unit('abc')) $$, 'membro da casa NÃO usa a lista');

-- ---------------------------------------------------------------------------------------
-- Unidade do papel arquivada: nada
-- ---------------------------------------------------------------------------------------
reset role;
update public.units set status = 'archived' where id = pg_temp.unit('sp');
set local role authenticated;
select pg_temp.login('hcs');
select is_empty($$ select * from public.house_members_in('casa-p588', pg_temp.unit('sp')) $$, 'unidade do papel arquivada, NÃO lê');
reset role;
update public.units set status = 'active' where id = pg_temp.unit('sp');
set local role authenticated;

-- ---------------------------------------------------------------------------------------
-- Papel revogado ou conta suspensa: nada
-- ---------------------------------------------------------------------------------------
reset role;
update public.role_assignments set revoked_at = now() where profile_id = pg_temp.person('hc');
set local role authenticated;
select pg_temp.login('hc');
select is_empty($$ select * from public.house_members_in('casa-p588', pg_temp.unit('abc')) $$, 'revogado, NÃO lê');

reset role;
update public.profiles set status = 'suspended' where id = pg_temp.person('hcs');
set local role authenticated;
select pg_temp.login('hcs');
select is_empty($$ select * from public.house_members_in('casa-p588', pg_temp.unit('sp')) $$, 'suspenso, NÃO lê');

select * from finish();
rollback;
