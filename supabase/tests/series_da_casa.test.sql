-- Séries da casa (#605, ADR 0029): a série é do vínculo de casa; muda o líder da casa da pessoa ou a Nacional, nunca a
-- própria; motivo de lista fechada; em ciclo não se sobe de C, B ou A; monitor e gestor de estado não veem nem pela auditoria.
-- Dados fictícios.
begin;
create extension if not exists pgtap with schema extensions;

select plan(47);

truncate public.badge_images, public.profile_badges, public.badges, public.questionnaire_data_grants, public.role_assignments, public.unit_members, public.series_events, public.series_trail_items, public.series_trail_links, public.series_trail_videos, public.house_members, public.news_reads, public.news,
  public.mission_template_items, public.mission_template_dependencies, public.mission_template_tasks, public.mission_template_spheres, public.mission_templates, public.team_task_items, public.team_task_dependencies, public.team_tasks, public.team_missions, public.unit_coverage, public.contact_requests, public.team_swap_requests, public.profile_region_overrides, public.relocation_requests, public.activity_link_checks, public.activity_response_links, public.activity_courses, public.activity_responses, public.activities, public.units;
delete from public.cycles;
-- A trilha (#762) tem o seu teste: aqui a casa fica sem ela, e D para C não pede itens.
delete from public.series_trail_houses;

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
  ('lider', '00000000-0000-0000-0000-000000060501'),  -- líder da casa de Atenas no ABC
  ('lzl',   '00000000-0000-0000-0000-000000060502'),  -- líder da casa de Atenas na ZL (outra região)
  ('mon',   '00000000-0000-0000-0000-000000060503'),  -- monitor do ABC
  ('spm',   '00000000-0000-0000-0000-000000060504'),  -- gestor de SP
  ('nat',   '00000000-0000-0000-0000-000000060505'),  -- gestora da Nacional
  ('ana',   '00000000-0000-0000-0000-000000060506'),  -- membro, Atenas, ABC
  ('bia',   '00000000-0000-0000-0000-000000060507'),  -- membro, Atenas, ABC
  ('rui',   '00000000-0000-0000-0000-000000060508'),  -- membro, casa sem séries, ABC
  ('lsp',   '00000000-0000-0000-0000-000000060509'),  -- líder da casa de Atenas no estado, acima do líder do ABC
  ('lid2',  '00000000-0000-0000-0000-000000060510');  -- segundo líder da casa no ABC, no mesmo nível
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
       case when p.name in ('lider', 'lid2', 'lzl', 'lsp', 'ana', 'bia') then 'atenas' when p.name = 'rui' then 'casa-x605' else 'g-' || p.id::text end,
       'self', now() - interval '20 days', now() - interval '19 days'
from people as p on conflict do nothing;
delete from public.unit_members where profile_id in (select id from people);
insert into public.unit_members (unit_id, profile_id)
select case when name = 'lzl' then pg_temp.unit('eqz') else pg_temp.unit('eq1') end, id from people;
insert into public.role_assignments (profile_id, role, unit_id) values
  (pg_temp.person('mon'), 'monitor', pg_temp.unit('abc')),
  (pg_temp.person('spm'), 'manager', pg_temp.unit('sp')),
  (pg_temp.person('nat'), 'manager', pg_temp.unit('br'));
insert into public.role_assignments (profile_id, role, unit_id, house_key) values
  (pg_temp.person('lider'), 'house_coordinator', pg_temp.unit('abc'), 'atenas'),
  (pg_temp.person('lzl'), 'house_coordinator', pg_temp.unit('zl'), 'atenas'),
  (pg_temp.person('lsp'), 'house_coordinator', pg_temp.unit('sp'), 'atenas'),
  (pg_temp.person('lid2'), 'house_coordinator', pg_temp.unit('abc'), 'atenas');

-- Privilégios
select ok(not has_function_privilege('anon', 'public.set_series(uuid, text, text)', 'execute'), 'anônimo não muda série');
select ok(not has_function_privilege('anon', 'public.my_series()', 'execute'), 'anônimo não lê série');
select ok(not has_table_privilege('authenticated', 'public.series_events', 'select'), 'a tabela não é lida pela API');
select ok(not has_table_privilege('authenticated', 'public.series_events', 'insert'), 'nem escrita');
select ok((select relrowsecurity from pg_class where oid = 'public.series_events'::regclass), 'RLS ligada');

set local role authenticated;

-- Série inicial
select pg_temp.login('ana');
select is((select level from public.my_series()), 'd', 'sem evento, a primeira série');
select pg_temp.login('rui');
select is_empty($$ select * from public.my_series() $$, 'casa sem séries: nenhuma linha');

-- Quem não muda
select pg_temp.login('ana');
select throws_ok(format($$ select public.set_series(%L, 'c', 'trail_done') $$, pg_temp.person('ana')), '42501', null, 'ninguém muda a própria');
select throws_ok(format($$ select public.set_series(%L, 'c', 'trail_done') $$, pg_temp.person('bia')), '42501', null, 'colega não muda');
select pg_temp.login('lzl');
select throws_ok(format($$ select public.set_series(%L, 'c', 'trail_done') $$, pg_temp.person('ana')), '42501', null, 'líder de outra região não muda');
select pg_temp.login('mon');
select throws_ok(format($$ select public.set_series(%L, 'c', 'trail_done') $$, pg_temp.person('ana')), '42501', null, 'monitor não muda');
select pg_temp.login('spm');
select throws_ok(format($$ select public.set_series(%L, 'c', 'trail_done') $$, pg_temp.person('ana')), '42501', null, 'gestor de estado não muda');

-- Regras do movimento
select pg_temp.login('lider');
select throws_ok(format($$ select public.set_series(%L, 'c', 'criteria_met') $$, pg_temp.person('ana')), '22023', null, 'D para C pede a trilha');
select throws_ok(format($$ select public.set_series(%L, 'a', 'criteria_met') $$, pg_temp.person('ana')), '22023', null, 'não pula para a A');
select throws_ok(format($$ select public.set_series(%L, 'd', 'other') $$, pg_temp.person('ana')), '22023', null, 'sem mudança, recusa');
select throws_ok(format($$ select public.set_series(%L, 'c', 'texto livre') $$, pg_temp.person('ana')), '22023', null, 'motivo fora da lista');
select throws_ok(format($$ select public.set_series(%L, 'c', 'trail_done') $$, pg_temp.person('rui')), '42501', null, 'pessoa de outra casa');
select lives_ok(format($$ select public.set_series(%L, 'c', 'trail_done') $$, pg_temp.person('ana')), 'o líder passa para a C');
select pg_temp.login('ana');
select is((select level from public.my_series()), 'c', 'a pessoa vê a série nova');
select pg_temp.login('lider');
select is((select level from public.house_series_in('atenas', pg_temp.unit('abc')) where profile_id = pg_temp.person('ana')), 'c', 'o líder vê na lista');
select lives_ok(format($$ select public.set_series(%L, 'd', 'other') $$, pg_temp.person('ana')), 'rebaixa para a D fora do ciclo');
select throws_ok(format($$ select public.set_series(%L, 'b', 'direct_entry') $$, pg_temp.person('ana')), '22023', null, 'quem voltou à D não entra direto na B');
select pg_temp.login('nat');
select lives_ok(format($$ select public.set_series(%L, 'b', 'direct_entry') $$, pg_temp.person('bia')), 'a Nacional muda; ingresso direto de quem nunca saiu da D');

-- O líder tem série como qualquer membro (decisão de 24/12); quem a muda é outro
select pg_temp.login('lider');
select is((select level from public.my_series()), 'd', 'o líder também tem série, e começa na D');
select throws_ok(format($$ select public.set_series(%L, 'c', 'trail_done') $$, pg_temp.person('lider')), '42501', null, 'o líder não muda a própria');
select pg_temp.login('lzl');
select throws_ok(format($$ select public.set_series(%L, 'c', 'trail_done') $$, pg_temp.person('lider')), '42501', null, 'líder de outra região não muda a do líder');
select pg_temp.login('lid2');
select throws_ok(format($$ select public.set_series(%L, 'c', 'trail_done') $$, pg_temp.person('lider')), '42501', null, 'líder do mesmo nível não muda a do líder');
select is_empty($$ select 1 from public.house_series_in('atenas', pg_temp.unit('abc')) where profile_id = pg_temp.person('lider') $$, 'nem a vê na lista');
select is((select can_change from public.house_series_in('atenas', pg_temp.unit('abc')) where profile_id = pg_temp.person('ana')), true, 'mas pode a dos outros membros');
select is((select can_change from public.house_series_in('atenas', pg_temp.unit('abc')) where profile_id = pg_temp.person('lid2')), false, 'e vê a própria, sem poder mudar');
select pg_temp.login('lsp');
select lives_ok(format($$ select public.set_series(%L, 'c', 'trail_done') $$, pg_temp.person('lider')), 'o líder acima muda a do líder');
select pg_temp.login('nat');
select lives_ok(format($$ select public.set_series(%L, 'd', 'other') $$, pg_temp.person('lider')), 'e a Nacional também');

-- Sem o aceite da versão vigente do termo, ninguém grava nem lê a série da pessoa
reset role;
delete from public.consent_acceptances where user_id = pg_temp.person('bia');
set local role authenticated;
select pg_temp.login('lider');
select throws_ok(format($$ select public.set_series(%L, 'c', 'missed_deliveries') $$, pg_temp.person('bia')), '42501', null, 'quem não aceitou o termo vigente não tem a série mudada pelo líder');
select is_empty($$ select 1 from public.house_series_in('atenas', pg_temp.unit('abc')) where profile_id = pg_temp.person('bia') $$, 'nem aparece com série na lista');
select pg_temp.login('nat');
select throws_ok(format($$ select public.set_series(%L, 'c', 'missed_deliveries') $$, pg_temp.person('bia')), '42501', null, 'nem pela Nacional');
reset role;
insert into public.consent_acceptances (user_id, version) values (pg_temp.person('bia'), app.current_consent_version());
set local role authenticated;
select pg_temp.login('lider');
select isnt_empty($$ select 1 from public.house_series_in('atenas', pg_temp.unit('abc')) where profile_id = pg_temp.person('bia') $$, 'depois do aceite, volta à lista');

-- Em ciclo
reset role;
insert into public.cycles (number, status, started_at) values (605, 'running', now());
set local role authenticated;
select pg_temp.login('lider');
select throws_ok(format($$ select public.set_series(%L, 'a', 'criteria_met') $$, pg_temp.person('bia')), 'C8101', null, 'em ciclo ninguém sobe');
select lives_ok(format($$ select public.set_series(%L, 'c', 'missed_deliveries') $$, pg_temp.person('bia')), 'mas o líder rebaixa em ciclo');
select throws_ok(format($$ select public.set_series(%L, 'b', 'criteria_met') $$, pg_temp.person('bia')), 'C8101', null, 'quem foi rebaixado em ciclo não volta a subir nele');
select lives_ok(format($$ select public.set_series(%L, 'd', 'other') $$, pg_temp.person('bia')), 'rebaixa até a D em ciclo');
select lives_ok(format($$ select public.set_series(%L, 'c', 'trail_done') $$, pg_temp.person('ana')), 'a saída da D é livre');

-- Auditoria e exportação
reset role;
select is((select count(*)::int from public.audit_log where event = 'series_changed' and target_id = pg_temp.person('ana')), 3, 'cada mudança audita');
set local role authenticated;
select pg_temp.login('ana');
select isnt_empty($$ select 1 from public.audit_log where event = 'series_changed' $$, 'a própria pessoa lê o registro');
select is(jsonb_array_length(public.export_own_data() -> 'series'), 3, 'a exportação leva as três mudanças');
select pg_temp.login('mon');
select is_empty($$ select 1 from public.audit_log where event = 'series_changed' $$, 'monitor não vê a série pela auditoria');
select pg_temp.login('spm');
select is_empty($$ select 1 from public.audit_log where event = 'series_changed' $$, 'gestor de estado também não');

-- Troca de casa: outro vínculo começa na D
reset role;
update public.house_members set left_at = now() where profile_id = pg_temp.person('ana') and left_at is null;
insert into public.house_members (profile_id, house_key, join_method, accepted_at) values (pg_temp.person('ana'), 'atenas', 'self', now());
set local role authenticated;
select pg_temp.login('ana');
select is((select level from public.my_series()), 'd', 'vínculo novo começa na D');

select * from finish();
rollback;
