-- Denúncia de mensagem e de conversa (ADR 0023 §9 e §10): quem denuncia, quem abre (falha fechado, comparando antes
-- e depois de cada mudança, para a mesma pessoa), o que aparece, o que a denúncia aberta segura, e a auditoria.
-- Pessoas fictícias, só nesta transação.
begin;
create extension if not exists pgtap with schema extensions;
-- A trava do banco (mensagens_desligadas.test.sql) é ligada só nesta transação.
create or replace function app.messages_enabled() returns boolean language sql stable set search_path = '' as 'select true';

select plan(52);

create function pg_temp.add_unit(p_type text, p_parent text, p_slug text, p_state char(2) default null) returns void language sql as $$
  insert into public.units (type_id, parent_id, slug, name, state_code, path)
  select t.id, u.id, p_slug, p_slug, p_state, (coalesce(u.path::text || '.', '') || p_slug)::extensions.ltree
  from public.unit_types as t left join public.units as u on u.slug = p_parent where t.key = p_type
$$;
truncate public.units cascade;
select pg_temp.add_unit('national', null, 'br');
select pg_temp.add_unit('state', 'br', 'sp', 'SP');
select pg_temp.add_unit('region', 'sp', 'reg_a');
select pg_temp.add_unit('region', 'sp', 'reg_b');

create temp table people (name text primary key, id uuid not null unique, unit text);
insert into people values
  ('ana', '00000000-0000-0000-0000-000000023201', 'reg_a'),   -- denunciada
  ('bia', '00000000-0000-0000-0000-000000023202', 'reg_a'),   -- denuncia
  ('caio', '00000000-0000-0000-0000-000000023203', 'reg_b'),
  ('ra', '00000000-0000-0000-0000-000000023204', 'reg_a'),    -- gestor da região da bia
  ('rb', '00000000-0000-0000-0000-000000023205', 'reg_b'),    -- gestor de outra região
  ('mon', '00000000-0000-0000-0000-000000023206', 'reg_a'),   -- monitor
  ('nat', '00000000-0000-0000-0000-000000023207', null),      -- nacional
  ('tech', '00000000-0000-0000-0000-000000023208', null);
grant select on people to authenticated;
insert into auth.users (id, email) select id, name || '0232@exemplo.org' from people;
insert into public.profiles (id, display_name_enc, municipality_code, consent_version)
select id, 'v1.AAAAAAAAAAAAAAAA.' || rpad(name, 22, 'x'), 3550308, 'v1' from people;
update public.profiles set access_status = 'active', status = 'active';
insert into public.consent_acceptances (user_id, version) select id, app.current_consent_version() from people;
insert into public.house_members (profile_id, house_key, join_method, joined_at, accepted_at)
select id, 'atenas', 'self', now() - interval '8 days', now() - interval '8 days' from people;
delete from public.unit_members;
insert into public.unit_members (unit_id, profile_id) select u.id, p.id from people as p join public.units as u on u.slug = p.unit;
insert into public.role_assignments (profile_id, role, unit_id)
select p.id, v.role, u.id
from (values ('ra', 'manager', 'reg_a'), ('rb', 'manager', 'reg_b'), ('mon', 'monitor', 'reg_a'), ('nat', 'manager', 'br'),
  ('tech', 'tech_admin', 'br')) as v (person, role, unit)
join people as p on p.name = v.person join public.units as u on u.slug = v.unit;

create function pg_temp.person(p_name text) returns uuid language sql stable as $$ select id from people where name = p_name $$;
create function pg_temp.act_as(p_name text) returns void language plpgsql as $$
begin
  perform set_config('request.jwt.claims', json_build_object('sub', pg_temp.person(p_name), 'role', 'authenticated')::text, true);
  perform set_config('role', 'authenticated', true);
end $$;
create function pg_temp.body(p_tag text) returns text language sql immutable as $$ select 'v1.AAAAAAAAAAAAAAAA.' || rpad(p_tag, 22, 'x') $$;
create function pg_temp.msg(n integer) returns uuid language sql immutable as $$
  select ('00000000-0000-4000-8000-0000232' || lpad(n::text, 5, '0'))::uuid $$;
