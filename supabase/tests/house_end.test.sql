-- Encerrar o vínculo de casa (#702, ADR 0017): `public.end_house_membership(pessoa)` encerra o vínculo aberto e aceito
-- de quem a coordenação alcança (o coordenador da casa pela casa e pelo território; monitor e gestor pelo escopo),
-- nunca o próprio, e grava `house_ended` no audit_log. O UPDATE direto em `house_members` não existe mais: todo
-- encerramento passa pela auditoria. A pessoa escolhe outra casa na hora; voltar para a MESMA casa continua só com a
-- coordenação (C7602). A lista da casa diz quem tem papel ativo (a tela avisa que a pessoa perde a coordenação), e o
-- coordenador de equipe que fica sem casa sai da regra da casa. Quem encerra precisa alcançar TODOS os papéis ativos da
-- pessoa (revisão do #718): de baixo ou do lado ninguém tira a coordenação de ninguém. Dados fictícios.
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
select pg_temp.add_unit('team', 'abc', 'eqa');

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
  ('m1',  '00000000-0000-0000-0000-00000005880b'),  -- equipe de MG, casa P
  ('nat', '00000000-0000-0000-0000-00000005880c'),  -- gestora da Nacional; mora na equipe 2, casa P
  ('nat2','00000000-0000-0000-0000-00000005880d'),  -- outro gestor da Nacional; equipe 2, casa P
  ('spm2','00000000-0000-0000-0000-00000005880e'),  -- outro gestor de SP; equipe 2, casa P
  ('hc2', '00000000-0000-0000-0000-00000005880f'),  -- outro coordenador da casa P no ABC; equipe 2, casa P
  ('mar', '00000000-0000-0000-0000-000000058810'),  -- monitor da equipe arquivada
  ('ar1', '00000000-0000-0000-0000-000000058811');  -- equipe arquivada, casa P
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
       case when p.name = 'a2' then 'casa-q588' when p.name in ('a1', 'a3', 'a4', 'a5', 'z1', 'm1', 'nat', 'nat2', 'spm2', 'hc2', 'ar1') then 'casa-p588' else 'g-' || p.id::text end,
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
  (pg_temp.unit('eqm'), pg_temp.person('m1')),
  (pg_temp.unit('eq2'), pg_temp.person('nat')),
  (pg_temp.unit('eq2'), pg_temp.person('nat2')),
  (pg_temp.unit('eq2'), pg_temp.person('spm2')),
  (pg_temp.unit('eq2'), pg_temp.person('hc2')),
  (pg_temp.unit('eqa'), pg_temp.person('ar1'));
insert into public.role_assignments (profile_id, role, unit_id) values
  (pg_temp.person('mon'), 'monitor', pg_temp.unit('abc')),
  (pg_temp.person('spm'), 'manager', pg_temp.unit('sp'));
insert into public.role_assignments (profile_id, role, unit_id, house_key) values
  (pg_temp.person('hc'), 'house_coordinator', pg_temp.unit('abc'), 'casa-p588'),
  (pg_temp.person('hcs'), 'house_coordinator', pg_temp.unit('sp'), 'casa-p588'),
  (pg_temp.person('hc2'), 'house_coordinator', pg_temp.unit('abc'), 'casa-p588');
insert into public.role_assignments (profile_id, role, unit_id) values
  (pg_temp.person('nat'), 'manager', pg_temp.unit('br')),
  (pg_temp.person('nat2'), 'manager', pg_temp.unit('br')),
  (pg_temp.person('spm2'), 'manager', pg_temp.unit('sp')),
  (pg_temp.person('mar'), 'monitor', pg_temp.unit('eqa'));
-- A equipe arquivada: o papel de monitor nela, mesmo sem revogar, não vale para encerrar.
update public.units set status = 'archived' where slug = 'eqa';

-- a1 tem papel ativo (porta-voz da equipe 1, abaixo do coordenador da casa no ABC) e coordena a equipe 1; a casa P
-- cumpre o papel de coordenador de equipe.
insert into public.role_assignments (profile_id, role, unit_id) values (pg_temp.person('a1'), 'spokesperson', pg_temp.unit('eq1'));
update public.unit_members set member_role = 'lead' where profile_id = pg_temp.person('a1');
update public.houses set team_role = null where team_role = 'lead';
update public.houses set team_role = 'lead' where key = 'casa-p588';

-- ---------------------------------------------------------------------------------------
-- Privilégios: a RPC é de quem está logado; o UPDATE direto acabou
-- ---------------------------------------------------------------------------------------
select ok(not has_function_privilege('anon', 'public.end_house_membership(uuid)', 'execute'), 'anônimo NÃO executa');
select ok(has_function_privilege('authenticated', 'public.end_house_membership(uuid)', 'execute'), 'logado executa (a função confere o escopo)');
select ok(not has_column_privilege('authenticated', 'public.house_members', 'left_at', 'update'),
  'ninguém grava left_at pela API: o encerramento é só pela RPC, que audita');

set local role authenticated;

-- A lista da casa diz quem tem papel ativo, para a confirmação avisar.
select pg_temp.login('hc');
select is((select has_role from public.house_members_in('casa-p588', pg_temp.unit('abc')) where profile_id = pg_temp.person('a1')), true,
  'a lista marca quem tem papel ativo');
select pg_temp.login('mon');
select is((select house_fits from public.team_member_roles(pg_temp.unit('eq1')) where profile_id = pg_temp.person('a1')), true,
  'antes: a1 coordena a equipe dentro da regra da casa');
select pg_temp.login('a1');
select throws_ok($$ update public.house_members set left_at = now() where profile_id = pg_temp.person('a1') $$, '42501', null,
  'o UPDATE direto é recusado');

-- ---------------------------------------------------------------------------------------
-- Quem NÃO encerra
-- ---------------------------------------------------------------------------------------
select pg_temp.login('hc');
select throws_ok($$ select public.end_house_membership(pg_temp.person('hc')) $$, '42501', null, 'ninguém encerra o próprio vínculo');
select throws_ok($$ select public.end_house_membership(pg_temp.person('z1')) $$, '42501', null, 'coordenador da casa P no ABC NÃO encerra quem é da ZL');
select throws_ok($$ select public.end_house_membership(pg_temp.person('a2')) $$, '42501', null, 'NEM quem é de outra casa no ABC');
select throws_ok($$ select public.end_house_membership(pg_temp.person('a4')) $$, '42501', null, 'NEM um vínculo ainda sem aceite');
select throws_ok($$ select public.end_house_membership(null) $$, '42501', null, 'sem pessoa, recusa');
select pg_temp.login('a2');
select throws_ok($$ select public.end_house_membership(pg_temp.person('a1')) $$, '42501', null, 'membro sem papel NÃO encerra');

-- De baixo ou do lado ninguém tira a coordenação de ninguém (revisão do #718): quem encerra alcança TODOS os papéis.
select pg_temp.login('mon');
select throws_ok($$ select public.end_house_membership(pg_temp.person('nat')) $$, '42501', null,
  'monitor do ABC NÃO encerra a gestora da Nacional que mora no ABC');
select pg_temp.login('hc');
select throws_ok($$ select public.end_house_membership(pg_temp.person('spm2')) $$, '42501', null,
  'coordenador da casa P no ABC NÃO encerra o gestor de SP que é da casa e mora no ABC');
select throws_ok($$ select public.end_house_membership(pg_temp.person('hc2')) $$, '42501', null,
  'NEM outro coordenador da casa P no mesmo ABC (par não encerra par)');
select pg_temp.login('spm');
select throws_ok($$ select public.end_house_membership(pg_temp.person('spm2')) $$, '42501', null, 'gestor de SP NÃO encerra outro gestor de SP');
select throws_ok($$ select public.end_house_membership(pg_temp.person('nat2')) $$, '42501', null, 'NEM um gestor da Nacional: com papel nacional, só a Nacional');
select pg_temp.login('mar');
select throws_ok($$ select public.end_house_membership(pg_temp.person('ar1')) $$, '42501', null, 'papel em unidade arquivada NÃO vale para encerrar');

-- ---------------------------------------------------------------------------------------
-- O coordenador da casa encerra quem é da casa e do território, com auditoria
-- ---------------------------------------------------------------------------------------
select pg_temp.login('hc');
select lives_ok($$ select public.end_house_membership(pg_temp.person('a1')) $$, 'coordenador da casa P no ABC encerra a1');
select throws_ok($$ select public.end_house_membership(pg_temp.person('a1')) $$, '42501', null, 'o vínculo já encerrado não encerra de novo');
select is_empty($$ select * from public.house_members_in('casa-p588', pg_temp.unit('abc')) where profile_id = pg_temp.person('a1') $$,
  'a1 sai da lista da casa');
select pg_temp.login('mon');
select is((select house_fits from public.team_member_roles(pg_temp.unit('eq1')) where profile_id = pg_temp.person('a1')), false,
  'depois: a1 continua coordenando a equipe, mas fora da regra da casa (ADR 0011, item 7)');
-- Gestor de SP pelo escopo dele (o caminho que antes era o UPDATE direto), também auditado.
select pg_temp.login('spm');
select lives_ok($$ select public.end_house_membership(pg_temp.person('z1')) $$, 'gestor de SP encerra quem é da ZL');
select pg_temp.login('spm');
select throws_ok($$ select public.end_house_membership(pg_temp.person('m1')) $$, '42501', null, 'gestor de SP NÃO encerra quem é de MG');
-- Quem está acima alcança: o coordenador da casa no estado, o da região; a Nacional, outro gestor nacional.
select pg_temp.login('hcs');
select lives_ok($$ select public.end_house_membership(pg_temp.person('hc2')) $$, 'coordenador da casa P em SP encerra o da casa P no ABC');
select pg_temp.login('nat');
select lives_ok($$ select public.end_house_membership(pg_temp.person('nat2')) $$, 'a Nacional encerra outro gestor nacional');

reset role;
select is((select ended_by from public.house_members where profile_id = pg_temp.person('a1') and left_at is not null), pg_temp.person('hc'),
  'ended_by é quem encerrou');
select set_eq(
  $$ select actor_id, target_id, house_key, reason from public.audit_log where event = 'house_ended' and target_id in (select id from people) $$,
  $$ values (pg_temp.person('hc'), pg_temp.person('a1'), 'casa-p588', null::text),
            (pg_temp.person('spm'), pg_temp.person('z1'), 'casa-p588', null::text),
            (pg_temp.person('hcs'), pg_temp.person('hc2'), 'casa-p588', null::text),
            (pg_temp.person('nat'), pg_temp.person('nat2'), 'casa-p588', null::text) $$,
  'cada encerramento fica no audit_log, com quem, de quem e a casa');

-- ---------------------------------------------------------------------------------------
-- A pessoa: lê o encerramento, escolhe outra casa na hora; a mesma casa, não
-- ---------------------------------------------------------------------------------------
set local role authenticated;
select pg_temp.login('a1');
select set_eq($$ select event from public.audit_log where target_id = pg_temp.person('a1') $$, array['house_ended'],
  'a pessoa lê o próprio encerramento');
select throws_ok($$ select public.accept_house('casa-p588', 'self', null) $$, 'C7602', null,
  'a volta para a MESMA casa é só com a coordenação');
select isnt(public.accept_house('casa-q588', 'self', null), null, 'a pessoa escolhe outra casa na hora, sozinha');
select is((select house_key from public.house_members where profile_id = pg_temp.person('a1') and left_at is null), 'casa-q588',
  'e fica na casa nova');
reset role;
select is((select count(*)::int from public.audit_log where event = 'house_accepted' and target_id = pg_temp.person('a1')), 1,
  'a escolha nova fica no audit_log');

select * from finish();
rollback;
