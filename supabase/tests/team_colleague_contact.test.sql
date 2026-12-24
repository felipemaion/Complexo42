-- Contato dos colegas de equipe (#29, ADR 0010) e o quadro de outra equipe (ADR 0019). A tela da equipe só leva ao perfil
-- de cada colega; quem decide o que aparece lá é `contact_access`/`view_contact`. Aqui, do ponto de vista de um MEMBRO
-- comum (sem papel): vê o que o colega liberou para a equipe e mais nada; quem é de outra equipe não vê o contato nem o
-- quadro; a mudança de escolha e a saída da equipe valem na hora. Cada recusa tem ao lado o caso que passa, para não
-- comparar dois vazios. Pessoas fictícias.
begin;
create extension if not exists pgtap with schema extensions;

select plan(25);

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

create function pg_temp.access(p_target text) returns text language sql as $$
  select concat_ws(',', case when a.whatsapp_ok then 'whatsapp' end, case when a.social_ok then 'social' end, case when a.login_ok then 'email' end)
  from public.contact_access(pg_temp.person(p_target)) as a
$$;

set local role authenticated;

-- O quadro da equipe 1, criado pela líder pelas funções do app (assim a trilha da linha do tempo existe de verdade).
select pg_temp.login('lead');
create temp table board as
select public.create_team_mission(pg_temp.unit('eq1'), 'Mutirão', null, pg_temp.person('lead'), current_date + 7) as mission_id;
select public.create_team_task((select mission_id from board), 'Cartazes', null, pg_temp.person('m1'), current_date + 3);

-- ---------------------------------------------------------------------------------------
-- O colega vê o que a pessoa liberou para a equipe, e só isso
-- ---------------------------------------------------------------------------------------
select pg_temp.login('m1');
select is(pg_temp.access('m2'), 'whatsapp,email', 'colega de equipe: vê o WhatsApp e o e-mail que a pessoa liberou para a equipe, e não as redes');
select is(pg_temp.access('lead'), '', 'colega que não liberou nada: nenhum contato (nem sendo líder)');
select isnt_empty($$ select 1 from public.public_profile(pg_temp.person('m2')) $$, 'o link do perfil do colega abre (perfil público)');
select is(public.view_contact(pg_temp.person('m2'), 'email'), 'm2.29@exemplo.invalid', 'ver contato devolve o e-mail liberado');
reset role;
select is((select count(*)::int from public.audit_log where actor_id = pg_temp.person('m1') and target_id = pg_temp.person('m2') and event = 'contact_viewed' and reason = 'email'), 1,
  'e o acesso do colega fica registrado');
set local role authenticated;
select pg_temp.login('m1');
select throws_ok($$ select public.view_contact(pg_temp.person('m2'), 'social') $$, '42501', null, 'o que não foi liberado é recusado na chamada direta');

-- ---------------------------------------------------------------------------------------
-- Membro de outra equipe: nem o contato nem o quadro
-- ---------------------------------------------------------------------------------------
select pg_temp.login('m2');
select is(pg_temp.access('m1'), 'whatsapp', 'e o colega vê o WhatsApp que m1 liberou');
select pg_temp.login('o1');
select is(pg_temp.access('m2'), '', 'membro de outra equipe: nenhum contato, mesmo o liberado para a equipe');
select throws_ok($$ select public.view_contact(pg_temp.person('m2'), 'email') $$, '42501', null, 'e a chamada direta é recusada');
select pg_temp.login('m1');
select is(pg_temp.access('o1'), '', 'e vice-versa: o que o1 liberou para a equipe dele não chega à equipe 1');

-- Controle: o membro da equipe 1 vê o próprio quadro.
select isnt_empty($$ select 1 from public.team_roster(pg_temp.unit('eq1')) $$, 'o membro lê os nomes da própria equipe');
select isnt_empty($$ select 1 from public.team_missions where unit_id = pg_temp.unit('eq1') $$, 'e as missões');
select isnt_empty($$ select 1 from public.team_tasks where unit_id = pg_temp.unit('eq1') $$, 'e as tarefas');
select isnt_empty($$ select 1 from public.team_timeline(pg_temp.unit('eq1')) $$, 'e a linha do tempo');
select pg_temp.login('o1');
select is_empty($$ select 1 from public.team_roster(pg_temp.unit('eq1')) $$, 'membro comum de outra equipe NÃO lê os nomes da equipe 1');
select is_empty($$ select 1 from public.team_missions where unit_id = pg_temp.unit('eq1') $$, 'nem as missões');
select is_empty($$ select 1 from public.team_tasks where unit_id = pg_temp.unit('eq1') $$, 'nem as tarefas');
select is_empty($$ select 1 from public.team_timeline(pg_temp.unit('eq1')) $$, 'nem a linha do tempo');

-- ---------------------------------------------------------------------------------------
-- A escolha e o vínculo valem na hora
-- ---------------------------------------------------------------------------------------
select pg_temp.login('m2');
select public.set_contact_visibility('whatsapp', 'none');
select pg_temp.login('m1');
select is(pg_temp.access('m2'), 'email', 'a pessoa tira o WhatsApp da equipe: o colega deixa de ver na hora');
reset role;
update public.unit_members set left_at = now() where profile_id = pg_temp.person('m1') and left_at is null;
set local role authenticated;
select pg_temp.login('m1');
select is(pg_temp.access('m2'), '', 'quem sai da equipe deixa de ver o contato do ex-colega na hora');
select throws_ok($$ select public.view_contact(pg_temp.person('m2'), 'email') $$, '42501', null, 'e a chamada direta é recusada');
select is_empty($$ select 1 from public.team_roster(pg_temp.unit('eq1')) $$, 'e deixa de ler o quadro');
select pg_temp.login('m2');
select is(pg_temp.access('m1'), '', 'quem ficou também não vê mais o contato de quem saiu');
-- Quem ficou: o quadro não traz mais m1 como membro (pode trazê-lo só como citado, com is_member false, ou nem trazer;
-- aqui a tarefa aberta dele voltou para redistribuir na saída), e a lista de colegas, que usa só is_member, o tira.
select ok(not exists (select 1 from public.team_roster(pg_temp.unit('eq1')) as r where r.profile_id = pg_temp.person('m1') and r.is_member),
  'para quem ficou, o team_roster não traz quem saiu como membro');
select is((select array_agg(p.name order by p.name) from public.team_roster(pg_temp.unit('eq1')) as r join people as p on p.id = r.profile_id where r.is_member),
  array['lead', 'm2'], 'e os membros vigentes (a base da lista de colegas) não incluem quem saiu');

reset role;
select * from finish();
rollback;