create function pg_temp.send(p_from text, p_to text, n integer, p_age interval default '0') returns void language plpgsql as $$
begin
  perform pg_temp.act_as(p_from);
  perform public.send_message(pg_temp.person(p_to), pg_temp.msg(n), pg_temp.body('m' || n));
  perform set_config('role', 'postgres', true);
  update public.messages set created_at = now() - p_age where id = pg_temp.msg(n);
end $$;
-- A denúncia da mensagem `p_about`; sem número, a da conversa.
create function pg_temp.report(p_about integer default null) returns uuid language sql stable security definer as $$
  select id from public.message_reports where message_id is not distinct from case when p_about is null then null else pg_temp.msg(p_about) end
    and (p_about is not null or status = 'open') limit 1 $$;
create temp table report_ids (about text primary key, id uuid);
grant select on report_ids to authenticated;
-- O que `p_name` recebe ao abrir: os números das mensagens (com `-` sem texto), ou o código da recusa.
create function pg_temp.open(p_name text, p_about text) returns text language plpgsql as $$
declare result text; target uuid := (select id from report_ids where about = p_about);
begin
  perform pg_temp.act_as(p_name);
  select string_agg(right(o.item ->> 0, 2) || case when o.item ->> 2 is null then '-' else '' end, ',' order by o.position)
  into result from jsonb_array_elements(public.open_reported_conversation(target, 'harassment') -> 'messages') with ordinality as o (item, position);
  perform set_config('role', 'postgres', true);
  return result;
exception when others then
  perform set_config('role', 'postgres', true);
  return sqlstate;
end $$;
create function pg_temp.listed(p_name text) returns integer language plpgsql as $$
declare n integer;
begin
  perform pg_temp.act_as(p_name);
  select count(*) into n from public.message_reports_to_review();
  perform set_config('role', 'postgres', true);
  return n;
exception when others then
  perform set_config('role', 'postgres', true);
  return -1;
end $$;

select pg_temp.send('ana', 'bia', 1, interval '3 hours');
select pg_temp.send('bia', 'ana', 2, interval '2 hours');
select pg_temp.send('ana', 'bia', 3, interval '1 hour');
select pg_temp.send('ana', 'bia', 4, interval '5 minutes');
select pg_temp.send('ana', 'caio', 9);

select pg_temp.act_as('bia');
select public.delete_message_for_me(pg_temp.msg(1));
reset role;

-- ---------------------------------------------------------------- denunciar
select pg_temp.act_as('bia');
select throws_ok(format($$ select public.report_message(%L) $$, pg_temp.msg(2)), 'PT422', null, 'não denuncia a própria mensagem');
select throws_ok(format($$ select public.report_message(%L) $$, pg_temp.msg(9)), 'PT422', null, 'nem a de conversa alheia');
select throws_ok(format($$ select public.report_message(%L, 'porque sim') $$, pg_temp.msg(3)), '22023', null, 'motivo só de lista fechada');
select lives_ok(format($$ select public.report_message(%L, 'threat') $$, pg_temp.msg(3)), 'quem recebeu denuncia');
select lives_ok(format($$ select public.report_message(%L, 'spam') $$, pg_temp.msg(3)), 'denunciar de novo responde igual');
reset role;
select is((select count(*)::int from public.message_reports), 1, 'sem duplicar');
select results_eq(
  $$ select route, message, about_id from public.problem_reports $$,
  format($$ values ('/mensagens/[id]'::text, 'Denúncia de mensagem. Motivo: ameaça.'::text, %L::uuid) $$, pg_temp.person('ana')),
  'o relato leva só o motivo, nunca o texto');
insert into report_ids values ('3', pg_temp.report(3));
update public.message_reports set created_at = now() - interval '30 minutes';
select pg_temp.send('ana', 'bia', 5);
delete from public.messages where id = pg_temp.msg(9);
select pg_temp.send('caio', 'ana', 11);
select pg_temp.act_as('caio');
select throws_ok($$ select public.report_conversation((select c.conversation_id from public.conversation_participants as c), 'spam') $$,
  'PT422', null, 'sem ter recebido nada da pessoa, a função recusa');
reset role;

