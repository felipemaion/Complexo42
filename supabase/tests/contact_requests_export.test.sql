-- Pedido de contato, parte 2 (#534): `request_contact(dono)` usa a equipe de quem pede, e "Baixar meus dados" leva os
-- pedidos do lado de quem baixa, sem a outra ponta e com a recusa silenciosa para quem pediu. Pessoas fictícias, só
-- nesta transação. Também o `retry_at` do estado e o recusado × ignorado depois da saída da equipe (iguais no estado e no
-- arquivo).
begin;
create extension if not exists pgtap with schema extensions;

select plan(18);

truncate public.badge_images, public.profile_badges, public.badges, public.news_reads, public.news, public.questionnaire_data_grants, public.role_assignments, public.unit_members, public.house_members, public.mission_template_items, public.mission_template_dependencies, public.mission_template_tasks, public.mission_template_spheres, public.mission_templates, public.team_task_items, public.team_task_dependencies, public.team_tasks, public.team_missions, public.unit_coverage, public.contact_requests, public.team_swap_requests, public.profile_region_overrides, public.relocation_requests, public.activity_link_checks, public.activity_response_links, public.activity_courses, public.activity_responses, public.activities, public.units, public.series_events, public.series_trail_items, public.series_trail_links, public.series_trail_videos;

create function pg_temp.add_unit(p_type text, p_parent text, p_slug text, p_state char(2) default null)
returns void language sql as $$
  insert into public.units (type_id, parent_id, slug, name, state_code, path)
  select t.id, (select u.id from public.units as u where u.slug = p_parent), p_slug, p_slug,
         p_state, p_slug::extensions.ltree
  from public.unit_types as t where t.key = p_type
$$;
select pg_temp.add_unit('national', null, 'ce_br');
select pg_temp.add_unit('state', 'ce_br', 'ce_sp', 'SP');
select pg_temp.add_unit('team', 'ce_sp', 'ce_team');

create temp table people (name text primary key, id uuid not null unique);
insert into people values
  ('own',  '00000000-0000-0000-0000-00000000ce01'),  -- dono do contato
  ('req',  '00000000-0000-0000-0000-00000000ce02'),  -- colega que pede (e é recusado)
  ('lone', '00000000-0000-0000-0000-00000000ce03'),  -- sem equipe
  ('oth',  '00000000-0000-0000-0000-00000000ce04'),  -- colega que é liberado e depois revogado
  ('ign',  '00000000-0000-0000-0000-00000000ce05');  -- colega ignorado
grant select on people to authenticated;
create function pg_temp.person(p_name text) returns uuid language sql stable as $$
  select id from people where name = p_name
$$;
create function pg_temp.login(p_name text) returns void language sql as $$
  select set_config('request.jwt.claims',
    json_build_object('sub', pg_temp.person(p_name), 'role', 'authenticated')::text, true);
$$;
create function pg_temp.enc(p_tag text) returns text language sql as $$
  select 'v1.AAAAAAAAAAAAAAAA.' || rpad(p_tag, 22, 'x')
$$;

insert into auth.users (id, email) select id, name || '@exemplo.org' from people;
insert into public.municipalities (code, name, state_code) values (3304557, 'Rio de Janeiro', 'RJ')
on conflict (code) do nothing;
insert into public.profiles (id, display_name_enc, municipality_code, consent_version)
select id, pg_temp.enc('Nome' || name), 3304557, 'v1' from people;
insert into public.consent_acceptances (user_id, version) select id, 'v1' from people on conflict do nothing;
update public.profiles set access_status = 'active', status = 'active' where id in (select id from people);
insert into public.houses (key, active) select 'g-' || id::text, true from people on conflict do nothing;
insert into public.house_members (profile_id, house_key, join_method, accepted_at)
select id, 'g-' || id::text, 'self', now() from people;
insert into public.unit_members (unit_id, profile_id)
select u.id, p.id from public.units as u, people as p where u.slug = 'ce_team' and p.name in ('own', 'req', 'oth', 'ign');

create temp table ids (k text primary key, id uuid);
grant all on ids to authenticated;
create temp table dump (k text primary key, data jsonb);
create temp table seen (request_id uuid, state text, kinds text[], can_request boolean, retry_at timestamptz);
grant all on seen to authenticated;
grant all on dump to authenticated;

-- ---------------------------------------------------------------------------------------
-- request_contact(dono): a equipe é a de quem pede
-- ---------------------------------------------------------------------------------------
set local role authenticated;
select pg_temp.login('lone');
select throws_ok($$ select public.request_contact(pg_temp.person('own')) $$, 'PT422', 'contact_request_unavailable',
  'sem equipe: o mesmo erro de "não é colega"');
select pg_temp.login('req');
insert into ids select 'r1', public.request_contact(pg_temp.person('own'));
select results_eq($$ select state from public.contact_request_state(pg_temp.person('own')) $$, $$ values ('pending'::text) $$,
  'o pedido sem equipe foi feito');
select pg_temp.login('own');
select is((select count(*)::int from public.contact_requests where team_id = (select id from public.units where slug = 'ce_team')), 1,
  'o dono vê o pedido na equipe dos dois');
select lives_ok(format('select public.decide_contact_request(%L, false, null)', (select id from ids where k = 'r1')), 'o dono recusa');

-- ---------------------------------------------------------------------------------------
-- Baixar meus dados: o lado de cada um
-- ---------------------------------------------------------------------------------------
select pg_temp.login('req');
insert into dump select 'req', public.export_own_data();
select pg_temp.login('own');
insert into dump select 'own', public.export_own_data();
reset role;

select is((select data -> 'contact_requests' from dump where k = 'req'),
  jsonb_build_array(jsonb_build_object('side', 'requester', 'status', 'pending', 'kinds', '[]'::jsonb,
    'created_at', (select created_at from public.contact_requests where id = (select id from ids where k = 'r1')),
    'decided_at', null)),
  'quem pediu baixa o pedido recusado como pendente, sem a data da decisão');
select is((select data #>> '{contact_requests,0,status}' from dump where k = 'own'), 'refused', 'o dono baixa a recusa');
select ok((select data #> '{contact_requests,0,decided_at}' from dump where k = 'own') <> 'null'::jsonb, '... com a data da decisão');
select is((select data -> 'contact_requests' -> 0 ?| array['requester_id', 'owner_id', 'team_id', 'id', 'name'] from dump where k = 'own'), false,
  'nenhum lado leva a outra ponta (nem id nem nome) nem a equipe');
select is((select data::text like '%' || pg_temp.person('own')::text || '%' from dump where k = 'req'), false,
  'o arquivo de quem pediu não tem o id do dono em lugar nenhum');
select is(
  (select count(*)::int from dump, jsonb_array_elements(data -> 'audit_events') as e
   where e ->> 'event' in ('contact_requested', 'contact_granted', 'contact_refused', 'contact_revoked')),
  0, 'os eventos de pedido não vão em audit_events (levariam a recusa e a data a quem pediu)');

-- Passado o prazo: quem pediu baixa "não liberado"; o pendente esquecido aparece ao dono como expirado.
update public.contact_requests set created_at = now() - interval '9 days' where id = (select id from ids where k = 'r1');
set local role authenticated;
select pg_temp.login('req');
insert into ids select 'r2', public.request_contact(pg_temp.person('own'));
reset role;
update public.contact_requests set created_at = now() - interval '8 days' where id = (select id from ids where k = 'r2');
delete from dump;
set local role authenticated;
select pg_temp.login('req');
insert into dump select 'req', public.export_own_data();
select pg_temp.login('own');
insert into dump select 'own', public.export_own_data();
reset role;
select is((select array_agg(e ->> 'status' order by e ->> 'created_at') from dump, jsonb_array_elements(data -> 'contact_requests') as e where k = 'req'),
  array['not_granted', 'not_granted'], 'quem pediu: recusado e ignorado, fora do prazo, são iguais');
select is((select array_agg(e ->> 'status' order by e ->> 'created_at') from dump, jsonb_array_elements(data -> 'contact_requests') as e where k = 'own'),
  array['refused', 'expired'], 'o dono: a recusa e o pendente que expirou');
select is((select count(*)::int from dump, jsonb_array_elements(data -> 'contact_requests') as e where k = 'req' and e ->> 'decided_at' is not null), 0,
  'quem pediu nunca baixa a data da decisão');


-- ---------------------------------------------------------------------------------------
-- retry_at: o revogado no prazo diz a partir de quando dá para pedir de novo (data do próprio pedido)
-- ---------------------------------------------------------------------------------------
set local role authenticated;
select pg_temp.login('oth');
insert into ids select 'r5', public.request_contact(pg_temp.person('own'));
select pg_temp.login('own');
select public.decide_contact_request((select id from ids where k = 'r5'), true, array['whatsapp']);
select public.revoke_contact_request((select id from ids where k = 'r5'));
select pg_temp.login('oth');
insert into seen select * from public.contact_request_state(pg_temp.person('own'));
reset role;
select results_eq($$ select state, can_request, retry_at from seen $$,
  $$ select 'not_granted'::text, false, created_at + interval '7 days' from public.contact_requests where id = (select id from ids where k = 'r5') $$,
  'revogado no prazo: não liberado, com a data em que pode pedir de novo (pedido + 7 dias)');
set local role authenticated;

-- ---------------------------------------------------------------------------------------
-- Recusado × ignorado, e o dono sai da equipe: o mesmo estado e o mesmo arquivo nos dois
-- ---------------------------------------------------------------------------------------
select pg_temp.login('req');
insert into ids select 'r3', public.request_contact(pg_temp.person('own'));
select pg_temp.login('ign');
insert into ids select 'r4', public.request_contact(pg_temp.person('own'));
select pg_temp.login('own');
select public.decide_contact_request((select id from ids where k = 'r3'), false, null);
reset role;
update public.unit_members set left_at = now() where profile_id = pg_temp.person('own') and left_at is null;
select is((select array_agg(status order by status) from public.contact_requests where id in (select id from ids where k in ('r3', 'r4'))),
  array['revoked', 'revoked'], 'a saída encerra o recusado e o ignorado do mesmo jeito');
set local role authenticated;
select pg_temp.login('req');
select results_eq($$ select state, kinds, can_request, retry_at from public.contact_request_state(pg_temp.person('own')) $$,
  $$ values ('not_granted'::text, '{}'::text[], false, null::timestamptz) $$, 'recusado e depois a saída: não liberado, sem data');
insert into dump select 'req2', public.export_own_data();
select pg_temp.login('ign');
select results_eq($$ select state, kinds, can_request, retry_at from public.contact_request_state(pg_temp.person('own')) $$,
  $$ values ('not_granted'::text, '{}'::text[], false, null::timestamptz) $$, 'ignorado e depois a saída: exatamente o mesmo');
insert into dump select 'ign', public.export_own_data();
reset role;
select is(
  (select e - 'created_at' from dump, jsonb_array_elements(data -> 'contact_requests') as e
   where k = 'req2' and e ->> 'created_at' = (select to_jsonb(created_at) ->> 0 from public.contact_requests where id = (select id from ids where k = 'r3'))),
  (select e - 'created_at' from dump, jsonb_array_elements(data -> 'contact_requests') as e where k = 'ign'),
  'no arquivo também: o recusado e o ignorado saem iguais');

select * from finish();
rollback;
