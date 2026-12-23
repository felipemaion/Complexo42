-- Pedido de remanejamento pelo coordenador regional (#753, ADR 0028 §7). Pede o manager da regional da pessoa; decide a
-- autoridade (o estado; entre estados, a Nacional), por `relocate_person`. O pendente expira, fecha se deixou de valer e
-- não aparece para a pessoa. Pessoas e regiões fictícias, só nesta transação.
begin;
create extension if not exists pgtap with schema extensions;

select plan(66);

insert into public.units (type_id, parent_id, slug, name, path)
select t.id, u.id, v.slug, v.name, v.slug::extensions.ltree
from (values ('SP', 'ra753', 'Região A 753'), ('SP', 'rb753', 'Região B 753'), ('MG', 'rc753', 'Região C 753'))
  as v (state, slug, name)
join public.unit_types t on t.key = 'region'
join public.units u on u.state_code = v.state;

create temp table people (name text primary key, id uuid not null unique, municipality integer not null);
insert into people values
  ('nat', '00000000-0000-0000-0000-000000753001', 3106200),  -- manager nacional
  ('spm', '00000000-0000-0000-0000-000000753002', 3550308),  -- manager de SP
  ('mgm', '00000000-0000-0000-0000-000000753003', 3106200),  -- manager de MG
  ('am',  '00000000-0000-0000-0000-000000753004', 3547809),  -- manager da região A
  ('bm',  '00000000-0000-0000-0000-000000753005', 3548708),  -- manager da região B
  ('mon', '00000000-0000-0000-0000-000000753006', 3547809),  -- monitor da região A
  ('hc',  '00000000-0000-0000-0000-000000753007', 3547809),  -- líder de casa na região A
  ('ana', '00000000-0000-0000-0000-000000753008', 3547809),
  ('bia', '00000000-0000-0000-0000-000000753009', 3547809),
  ('cai', '00000000-0000-0000-0000-000000753010', 3547809),
  ('dan', '00000000-0000-0000-0000-000000753011', 3547809),
  ('eva', '00000000-0000-0000-0000-000000753012', 3548708);  -- região B
grant select on people to authenticated;
create temp table unit_ids (code text primary key, id uuid not null);
grant select on unit_ids to authenticated;
insert into unit_ids
select slug, id from public.units where slug in ('ra753', 'rb753', 'rc753')
union all select state_code, id from public.units where state_code in ('SP', 'MG')
union all select 'br', id from public.units where parent_id is null;
create function pg_temp.person(p_name text) returns uuid language sql stable as $$ select id from people where name = p_name $$;
create function pg_temp.unit(p_code text) returns uuid language sql stable as $$ select id from unit_ids where code = p_code $$;
create function pg_temp.login(p_name text) returns void language sql as $$
  select set_config('request.jwt.claims', json_build_object('sub', pg_temp.person(p_name), 'role', 'authenticated')::text, true)
$$;
create function pg_temp.ask(p_name text, p_to text, p_reason text default 'house_balance') returns text language sql as $$
  select format('select public.request_relocation(%L, %L, %L)', pg_temp.person(p_name), pg_temp.unit(p_to), p_reason)
$$;
-- O pedido pendente da pessoa, lido fora da RLS.
create function pg_temp.pending_of(p_name text) returns uuid language sql stable security definer as $$
  select id from public.relocation_requests where profile_id = (select id from people where name = p_name) and status = 'pending'
$$;
create function pg_temp.decide(p_name text, p_approve boolean) returns text language sql as $$
  select format('select public.decide_relocation_request(%L, %L)', pg_temp.pending_of(p_name), p_approve)
$$;
create function pg_temp.events(p_name text, p_event text) returns integer language sql stable security definer as $$
  select count(*)::int from public.audit_log where event = p_event and target_id = (select id from people where name = p_name)
$$;
create function pg_temp.queue() returns text language sql as $$
  select coalesce(string_agg(p.name, ' ' order by p.name), '') from public.relocation_requests_to_decide() as r join people as p on p.id = r.profile_id
$$;
create function pg_temp.pending_count() returns integer language sql as $$
  select coalesce((select total from public.coordination_pending() where queue = 'relocations'), 0)
$$;

insert into public.unit_coverage (unit_id, municipality_code) values
  (pg_temp.unit('ra753'), 3547809), (pg_temp.unit('rb753'), 3548708);
insert into auth.users (id, email) select id, name || '753@exemplo.org' from people;
insert into public.profiles (id, display_name_enc, municipality_code, consent_version)
select id, 'v1.AAAAAAAAAAAAAAAA.' || rpad(name, 22, 'x'), municipality, 'v1' from people;
update public.profiles set access_status = 'active', status = 'active' where id in (select id from people);
insert into public.consent_acceptances (user_id, version) select id, app.current_consent_version() from people;
insert into public.house_members (profile_id, house_key, join_method, joined_at, accepted_at)
select id, 'esparta', 'self', now() - interval '8 days', now() - interval '8 days' from people;
insert into public.role_assignments (profile_id, role, unit_id, house_key) values
  (pg_temp.person('nat'), 'manager', pg_temp.unit('br'), null),
  (pg_temp.person('spm'), 'manager', pg_temp.unit('SP'), null),
  (pg_temp.person('mgm'), 'manager', pg_temp.unit('MG'), null),
  (pg_temp.person('am'), 'manager', pg_temp.unit('ra753'), null),
  (pg_temp.person('bm'), 'manager', pg_temp.unit('rb753'), null),
  (pg_temp.person('mon'), 'monitor', pg_temp.unit('ra753'), null),
  (pg_temp.person('hc'), 'house_coordinator', pg_temp.unit('ra753'), 'esparta');

-- 1. Sem acesso direto; sem sessão não executa.
set local role anon;
select throws_ok($$ select public.request_relocation(null, null, 'house_balance') $$, '42501', null, 'sem sessão não pede');
set local role authenticated;
select pg_temp.login('am');
select throws_ok($$ select count(*) from public.relocation_requests $$, '42501', null, 'ninguém lê os pedidos direto pela API');

-- 2. Quem não pede.
select pg_temp.login('bm');
select throws_ok(pg_temp.ask('ana', 'rb753'), '42501', null, 'o coordenador de outra regional não pede');
select pg_temp.login('mon');
select throws_ok(pg_temp.ask('ana', 'rb753'), '42501', null, 'o monitor não pede');
select pg_temp.login('hc');
select throws_ok(pg_temp.ask('ana', 'rb753'), '42501', null, 'o líder de casa não pede');
select pg_temp.login('ana');
select throws_ok(pg_temp.ask('ana', 'rb753'), '42501', null, 'a própria pessoa não pede');
select pg_temp.login('spm');
select throws_ok(pg_temp.ask('ana', 'rb753'), '42501', null, 'o coordenador estadual não pede: remaneja direto');
select pg_temp.login('am');
select throws_ok(pg_temp.ask('am', 'rb753'), '42501', null, 'o coordenador regional não pede por si mesmo');
select is(public.relocation_request_options(pg_temp.person('eva')), null, 'nem vê as opções de quem é de outra regional');
select is(array(select public.relocation_requestable_people(array[pg_temp.person('ana'), pg_temp.person('eva'), pg_temp.person('am')]))::text,
  array[pg_temp.person('ana')]::text, 'na busca, o link só em quem ele pode pedir');

-- 3. O que não vale como pedido.
select throws_ok(pg_temp.ask('ana', 'ra753'), '22023', 'invalid_destination', 'a própria regional não é destino');
select throws_ok(pg_temp.ask('ana', 'SP'), '22023', 'invalid_destination', 'o estado não é destino de pedido');
select throws_ok(pg_temp.ask('ana', 'rb753', 'porque sim'), '22023', 'invalid_reason', 'motivo fora da lista');
select throws_ok(pg_temp.ask('ana', 'rb753', 'other'), '22023', 'invalid_note', 'outro motivo sem texto');
select throws_ok(format('select public.request_relocation(%L, %L, %L, %L)', pg_temp.person('ana'), pg_temp.unit('rb753'), 'other', repeat('x', 121)),
  '22023', 'invalid_note', 'texto longo demais');
select throws_ok(pg_temp.ask('hc', 'rb753'), '22023', 'role_at_origin:house_coordinator', 'papel na origem recusa e diz qual');

-- 4. Pede.
select ok(exists (select 1 from jsonb_array_elements(public.relocation_request_options(pg_temp.person('ana'))->'targets') as e
                  where e->>'id' = pg_temp.unit('rc753')::text), 'as opções trazem regionais de outro estado');
select lives_ok(pg_temp.ask('ana', 'rb753'), 'o coordenador regional pede dentro do estado');
select throws_ok(pg_temp.ask('ana', 'rc753'), 'PT409', 'relocation_request_exists', 'um pedido pendente por pessoa');
select is(public.relocation_request_options(pg_temp.person('ana'))->>'has_pending', 'true', 'a tela sabe do pendente');
select lives_ok(pg_temp.ask('bia', 'rc753', 'proximity'), 'e entre estados');
select is((select count(*)::int from public.my_relocation_requests()), 2, 'quem pediu vê os seus pedidos');
select is(pg_temp.queue(), '', 'mas não tem o que decidir');
select throws_ok(pg_temp.decide('ana', true), '42501', null, 'nem aprova o próprio pedido');
reset role;
select is((select unit_id from public.unit_members where profile_id = pg_temp.person('ana') and left_at is null), pg_temp.unit('ra753'),
  'pedir não move a pessoa');
select is((select reason || ':' || (actor_id = pg_temp.person('am'))::text from public.audit_log
           where event = 'relocation_requested' and target_id = pg_temp.person('bia')
             and from_unit_id = pg_temp.unit('ra753') and to_unit_id = pg_temp.unit('rc753')), 'proximity:true',
  'auditoria do pedido: quem, origem, destino e motivo');

-- 5. A pessoa não vê o pedido pendente.
set local role authenticated;
select pg_temp.login('ana');
select is((select count(*)::int from public.my_relocation_requests()), 0, 'a pessoa não vê o pedido');
select is((select count(*)::int from public.audit_log where event like 'relocation%'), 0, 'nem na auditoria');
select is((select count(*)::int from jsonb_array_elements((public.export_own_data())->'audit_events') as e where e->>'event' like 'relocation%'), 0,
  'nem nos eventos de Baixar meus dados');
select is((public.export_own_data())->'relocation_requests', '[]'::jsonb, 'nem na lista de pedidos dela');
select throws_ok(pg_temp.decide('ana', true), '42501', null, 'e não decide');

-- 6. Quem vê a fila: o estado, só o de dentro dele; a Nacional, todos.
select pg_temp.login('spm');
select is(pg_temp.queue(), 'ana', 'o estado vê o pedido de dentro do estado, não o de fora');
select is(pg_temp.pending_count(), 1, 'e "Para fazer agora" conta o mesmo');
select throws_ok(pg_temp.decide('bia', true), '42501', null, 'o estado não decide entre estados');
select pg_temp.login('mgm');
select is(pg_temp.queue(), '', 'o estado de destino não vê o pedido entre estados');
select throws_ok(pg_temp.decide('bia', false), '42501', null, 'nem recusa');
select pg_temp.login('bm');
select is(pg_temp.queue(), '', 'o coordenador da regional de destino não vê');
select pg_temp.login('nat');
select is(pg_temp.queue(), 'ana bia', 'a Nacional vê os dois');
select is(pg_temp.pending_count(), 2, 'e conta os dois');

-- 7. Aprovar remaneja, com quem decidiu.
select pg_temp.login('spm');
select lives_ok(pg_temp.decide('ana', true), 'o estado aprova');
reset role;
select is((select unit_id from public.unit_members where profile_id = pg_temp.person('ana') and left_at is null), pg_temp.unit('rb753'),
  'a pessoa passa para a regional pedida');
select is((select status || ':' || (decided_by = pg_temp.person('spm'))::text from public.relocation_requests where profile_id = pg_temp.person('ana')),
  'approved:true', 'o pedido fica aprovado, com quem decidiu');
select is(pg_temp.events('ana', 'relocation_request_approved') + pg_temp.events('ana', 'member_relocated'), 2, 'os dois eventos na auditoria');
set local role authenticated;
select pg_temp.login('ana');
select is((select array_agg(k order by k) from jsonb_object_keys((public.export_own_data())->'relocation_requests'->0) as k),
  array['closed_at', 'created_at', 'from_unit', 'reason', 'reason_note', 'status', 'to_unit'], 'decidido, o pedido sai para a pessoa, sem quem pediu nem quem decidiu');
select pg_temp.login('am');
select is((select status || ':' || (name_enc is null)::text from public.my_relocation_requests() where profile_id = pg_temp.person('ana')),
  'approved:true', 'quem pediu vê o resultado, sem o nome de quem já não acompanha');

-- 8. Recusar não move; a Nacional decide entre estados.
select pg_temp.login('nat');
select lives_ok(pg_temp.decide('bia', false), 'a Nacional recusa');
reset role;
select is((select unit_id from public.unit_members where profile_id = pg_temp.person('bia') and left_at is null), pg_temp.unit('ra753'),
  'recusar não move a pessoa');
select is(pg_temp.events('bia', 'relocation_request_refused'), 1, 'e fica na auditoria');
set local role authenticated;
select pg_temp.login('am');
select lives_ok(pg_temp.ask('bia', 'rb753', 'person_asked'), 'depois da recusa, dá para pedir de novo');

-- 9. Desistir: só quem pediu.
select pg_temp.login('bm');
select throws_ok(format('select public.cancel_relocation_request(%L)', pg_temp.pending_of('bia')), '42501', null, 'outro coordenador não cancela');
select pg_temp.login('am');
select lives_ok(format('select public.cancel_relocation_request(%L)', pg_temp.pending_of('bia')), 'quem pediu cancela');
select is(pg_temp.pending_of('bia'), null, 'e o pedido sai da fila');

-- 10. Expira em 14 dias, com registro sem autor.
select lives_ok(format('select public.request_relocation(%L, %L, %L, %L)', pg_temp.person('cai'), pg_temp.unit('rb753'), 'other', '  Mudança de turno  '),
  'pedido com outro motivo');
select is((select reason_note from public.my_relocation_requests() where profile_id = pg_temp.person('cai')), 'Mudança de turno', 'quem pediu lê o texto, sem as pontas');
select pg_temp.login('spm');
select is((select reason_note from public.relocation_requests_to_decide() where profile_id = pg_temp.person('cai')), 'Mudança de turno', 'e quem decide também');
select is((select reason from public.audit_log where event = 'relocation_requested' and target_id = pg_temp.person('cai')), 'other',
  'a auditoria guarda só o código, sem o texto');
reset role;
update public.relocation_requests set created_at = now() - interval '14 days 1 minute' where profile_id = pg_temp.person('cai');
set local role authenticated;
select pg_temp.login('spm');
select is(pg_temp.pending_count(), 0, 'o vencido não conta em "Para fazer agora"');
select throws_ok(pg_temp.decide('cai', true), 'PT409', 'relocation_request_closed', 'nem pode ser aprovado');
select is(pg_temp.queue(), '', 'nem aparece na fila');
reset role;
select is((select status from public.relocation_requests where profile_id = pg_temp.person('cai')), 'expired', 'fica expirado');
select ok(exists (select 1 from public.audit_log where event = 'relocation_request_expired' and target_id = pg_temp.person('cai') and actor_id is null),
  'e registrado, sem autor');

-- 11. Fecha se a autoridade remanejar direto; papel que surgiu depois impede a aprovação e o pedido continua pendente.
set local role authenticated;
select pg_temp.login('am');
select lives_ok(pg_temp.ask('dan', 'rb753'), 'mais um pedido');
reset role;
insert into public.role_assignments (profile_id, role, unit_id) values (pg_temp.person('dan'), 'monitor', pg_temp.unit('ra753'));
set local role authenticated;
select pg_temp.login('spm');
select throws_ok(pg_temp.decide('dan', true), '22023', 'role_at_origin:monitor', 'papel na origem impede aprovar');
reset role;
update public.role_assignments set revoked_at = now() where profile_id = pg_temp.person('dan');
set local role authenticated;
select pg_temp.login('nat');
select lives_ok(format('select public.relocate_person(%L, %L)', pg_temp.person('dan'), pg_temp.unit('rc753')), 'a Nacional remaneja direto');
select is(pg_temp.queue(), '', 'e o pedido sai da fila');
reset role;
select is((select status from public.relocation_requests where profile_id = pg_temp.person('dan')), 'closed', 'encerrado, sem decisão');

select * from finish();
rollback;
