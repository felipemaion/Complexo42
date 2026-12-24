-- Conferência de foto e @ pelos links das redes (#742, ADR 0027): o pedido na atividade da casa, os links cifrados da
-- pessoa, a entrega só com todos, quem lê (registrado e limitado, como no ADR 0010), a devolução com motivo e a guarda
-- mínima. Pessoas fictícias, só nesta transação.
begin;
create extension if not exists pgtap with schema extensions;

select plan(57);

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

create temp table people (name text primary key, id uuid not null unique, house text, unit text);
insert into people values
  ('ana',    '00000000-0000-0000-0000-000000074201', 'atenas',  'reg_a'),
  ('bia',    '00000000-0000-0000-0000-000000074202', 'atenas',  'reg_a'),
  ('lider',  '00000000-0000-0000-0000-000000074203', 'atenas',  'reg_a'),  -- líder de Atenas em reg_a
  ('lider2', '00000000-0000-0000-0000-000000074204', 'esparta', 'reg_a'),  -- líder de outra casa
  ('mon',    '00000000-0000-0000-0000-000000074205', 'esparta', 'reg_a'),  -- monitor da região
  ('nat',    '00000000-0000-0000-0000-000000074206', 'esparta', null),     -- gestão da raiz
  ('nat2',   '00000000-0000-0000-0000-000000074207', 'esparta', null),     -- outra pessoa da gestão da raiz
  ('regmgr', '00000000-0000-0000-0000-000000074208', 'esparta', 'reg_a');  -- gestor da região
grant select on people to authenticated;

insert into auth.users (id, email) select id, name || '742@exemplo.org' from people;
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
select p.id, 'manager', u.id from people as p, public.units as u where p.name in ('nat', 'nat2') and u.slug = 'br';
insert into public.role_assignments (profile_id, role, unit_id)
select p.id, 'manager', u.id from people as p, public.units as u where p.name = 'regmgr' and u.slug = 'reg_a';
insert into public.role_assignments (profile_id, role, unit_id)
select p.id, 'monitor', u.id from people as p, public.units as u where p.name = 'mon' and u.slug = 'reg_a';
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
-- Um valor no formato cifrado (o banco não decifra).
create function pg_temp.enc(p_tag text) returns text language sql immutable as $$ select 'v1.AAAAAAAAAAAAAAAA.' || rpad(p_tag, 22, 'x') $$;
create function pg_temp.links(p_activity text, p_person text) returns int language sql stable as $$
  select count(*)::int from public.activity_response_links where activity_id = pg_temp.ref(p_activity) and profile_id = pg_temp.person(p_person)
$$;
create function pg_temp.views(p_actor text) returns int language sql stable as $$
  select count(*)::int from public.audit_log where actor_id = pg_temp.person(p_actor) and event = 'activity_links_viewed'
$$;

-- 1. Config espelhada --------------------------------------------------------------------------------------
select is(app.link_check_networks(), array['youtube', 'instagram', 'tiktok', 'kwai', 'x'], 'as redes espelham a config');
select is(app.link_return_reasons(), array['photo_differs', 'handle_differs', 'link_broken', 'other'], 'os motivos espelham a config');

-- 2. O pedido ----------------------------------------------------------------------------------------------
select pg_temp.act_as('lider');
insert into refs values ('redes', public.create_activity(pg_temp.ref('reg_a'), 'atenas', null, 'Mesma foto e mesmo @', 'Nas redes pedidas.', current_date + 7));
insert into refs values ('outra', public.create_activity(pg_temp.ref('reg_a'), 'atenas', null, 'Mesma foto, de novo', null, current_date + 7));
insert into refs values ('curso', public.create_course(pg_temp.ref('reg_a'), 'atenas', 'Gestão de crise', null, current_date + 7,
  'video', 'house', 'https://youtu.be/abc123', null, null, null));
select pg_temp.act_as('ana');
select throws_ok($$ select public.set_activity_link_check(pg_temp.ref('redes'), array['youtube']) $$, '42501', null, 'membro não pede links');
select pg_temp.act_as('lider2');
select throws_ok($$ select public.set_activity_link_check(pg_temp.ref('redes'), array['youtube']) $$, '42501', null, 'líder de outra casa não pede links');
select pg_temp.act_as('lider');
select throws_ok($$ select public.set_activity_link_check(pg_temp.ref('redes'), array['orkut']) $$, '22023', null, 'rede fora da config é recusada');
select throws_ok($$ select public.set_activity_link_check(pg_temp.ref('redes'), array['youtube', 'youtube']) $$, '22023', null, 'rede repetida é recusada');
select throws_ok($$ select public.set_activity_link_check(pg_temp.ref('curso'), array['youtube']) $$, '22023', null, 'curso não pede links');
select lives_ok($$ select public.set_activity_link_check(pg_temp.ref('redes'), array['youtube', 'instagram', 'x']) $$, 'o líder da casa pede três redes');
select lives_ok($$ select public.set_activity_link_check(pg_temp.ref('redes'), array['youtube', 'instagram']) $$, 'e troca enquanto ninguém respondeu');
select lives_ok($$ select public.set_activity_link_check(pg_temp.ref('outra'), array['tiktok']) $$, 'outra atividade pede uma rede');
select is(public.activity_link_networks(pg_temp.ref('redes')), array['youtube', 'instagram'], 'o líder lê as redes pedidas');
select pg_temp.act_as('ana');
select is(public.activity_link_networks(pg_temp.ref('redes')), array['youtube', 'instagram'], 'quem a atividade alcança também');
select is((select link_networks from public.my_activities() where id = pg_temp.ref('redes')), array['youtube', 'instagram'],
  'Minhas tarefas traz as redes pedidas, para a tela mostrar os campos');
select is((select link_networks from public.my_activities() where id = pg_temp.ref('curso')), null, 'e nada na atividade sem pedido');
select throws_ok($$ select count(*) from public.activity_link_checks $$, '42501', null, 'ninguém lê o pedido direto pela API');
select throws_ok($$ select count(*) from public.activity_response_links $$, '42501', null, 'nem os links');
reset role;
select throws_ok(format('insert into public.activity_courses (activity_id, format, audience, url) values (%L, %L, %L, %L)',
  pg_temp.ref('redes'), 'video', 'house', 'https://youtu.be/abc123'), '22023', null, 'o banco barra curso numa atividade que pede links');

-- 3. A pessoa manda os links e entrega -------------------------------------------------------------------------
select pg_temp.act_as('ana');
select throws_ok(format('select public.set_activity_links(%L, %L)', pg_temp.ref('redes'), jsonb_build_object('youtube', pg_temp.enc('a'))),
  '22023', null, 'sem começar, não manda link');
select public.start_activity(pg_temp.ref('redes'));
select throws_ok(format('select public.set_activity_links(%L, %L)', pg_temp.ref('redes'), jsonb_build_object('youtube', 'https://youtube.com/@ana')),
  '22023', null, 'link em claro é recusado (o servidor cifra)');
select throws_ok(format('select public.set_activity_links(%L, %L)', pg_temp.ref('redes'), jsonb_build_object('tiktok', pg_temp.enc('a'))),
  '22023', null, 'rede não pedida é recusada');
select lives_ok(format('select public.set_activity_links(%L, %L)', pg_temp.ref('redes'), jsonb_build_object('youtube', pg_temp.enc('a'))),
  'manda o primeiro link');
select throws_ok($$ select public.deliver_activity(pg_temp.ref('redes')) $$, '22023', null, 'sem todos os links, não entrega');
select lives_ok(format('select public.set_activity_links(%L, %L)', pg_temp.ref('redes'),
  jsonb_build_object('youtube', pg_temp.enc('a1'), 'instagram', pg_temp.enc('a2'))), 'manda os dois (troca o anterior)');
reset role;
select is(pg_temp.links('redes', 'ana'), 2, 'ficam dois links, um por rede');
select pg_temp.act_as('ana');
select lives_ok($$ select public.deliver_activity(pg_temp.ref('redes')) $$, 'com todos, entrega');
select throws_ok(format('select public.set_activity_links(%L, %L)', pg_temp.ref('redes'), jsonb_build_object('youtube', pg_temp.enc('b'))),
  '22023', null, 'entregue, não troca mais');
select is((select count(*)::int from public.activity_response_links_for(pg_temp.ref('redes'), pg_temp.person('ana'))), 2, 'a pessoa lê os próprios links');
reset role;
select is(pg_temp.views('ana'), 0, 'e isso não vai ao registro');
select pg_temp.act_as('ana');
select pg_temp.act_as('bia');
select public.start_activity(pg_temp.ref('redes'));
select public.set_activity_links(pg_temp.ref('redes'), jsonb_build_object('youtube', pg_temp.enc('b1'), 'instagram', pg_temp.enc('b2')));
select public.deliver_activity(pg_temp.ref('redes'));
select throws_ok($$ select * from public.activity_response_links_for(pg_temp.ref('redes'), pg_temp.person('ana')) $$, '42501', null,
  'colega não lê os links de outra pessoa');
select pg_temp.act_as('lider');
select throws_ok($$ select public.set_activity_link_check(pg_temp.ref('redes'), array['youtube']) $$, '22023', null,
  'com respostas, as redes ficam fixas');

-- 4. Quem lê, com registro e limite ------------------------------------------------------------------------------
select is((select string_agg(network, ',' order by network) from public.activity_response_links_for(pg_temp.ref('redes'), pg_temp.person('ana'))),
  'instagram,youtube', 'o líder da casa lê os links da entrega');
reset role;
select is(pg_temp.views('lider'), 1, 'a leitura vai ao registro');
select pg_temp.act_as('lider');
reset role;
select is((select count(*)::int from public.audit_log where actor_id = pg_temp.person('lider') and event = 'activity_links_viewed'
  and target_id = pg_temp.person('ana') and activity_id = pg_temp.ref('redes') and reason is null), 1, 'com quem leu, de quem e a atividade, sem o link');
select pg_temp.act_as('lider');
select count(*) from public.activity_response_links_for(pg_temp.ref('redes'), pg_temp.person('ana'));
reset role;
select is(pg_temp.views('lider'), 1, 'reler em menos de 10 minutos não repete o registro');
select pg_temp.act_as('lider');
select pg_temp.act_as('lider2');
select throws_ok($$ select * from public.activity_response_links_for(pg_temp.ref('redes'), pg_temp.person('ana')) $$, '42501', null,
  'líder de outra casa não lê');
select pg_temp.act_as('regmgr');
select throws_ok($$ select * from public.activity_response_links_for(pg_temp.ref('redes'), pg_temp.person('ana')) $$, '42501', null,
  'o gestor da região não lê');
select pg_temp.act_as('mon');
select lives_ok($$ select * from public.activity_queue(pg_temp.ref('redes')) $$, 'o monitor da região lê a fila');
select throws_ok($$ select * from public.activity_response_links_for(pg_temp.ref('redes'), pg_temp.person('ana')) $$, '42501', null,
  'mas não os links');
select is(position('url' in pg_get_function_result('public.activity_queue(uuid)'::regprocedure)), 0, 'a fila não tem coluna de link');
-- O limite é o mesmo de ver contato: 60 pessoas distintas por hora, somando as duas leituras.
reset role;
insert into public.audit_log (actor_id, event, target_id, reason)
select pg_temp.person('nat'), 'contact_viewed', gen_random_uuid(), 'social' from generate_series(1, 60);
select pg_temp.act_as('nat');
select throws_ok($$ select * from public.activity_response_links_for(pg_temp.ref('redes'), pg_temp.person('bia')) $$, '54000', null,
  'o gestor nacional que já viu 60 pessoas na hora para no limite');
-- E no sentido inverso: quem leu os links de 60 pessoas na hora não vê o contato de uma 61ª.
reset role;
insert into public.audit_log (actor_id, event, target_id, activity_id)
select pg_temp.person('nat2'), 'activity_links_viewed', gen_random_uuid(), pg_temp.ref('redes') from generate_series(1, 60);
select pg_temp.act_as('nat2');
select throws_ok($$ select public.view_contact(pg_temp.person('ana'), 'social') $$, '54000', null,
  'quem leu os links de 60 pessoas na hora para no limite de ver contato');
-- A pessoa sabe quem leu os links dela, na tela de quem viu o contato e em Baixar meus dados (ADR 0010).
select pg_temp.act_as('ana');
select is((select count(*)::int from public.list_contact_views() where kind = 'activity_links' and viewer_id = pg_temp.person('lider')), 1,
  'a pessoa vê que o líder leu os links dela');
select is((select count(*)::int from jsonb_array_elements((public.export_own_data())->'contact_views') as v
  where v->>'kind' = 'activity_links' and v->>'viewer_id' = pg_temp.person('lider')::text), 1, 'e isso vem em Baixar meus dados');

-- 5. Devolver com motivo ----------------------------------------------------------------------------------------
select pg_temp.act_as('lider');
select throws_ok($$ select public.return_activity_response(pg_temp.ref('redes'), pg_temp.person('ana'), 'feio') $$, '22023', null,
  'motivo fora da lista é recusado');
select lives_ok($$ select public.return_activity_response(pg_temp.ref('redes'), pg_temp.person('ana'), 'photo_differs') $$, 'o líder devolve: foto diferente');
reset role;
select is((select status || ':' || return_reason from public.activity_responses where activity_id = pg_temp.ref('redes') and profile_id = pg_temp.person('ana')),
  'doing:photo_differs', 'a resposta volta a fazer, com o motivo');
select pg_temp.act_as('lider');
reset role;
select is((select reason from public.activity_events where activity_id = pg_temp.ref('redes') and event = 'response_returned'), 'photo_differs',
  'o motivo vai ao evento');
select pg_temp.act_as('lider');
reset role;
select is(pg_temp.links('redes', 'ana'), 2, 'na devolução os links ficam');
select pg_temp.act_as('lider');
select pg_temp.act_as('ana');
select is((public.my_activity_links(pg_temp.ref('redes')))->>'return_reason', 'photo_differs', 'a pessoa vê o motivo');
select is(jsonb_array_length((public.my_activity_links(pg_temp.ref('redes')))->'links'), 2, 'e os links que mandou');
select public.set_activity_links(pg_temp.ref('redes'), jsonb_build_object('youtube', pg_temp.enc('a3'), 'instagram', pg_temp.enc('a4')));
select public.deliver_activity(pg_temp.ref('redes'));
reset role;
select is((select return_reason from public.activity_responses where activity_id = pg_temp.ref('redes') and profile_id = pg_temp.person('ana')),
  null, 'a nova entrega limpa o motivo');
select pg_temp.act_as('ana');
select ok((public.export_own_data())->'activity_links' @> jsonb_build_array(jsonb_build_object('network', 'youtube', 'url_enc', pg_temp.enc('a3'))),
  'os links entram em Baixar meus dados');

-- 6. Guarda mínima ------------------------------------------------------------------------------------------------
select pg_temp.act_as('lider');
select public.approve_activity_response(pg_temp.ref('redes'), pg_temp.person('ana'));
reset role;
select is(pg_temp.links('redes', 'ana'), 0, 'na aprovação os links são apagados');
select pg_temp.act_as('lider');
reset role;
select is(pg_temp.links('redes', 'bia'), 2, 'os da entrega ainda não confirmada ficam');
select pg_temp.act_as('lider');
select public.close_activity(pg_temp.ref('redes'));
reset role;
select is(pg_temp.links('redes', 'bia'), 0, 'ao encerrar, os links que sobraram são apagados');
select pg_temp.act_as('lider');
select pg_temp.act_as('ana');
select public.start_activity(pg_temp.ref('outra'));
select public.set_activity_links(pg_temp.ref('outra'), jsonb_build_object('tiktok', pg_temp.enc('c')));
select pg_temp.act_as('lider');
select public.cancel_activity(pg_temp.ref('outra'));
reset role;
select is(pg_temp.links('outra', 'ana'), 0, 'ao cancelar, também');
select pg_temp.act_as('lider');
reset role;
-- A cascata: sem a resposta, sem os links.
update public.activities set status = 'open', closed_at = null where id = pg_temp.ref('outra');
insert into public.activity_response_links (activity_id, profile_id, network, url_enc)
values (pg_temp.ref('outra'), pg_temp.person('ana'), 'tiktok', pg_temp.enc('d'));
delete from public.activity_responses where activity_id = pg_temp.ref('outra') and profile_id = pg_temp.person('ana');
select is(pg_temp.links('outra', 'ana'), 0, 'o link vive e morre com a resposta');

select * from finish();
rollback;