-- ---------------------------------------------------------------- quem abre
select is(pg_temp.open('ra', '3'), '01,02,03', 'gestor acima: a conversa até a denúncia, inclusive o apagado da caixa de quem denunciou');
select is(pg_temp.open('nat', '3'), '01,02,03', 'a nacional abre');
select is(pg_temp.open('rb', '3'), 'PT422', 'gestor de outra região não');
select is(pg_temp.open('mon', '3'), 'PT422', 'monitor não');
select is(pg_temp.open('tech', '3'), 'PT422', 'tech_admin sem papel de gestão não');
select is(pg_temp.open('bia', '3'), 'PT422', 'quem participa não');
select is(pg_temp.open('ana', '3'), 'PT422', 'quem foi denunciado não');
select is(pg_temp.listed('ra'), 1, 'a lista mostra o que a pessoa pode abrir');
select is(pg_temp.listed('rb'), 0, 'e nada além');
select pg_temp.act_as('ra');
select throws_ok(format($$ select * from public.open_reported_conversation(%L, 'curiosidade') $$, (select id from report_ids where about = '3')),
  '22023', null, 'abrir exige motivo da lista');
reset role;
select results_eq(
  $$ select actor_id, target_id, reason from public.audit_log where event = 'reported_conversation_opened' order by id limit 1 $$,
  format($$ values (%L::uuid, %L::uuid, 'harassment'::text) $$, pg_temp.person('ra'), (select id from report_ids where about = '3')),
  'cada abertura fica auditada: quem, a denúncia e o motivo');
select is((select count(*)::int from public.audit_log where event = 'reported_conversation_opened'), 2, 'uma linha por abertura, nenhuma na recusa');
select pg_temp.act_as('ra');
select is((select count(*)::int from public.audit_log where event = 'reported_conversation_opened'), 0, 'só a nacional lê esses eventos');
select pg_temp.act_as('nat');
select is((select count(*)::int from public.audit_log where event = 'reported_conversation_opened'), 2, 'a nacional lê');
reset role;

-- Cada denúncia mostra até o próprio momento.
select pg_temp.act_as('bia');
select public.report_conversation((select conversation_id from public.conversation_participants where peer_id = pg_temp.person('ana')), 'harassment');
reset role;
insert into report_ids values ('conversa', pg_temp.report());
select is(pg_temp.open('ra', 'conversa'), '01,02,03,04,05', 'a denúncia da conversa vai até o momento dela');
select is(pg_temp.open('ra', '3'), '01,02,03', 'a anterior continua como estava');

-- O denunciado acima de quem gerencia: só a nacional. Antes e depois, para a mesma pessoa.
insert into public.role_assignments (profile_id, role, unit_id) select pg_temp.person('ana'), 'manager', id from public.units where slug = 'sp';
select is(pg_temp.open('ra', '3'), 'PT422', 'denunciado com papel acima: o gestor da região deixa de abrir');
select is(pg_temp.open('nat', '3'), '01,02,03', 'a nacional abre');
delete from public.role_assignments where profile_id = pg_temp.person('ana');
select is(pg_temp.open('ra', '3'), '01,02,03', 'sem o papel, volta a abrir');

-- ---------------------------------------------------------------- o que a denúncia aberta segura
select pg_temp.act_as('ana');
select lives_ok(format($$ select public.delete_message_for_both(%L) $$, pg_temp.msg(4)), 'apagar para os dois responde igual com denúncia');
select is((select body_enc from public.messages where id = pg_temp.msg(4)), null, 'e mostra o mesmo');
select public.delete_message_for_me(pg_temp.msg(3));
reset role;
select pg_temp.act_as('bia');
select public.delete_message_for_me(pg_temp.msg(3));
reset role;
update public.message_retained set retained_at = now() - interval '8 days';
-- O tempo passa para as mensagens e as denúncias juntas: as duas primeiras vencem, a denúncia continua no teto.
update public.messages set created_at = created_at - interval '179 days 22 hours 30 minutes';
update public.message_reports set created_at = created_at - interval '179 days 22 hours 30 minutes';
select app.purge_expired_messages();
select is((select count(*)::int from public.message_retained where message_id = pg_temp.msg(4)), 1, 'o guardado fica enquanto a denúncia está aberta');
select isnt((select body_enc from public.messages where id = pg_temp.msg(3)), null, 'os dois apagaram: o texto fica, por causa da denúncia');
select is((select count(*)::int from public.messages where id = pg_temp.msg(1)), 1, 'o vencido também fica');
select is(pg_temp.open('ra', 'conversa'), '01,02,03,04,05', 'e a coordenação abre com o texto');

