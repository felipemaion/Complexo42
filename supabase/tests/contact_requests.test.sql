-- Pedido de contato entre colegas de equipe (#534; decisões de 10/12 na #526 e de 11/12 na #534): o colega pede, o
-- dono libera (escolhendo os tipos) ou recusa, e pode revogar; sair da equipe ou arquivá-la revoga. Nada é visível
-- por padrão. Recusa silenciosa (revisão do #585): para quem pediu, recusado continua "pendente"; todo pedido não
-- liberado expira 7 dias depois de feito, e só então pode ser refeito; recusar, ignorar e esperar são iguais para ele.
-- A auditoria registra pedido, liberação, recusa e revogação, nunca o contato, e a coordenação não lê esses eventos.
-- Pessoas fictícias, só nesta transação.
begin;
create extension if not exists pgtap with schema extensions;

select plan(76);

truncate public.badge_images, public.profile_badges, public.badges, public.news_reads, public.news, public.questionnaire_data_grants, public.role_assignments, public.unit_members, public.house_members, public.mission_template_items, public.mission_template_dependencies, public.mission_template_tasks, public.mission_template_spheres, public.mission_templates, public.team_task_items, public.team_task_dependencies, public.team_tasks, public.team_missions, public.unit_coverage, public.contact_requests, public.team_swap_requests, public.profile_region_overrides, public.relocation_requests, public.activity_link_checks, public.activity_response_links, public.activity_courses, public.activity_responses, public.activities, public.units, public.series_events, public.series_trail_items, public.series_trail_links, public.series_trail_videos;

-- Árvore: cr_br ─ cr_sp ─ cr_abc ─┬─ cr_team_x
--                                 ├─ cr_team_y
--                                 └─ cr_team_z
create function pg_temp.add_unit(p_type text, p_parent text, p_slug text, p_state char(2) default null)
returns void language sql as $$
  insert into public.units (type_id, parent_id, slug, name, state_code, path)
  select t.id, (select u.id from public.units as u where u.slug = p_parent), p_slug, p_slug,
         p_state, p_slug::extensions.ltree
  from public.unit_types as t where t.key = p_type
$$;
select pg_temp.add_unit('national', null, 'cr_br');
select pg_temp.add_unit('state', 'cr_br', 'cr_sp', 'SP');
select pg_temp.add_unit('region', 'cr_sp', 'cr_abc');
select pg_temp.add_unit('team', 'cr_abc', 'cr_team_x');
select pg_temp.add_unit('team', 'cr_abc', 'cr_team_y');
select pg_temp.add_unit('team', 'cr_abc', 'cr_team_z');

create temp table unit_ids (slug text primary key, id uuid not null unique);
insert into unit_ids select slug, id from public.units where slug like 'cr\_%';
create function pg_temp.unit(p_slug text) returns uuid language sql stable as $$
  select id from unit_ids where slug = p_slug
$$;

create temp table people (name text primary key, id uuid not null unique);
insert into people values
  ('own',   '00000000-0000-0000-0000-00000000c5a1'),  -- dono do contato: equipe X
  ('req',   '00000000-0000-0000-0000-00000000c5a2'),  -- colega que pede: equipe X
  ('third', '00000000-0000-0000-0000-00000000c5a3'),  -- outro colega da equipe X
  ('out',   '00000000-0000-0000-0000-00000000c5a4'),  -- de outra equipe (Z)
  ('y1',    '00000000-0000-0000-0000-00000000c5a5'),  -- equipe Y (a que será arquivada)
  ('y2',    '00000000-0000-0000-0000-00000000c5a6'),  -- equipe Y
  ('mgr',   '00000000-0000-0000-0000-00000000c5a7');  -- gestor do estado (coordenação de todos acima)
grant select on people, unit_ids to authenticated;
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
insert into public.profile_contacts (profile_id, whatsapp_enc, whatsapp_hmac, social_links_enc)
select id, pg_temp.enc('Zap' || name), encode(sha256(id::text::bytea), 'hex'), pg_temp.enc('Rede' || name) from people;
insert into public.unit_members (unit_id, profile_id) values
  (pg_temp.unit('cr_team_x'), pg_temp.person('own')),
  (pg_temp.unit('cr_team_x'), pg_temp.person('req')),
  (pg_temp.unit('cr_team_y'), pg_temp.person('y1')),
  (pg_temp.unit('cr_team_y'), pg_temp.person('y2')),
  (pg_temp.unit('cr_team_x'), pg_temp.person('third')),
  (pg_temp.unit('cr_team_z'), pg_temp.person('out'));
insert into public.role_assignments (profile_id, role, unit_id) values (pg_temp.person('mgr'), 'manager', pg_temp.unit('cr_sp'));
-- Membro de verdade exige a casa aceita (ADR 0017): cada pessoa ganha uma casa só dela (sem colegas de casa).
insert into public.houses (key, active) select 'g-' || id::text, true from people on conflict do nothing;
insert into public.house_members (profile_id, house_key, join_method, accepted_at)
select id, 'g-' || id::text, 'self', now() from people;

create function pg_temp.audit_count(p_event text) returns integer language sql as $$
  select count(*)::int from public.audit_log
  where event = p_event and (actor_id in (select id from people) or target_id in (select id from people))
$$;

create temp table ids (k text primary key, id uuid);
grant all on ids to authenticated;
create function pg_temp.req(p_key text) returns uuid language sql stable as $$
  select id from ids where k = p_key
$$;

-- ---------------------------------------------------------------------------------------
-- Estrutura: a API não grava na tabela; só funções. A tabela não guarda contato.
-- ---------------------------------------------------------------------------------------
select ok((select relrowsecurity from pg_class where oid = 'public.contact_requests'::regclass), 'contact_requests tem RLS');
select ok(not has_table_privilege('authenticated', 'public.contact_requests', 'insert')
          and not has_table_privilege('authenticated', 'public.contact_requests', 'update')
          and not has_table_privilege('authenticated', 'public.contact_requests', 'delete'),
  'authenticated não grava em contact_requests direto');
select ok(not has_table_privilege('anon', 'public.contact_requests', 'select'), 'anon não lê contact_requests');
select columns_are('public', 'contact_requests',
  array['id', 'requester_id', 'owner_id', 'team_id', 'status', 'kinds', 'created_at', 'decided_at'],
  'a tabela só controla o acesso: nenhum campo de contato nem texto livre');

-- ---------------------------------------------------------------------------------------
-- Sem pedido: nada visível
-- ---------------------------------------------------------------------------------------
set local role authenticated;
select pg_temp.login('req');
select ok(not app.can_view_contact(pg_temp.person('own'), 'whatsapp'), 'colega sem pedido não vê o WhatsApp');
select throws_ok($$ select public.view_contact(pg_temp.person('own'), 'whatsapp') $$, '42501', null,
  'view_contact recusa sem liberação');
select results_eq($$ select state, can_request from public.contact_request_state(pg_temp.person('own')) $$,
  $$ values ('none'::text, true) $$, 'sem pedido: estado none e pode pedir');

-- ---------------------------------------------------------------------------------------
-- Quem pode pedir
-- ---------------------------------------------------------------------------------------
select pg_temp.login('out');
select throws_ok($$ select public.request_contact(pg_temp.person('own'), pg_temp.unit('cr_team_x')) $$, 'PT422',
  'contact_request_unavailable', 'quem não é da equipe não pede');
select results_eq($$ select state, can_request from public.contact_request_state(pg_temp.person('own')) $$,
  $$ values ('none'::text, false) $$, 'quem não é da equipe não pode pedir (estado)');
select pg_temp.login('req');
select throws_ok($$ select public.request_contact(pg_temp.person('own'), pg_temp.unit('cr_team_z')) $$, 'PT422',
  'contact_request_unavailable', 'não pede por uma equipe que não é das duas pontas');
select throws_ok($$ select public.request_contact(pg_temp.person('req'), pg_temp.unit('cr_team_x')) $$, 'PT422',
  'contact_request_unavailable', 'não pede a si mesmo');
select throws_ok($$ select public.request_contact(null, pg_temp.unit('cr_team_x')) $$, 'PT422',
  'contact_request_unavailable', 'dono nulo é recusado');

-- ---------------------------------------------------------------------------------------
-- Pedido pendente
-- ---------------------------------------------------------------------------------------
insert into ids select 'p1', public.request_contact(pg_temp.person('own'), pg_temp.unit('cr_team_x'));
select isnt(pg_temp.req('p1'), null, 'o colega da equipe pede');
select throws_ok($$ select public.request_contact(pg_temp.person('own'), pg_temp.unit('cr_team_x')) $$, 'PT409',
  'contact_request_exists', 'um pedido pendente por par e equipe');
select ok(not app.can_view_contact(pg_temp.person('own'), 'whatsapp'), 'pendente não libera');
select results_eq($$ select state, can_request from public.contact_request_state(pg_temp.person('own')) $$,
  $$ values ('pending'::text, false) $$, 'quem pediu vê o pedido pendente');
select is((select count(*)::int from public.contact_requests), 0, 'quem pediu não lê a tabela (vê só pelo estado)');
select pg_temp.login('third');
select is((select count(*)::int from public.contact_requests), 0, 'terceiro não lê os pedidos dos outros (RLS)');
select throws_ok(format('select public.decide_contact_request(%L, true, array[''whatsapp''])', pg_temp.req('p1')),
  'PT422', 'contact_request_unavailable', 'terceiro não decide');
select pg_temp.login('req');
select throws_ok(format('select public.decide_contact_request(%L, true, array[''whatsapp''])', pg_temp.req('p1')),
  'PT422', 'contact_request_unavailable', 'quem pediu não decide o próprio pedido');
select pg_temp.login('own');
select results_eq($$ select requester_id, team_id, status, kinds from public.contact_requests $$,
  $$ values (pg_temp.person('req'), pg_temp.unit('cr_team_x'), 'pending'::text, '{}'::text[]) $$,
  'o dono lê o pedido recebido');

-- ---------------------------------------------------------------------------------------
-- Liberação por tipo
-- ---------------------------------------------------------------------------------------
select throws_ok(format('select public.decide_contact_request(%L, true, array[]::text[])', pg_temp.req('p1')),
  'PT422', 'contact_kinds_required', 'liberar exige ao menos um tipo');
select throws_ok(format('select public.decide_contact_request(%L, true, array[''telefone''])', pg_temp.req('p1')),
  'PT422', 'contact_kinds_required', 'tipo inválido é recusado');
select lives_ok(format('select public.decide_contact_request(%L, true, array[''whatsapp''])', pg_temp.req('p1')),
  'o dono libera só o WhatsApp');
select throws_ok(format('select public.decide_contact_request(%L, false, null)', pg_temp.req('p1')),
  'PT409', 'contact_request_closed', 'pedido já decidido não se decide de novo');
select ok(not app.can_view_contact(pg_temp.person('req'), 'whatsapp'), 'a liberação vale numa direção só');
select pg_temp.login('req');
select ok(app.can_view_contact(pg_temp.person('own'), 'whatsapp'), 'liberado: vê o WhatsApp');
select ok(not app.can_view_contact(pg_temp.person('own'), 'social'), '... mas não as redes');
select ok(not app.can_view_contact(pg_temp.person('own'), 'email'), '... nem o e-mail');
select is(public.view_contact(pg_temp.person('own'), 'whatsapp'), pg_temp.enc('Zapown'), 'view_contact devolve o WhatsApp liberado');
select results_eq($$ select * from public.contact_access(pg_temp.person('own')) $$, $$ values (true, false, false) $$,
  'contact_access concorda: só o WhatsApp');
select results_eq($$ select state, kinds, can_request from public.contact_request_state(pg_temp.person('own')) $$,
  $$ values ('granted'::text, array['whatsapp'], false) $$, 'quem pediu vê o liberado e os tipos');
select pg_temp.login('third');
select ok(not app.can_view_contact(pg_temp.person('own'), 'whatsapp'), 'terceiro da mesma equipe continua sem ver');
select throws_ok(format('select public.revoke_contact_request(%L)', pg_temp.req('p1')),
  'PT422', 'contact_request_unavailable', 'terceiro não revoga');

-- ---------------------------------------------------------------------------------------
-- Revogação pelo dono: "não liberado", e o novo pedido segue o prazo do pedido original
-- ---------------------------------------------------------------------------------------
select pg_temp.login('own');
select lives_ok(format('select public.revoke_contact_request(%L)', pg_temp.req('p1')), 'o dono revoga');
select pg_temp.login('req');
select ok(not app.can_view_contact(pg_temp.person('own'), 'whatsapp'), 'revogado: some');
select results_eq($$ select state, kinds, can_request from public.contact_request_state(pg_temp.person('own')) $$,
  $$ values ('not_granted'::text, '{}'::text[], false) $$, 'revogado: não liberado, sem pedir de novo dentro do prazo');
select throws_ok($$ select public.request_contact(pg_temp.person('own'), pg_temp.unit('cr_team_x')) $$, 'PT409',
  'contact_request_exists', 'revogado: pedir de novo dentro do prazo dá o mesmo PT409');
reset role;
update public.contact_requests set created_at = now() - interval '8 days' where id = pg_temp.req('p1');
set local role authenticated;
select pg_temp.login('req');
select results_eq($$ select state, can_request from public.contact_request_state(pg_temp.person('own')) $$,
  $$ values ('not_granted'::text, true) $$, 'revogado: passados 7 dias do pedido original, pode pedir de novo');

-- ---------------------------------------------------------------------------------------
-- Recusa silenciosa: recusado é igual a pendente e a ignorado; expira em 7 dias
-- ---------------------------------------------------------------------------------------
insert into ids select 'p2', public.request_contact(pg_temp.person('own'), pg_temp.unit('cr_team_x'));
select pg_temp.login('own');
select throws_ok(format('select public.revoke_contact_request(%L)', pg_temp.req('p2')),
  'PT422', 'contact_request_unavailable', 'pendente não se revoga: se recusa');
select pg_temp.login('req');
select pg_temp.login('third');
insert into ids select 'ign', public.request_contact(pg_temp.person('req'), pg_temp.unit('cr_team_x'));
select pg_temp.login('own');
select lives_ok(format('select public.decide_contact_request(%L, false, null)', pg_temp.req('p2')), 'o dono recusa');
select pg_temp.login('req');
select ok(not app.can_view_contact(pg_temp.person('own'), 'whatsapp'), 'recusado não libera');
select results_eq($$ select state, kinds, can_request from public.contact_request_state(pg_temp.person('own')) $$,
  $$ values ('pending'::text, '{}'::text[], false) $$, 'recusado: quem pediu continua vendo pendente');
select throws_ok($$ select public.request_contact(pg_temp.person('own'), pg_temp.unit('cr_team_x')) $$, 'PT409',
  'contact_request_exists', 'recusado: pedir de novo dá o mesmo PT409 do pendente');
select pg_temp.login('third');
select results_eq($$ select state, kinds, can_request from public.contact_request_state(pg_temp.person('req')) $$,
  $$ values ('pending'::text, '{}'::text[], false) $$, 'ignorado: exatamente o mesmo estado do recusado');
select is(
  (select array_agg(n order by n) from pg_proc as p, unnest(p.proargnames) as n
   where p.oid = 'public.contact_request_state(uuid)'::regprocedure and n <> 'p_owner'),
  array['can_request', 'kinds', 'request_id', 'retry_at', 'state'],
  'o estado devolve só id, estado, tipos, se pode pedir e quando (a data do próprio pedido): nem a decisão nem o status interno');
reset role;
update public.contact_requests set created_at = now() - interval '8 days' where id in (pg_temp.req('p2'), pg_temp.req('ign'));
set local role authenticated;
select pg_temp.login('req');
select results_eq($$ select state, can_request from public.contact_request_state(pg_temp.person('own')) $$,
  $$ values ('not_granted'::text, true) $$, 'recusado: 7 dias depois do pedido, não liberado e pode pedir de novo');
select throws_ok(format('select public.decide_contact_request(%L, true, array[''email''])', pg_temp.req('ign')),
  'PT409', 'contact_request_closed', 'pedido expirado não se libera mais');
select pg_temp.login('third');
select results_eq($$ select state, can_request from public.contact_request_state(pg_temp.person('req')) $$,
  $$ values ('not_granted'::text, true) $$, 'ignorado: 7 dias depois, o mesmo estado do recusado');
select pg_temp.login('req');
insert into ids select 'p3', public.request_contact(pg_temp.person('own'), pg_temp.unit('cr_team_x'));
select isnt(pg_temp.req('p3'), null, '... e pede');

-- ---------------------------------------------------------------------------------------
-- Sair da equipe revoga (e voltar não restaura: precisa de um pedido novo)
-- ---------------------------------------------------------------------------------------
select pg_temp.login('own');
select lives_ok(format('select public.decide_contact_request(%L, true, array[''whatsapp'', ''social'', ''email''])',
  pg_temp.req('p3')), 'o dono libera os três tipos');
select pg_temp.login('req');
select ok(app.can_view_contact(pg_temp.person('own'), 'email'), 'vê o e-mail liberado');
reset role;
update public.unit_members set left_at = now()
where unit_id = pg_temp.unit('cr_team_x') and profile_id = pg_temp.person('req');
select is((select status from public.contact_requests where id = pg_temp.req('p3')), 'revoked',
  'sair da equipe revoga o pedido');
set local role authenticated;
select pg_temp.login('req');
select ok(not app.can_view_contact(pg_temp.person('own'), 'whatsapp'), 'saiu da equipe: some');

-- A regra de leitura confere o vínculo aberto mesmo sem o gatilho (liberação gravada à mão).
reset role;
insert into public.contact_requests (requester_id, owner_id, team_id, status, kinds, decided_at)
values (pg_temp.person('req'), pg_temp.person('own'), pg_temp.unit('cr_team_x'), 'granted', array['whatsapp'], now());
set local role authenticated;
select pg_temp.login('req');
select ok(not app.can_view_contact(pg_temp.person('own'), 'whatsapp'), 'liberação de equipe que não é mais comum não vale');
reset role;
delete from public.contact_requests where team_id = pg_temp.unit('cr_team_x') and status = 'granted';
insert into public.unit_members (unit_id, profile_id) values (pg_temp.unit('cr_team_x'), pg_temp.person('req'));
set local role authenticated;
select pg_temp.login('req');
select ok(not app.can_view_contact(pg_temp.person('own'), 'whatsapp'), 'voltar à equipe não restaura a liberação revogada');
reset role;

-- ---------------------------------------------------------------------------------------
-- Arquivar a equipe revoga
-- ---------------------------------------------------------------------------------------
set local role authenticated;
select pg_temp.login('y1');
insert into ids select 'p4', public.request_contact(pg_temp.person('y2'), pg_temp.unit('cr_team_y'));
select pg_temp.login('y2');
select lives_ok(format('select public.decide_contact_request(%L, true, array[''social''])', pg_temp.req('p4')),
  'liberado pela equipe Y');
reset role;
update public.units set status = 'archived' where id = pg_temp.unit('cr_team_y');
select is((select status from public.contact_requests where id = pg_temp.req('p4')), 'revoked',
  'arquivar a equipe revoga');
set local role authenticated;
select pg_temp.login('y1');
select ok(not app.can_view_contact(pg_temp.person('y2'), 'social'), 'equipe arquivada: some');

-- ---------------------------------------------------------------------------------------
-- Pendente também se encerra ao sair (third pede, own sai da equipe X)
-- ---------------------------------------------------------------------------------------
select pg_temp.login('third');
insert into ids select 'p5', public.request_contact(pg_temp.person('own'), pg_temp.unit('cr_team_x'));
reset role;
update public.unit_members set left_at = now()
where unit_id = pg_temp.unit('cr_team_x') and profile_id = pg_temp.person('own');
select is((select status from public.contact_requests where id = pg_temp.req('p5')), 'revoked',
  'a saída do dono encerra o pedido pendente');

-- ---------------------------------------------------------------------------------------
-- Recusado × ignorado, depois a saída da equipe: o mesmo estado nos dois (a saída não revela a recusa)
-- ---------------------------------------------------------------------------------------
insert into public.unit_members (unit_id, profile_id) values (pg_temp.unit('cr_team_x'), pg_temp.person('own'));
set local role authenticated;
select pg_temp.login('own');
insert into ids select 'rec', public.request_contact(pg_temp.person('third'), pg_temp.unit('cr_team_x'));
select pg_temp.login('req');
insert into ids select 'ign2', public.request_contact(pg_temp.person('third'), pg_temp.unit('cr_team_x'));
select pg_temp.login('third');
select lives_ok(format('select public.decide_contact_request(%L, false, null)', pg_temp.req('rec')), 'third recusa o de own');
reset role;
update public.unit_members set left_at = now()
where unit_id = pg_temp.unit('cr_team_x') and profile_id = pg_temp.person('third');
select results_eq(
  format('select status from public.contact_requests where id in (%L, %L) order by status', pg_temp.req('rec'), pg_temp.req('ign2')),
  $$ values ('revoked'::text), ('revoked') $$, 'a saída encerra o recusado e o ignorado do mesmo jeito');
set local role authenticated;
select pg_temp.login('own');
select results_eq($$ select state, kinds, can_request from public.contact_request_state(pg_temp.person('third')) $$,
  $$ values ('not_granted'::text, '{}'::text[], false) $$, 'recusado e depois saída: não liberado');
select pg_temp.login('req');
select results_eq($$ select state, kinds, can_request from public.contact_request_state(pg_temp.person('third')) $$,
  $$ values ('not_granted'::text, '{}'::text[], false) $$, 'ignorado e depois saída: exatamente o mesmo');
reset role;

-- ---------------------------------------------------------------------------------------
-- Auditoria: eventos com ator, alvo e equipe; nunca o contato
-- ---------------------------------------------------------------------------------------
select is(pg_temp.audit_count('contact_requested'), 8, 'cada pedido é auditado');
select is(pg_temp.audit_count('contact_granted'), 3, 'cada liberação é auditada');
select is(pg_temp.audit_count('contact_refused'), 2, 'a recusa é auditada');
select is(pg_temp.audit_count('contact_revoked'), 6, 'cada revogação é auditada, inclusive a automática (o expirado não)');
select results_eq(
  $$ select actor_id, target_id, unit_id from public.audit_log
     where event = 'contact_requested' and actor_id = pg_temp.person('req') order by id limit 1 $$,
  $$ values (pg_temp.person('req'), pg_temp.person('own'), pg_temp.unit('cr_team_x')) $$,
  'o pedido registra quem pediu, a quem e a equipe');
select results_eq(
  $$ select actor_id, target_id from public.audit_log
     where event = 'contact_granted' and actor_id = pg_temp.person('own') order by id limit 1 $$,
  $$ values (pg_temp.person('own'), pg_temp.person('req')) $$,
  'a liberação registra o dono como ator e quem pediu como alvo');
select results_eq(
  $$ select reason from public.audit_log
     where event = 'contact_revoked' and target_id in (select id from people) order by id $$,
  $$ values ('owner'::text), ('left_team'), ('team_archived'), ('left_team'), ('left_team'), ('left_team') $$,
  'a revogação diz o motivo: o dono, a saída ou o arquivamento');
select is(
  (select count(*)::int from public.audit_log
   where event in ('contact_requested', 'contact_granted', 'contact_refused', 'contact_revoked')
     and (actor_id in (select id from people) or target_id in (select id from people))
     and (item_count is not null or grant_id is not null or from_unit_id is not null or to_unit_id is not null
          or house_key is not null or term_version is not null
          or (event <> 'contact_revoked' and reason is not null))),
  0, 'os eventos de pedido não guardam o contato nem outro dado');
select throws_ok($$ insert into public.audit_log (actor_id, event, target_id) values (null, 'contact_requested', null) $$,
  '23514', null, 'evento de pedido exige a equipe');

-- A coordenação não lê os eventos de pedido (só a trilha comum, como o bloqueio).
insert into public.audit_log (event, target_id) values ('member_blocked', pg_temp.person('req'));
set local role authenticated;
select pg_temp.login('mgr');
select is((select count(*)::int from public.audit_log where target_id = pg_temp.person('req') and event = 'member_blocked'), 1,
  'o gestor lê a trilha comum de quem está no escopo');
select is((select count(*)::int from public.audit_log
           where event in ('contact_requested', 'contact_granted', 'contact_refused', 'contact_revoked')), 0,
  'o gestor não lê quem pediu, liberou, recusou ou revogou contato');
reset role;

-- ---------------------------------------------------------------------------------------
-- Excluir o perfil apaga os pedidos dele
-- ---------------------------------------------------------------------------------------
delete from public.profiles where id = pg_temp.person('third');
select is((select count(*)::int from public.contact_requests where requester_id = pg_temp.person('third')), 0,
  'excluir o perfil apaga os pedidos');

select * from finish();
rollback;