-- ---------------------------------------------------------------- exclusão de conta
select is(pg_temp.open('ra', '3'), '01,02,03', 'antes da exclusão, o gestor abre');
delete from auth.users where id = pg_temp.person('ana');
select is(pg_temp.open('ra', '3'), 'PT422', 'denunciado excluiu a conta: só a nacional');
select is(pg_temp.listed('ra'), 0, 'e some da lista do gestor');
select is(pg_temp.open('nat', '3'), '01,02,03', 'a prova fica');
delete from auth.users where id = pg_temp.person('bia');
select is((select count(*)::int from public.message_reports where status = 'open'), 2, 'quem denunciou excluiu a conta: a denúncia fica');
select is((select count(*)::int from public.message_reports where problem_report_id is null and reporter_id is null), 2, 'o relato dela sai da fila');
select is(pg_temp.open('nat', '3'), '01,02,03', 'e a nacional ainda abre');

-- ---------------------------------------------------------------- resolver e encerrar
select pg_temp.act_as('ra');
select throws_ok(format($$ select public.resolve_message_report(%L, 'dismissed') $$, (select id from report_ids where about = '3')),
  'PT422', null, 'quem não abre não resolve');
select pg_temp.act_as('nat');
select throws_ok(format($$ select public.resolve_message_report(%L, 'talvez') $$, (select id from report_ids where about = '3')),
  '22023', null, 'desfecho de lista fechada');
select lives_ok(format($$ select public.resolve_message_report(%L, 'action_taken') $$, (select id from report_ids where about = '3')), 'a nacional resolve');
reset role;
select is((select reason from public.audit_log where event = 'message_report_resolved'), 'action_taken', 'auditado com o desfecho');
select is(pg_temp.open('nat', '3'), 'PT422', 'denúncia resolvida não abre mais');
update public.message_reports set created_at = now() - interval '181 days' where status = 'open';
select is(pg_temp.open('nat', 'conversa'), 'PT422', 'passados 180 dias, não abre');
select app.purge_expired_messages();
select is((select count(*)::int from public.message_reports where status = 'open'), 0, 'e se encerra sozinha');
select is((select count(*)::int from public.messages where id = pg_temp.msg(1)), 0, 'o que ela segurava é expurgado');
update public.message_reports set resolved_at = now() - interval '181 days';
select app.purge_expired_messages();
select is((select count(*)::int from public.message_reports), 0, 'a denúncia fechada some depois de 180 dias');

-- ---------------------------------------------------------------- a conversa inteira, sem o corte de 1000 da API
select pg_temp.send('rb', 'caio', 20, interval '2 hours');
insert into public.messages (id, conversation_id, sender_id, body_enc, created_at)
select gen_random_uuid(), m.conversation_id, m.sender_id, m.body_enc, now() - interval '1 hour' + make_interval(secs => n)
from public.messages as m cross join generate_series(1, 1100) as n where m.id = pg_temp.msg(20);
select pg_temp.act_as('caio');
select public.report_message(pg_temp.msg(20), 'spam');
reset role;
insert into report_ids values ('20', pg_temp.report(20));
create temp table opened (result jsonb);
grant insert, select on opened to authenticated;
select pg_temp.act_as('nat');
insert into opened select public.open_reported_conversation((select id from report_ids where about = '20'), 'spam');
reset role;
select is((select jsonb_array_length(result -> 'messages') from opened), 1101, 'vem tudo num valor só, além de 1000');
select is((select result ->> 'about' from opened), pg_temp.msg(20)::text, 'com a mensagem denunciada apontada');
select is((select result -> 'messages' -> 0 ->> 1 from opened), pg_temp.person('rb')::text, 'e quem mandou cada uma');

select * from finish();
rollback;
