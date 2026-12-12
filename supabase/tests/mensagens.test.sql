-- Mensagens diretas (ADR 0023): escrita só por funções, RLS por participante, envio, lida, apagar, limites, prazo,
-- expurgo, busca de destinatário, exclusão de conta e exportação. Pessoas fictícias, só nesta transação.
begin;
create extension if not exists pgtap with schema extensions;
-- A trava do banco (mensagens_desligadas.test.sql) é ligada só nesta transação.
create or replace function app.messages_enabled() returns boolean language sql stable set search_path = '' as 'select true';

select plan(72);

create function pg_temp.add_unit(p_type text, p_parent text, p_slug text, p_state char(2) default null) returns void language sql as $$
  insert into public.units (type_id, parent_id, slug, name, state_code, path)
  select t.id, u.id, p_slug, p_slug, p_state, (coalesce(u.path::text || '.', '') || p_slug)::extensions.ltree
  from public.unit_types as t left join public.units as u on u.slug = p_parent where t.key = p_type
$$;
truncate public.units cascade;
select pg_temp.add_unit('national', null, 'br');

create temp table people (name text primary key, id uuid not null unique);
insert into people values
  ('ana', '00000000-0000-0000-0000-000000023001'), ('bia', '00000000-0000-0000-0000-000000023002'),
  ('caio', '00000000-0000-0000-0000-000000023003'), ('wait', '00000000-0000-0000-0000-000000023004'),
  ('out', '00000000-0000-0000-0000-000000023005'), ('dani', '00000000-0000-0000-0000-000000023006');
grant select on people to authenticated;
insert into auth.users (id, email) select id, name || '023@exemplo.org' from people;
insert into public.profiles (id, display_name_enc, municipality_code, consent_version)
select id, 'v1.AAAAAAAAAAAAAAAA.' || rpad(name, 22, 'x'), 3550308, 'v1' from people;
update public.profiles set access_status = 'active', status = 'active' where id in (select id from people where name <> 'wait');
insert into public.consent_acceptances (user_id, version) select id, app.current_consent_version() from people;
insert into public.house_members (profile_id, house_key, join_method, joined_at, accepted_at)
select id, 'atenas', 'self', now() - interval '8 days', now() - interval '8 days' from people where name <> 'wait';

insert into app.server_secrets (name, value) values ('questionnaire_signing_key', repeat('k', 40))
on conflict (name) do update set value = excluded.value;

create function pg_temp.person(p_name text) returns uuid language sql stable as $$ select id from people where name = p_name $$;
create function pg_temp.act_as(p_name text) returns void language plpgsql as $$
begin
  perform set_config('request.jwt.claims', json_build_object('sub', pg_temp.person(p_name), 'role', 'authenticated')::text, true);
  perform set_config('role', 'authenticated', true);
end $$;
create function pg_temp.body(p_tag text) returns text language sql immutable as $$ select 'v1.AAAAAAAAAAAAAAAA.' || rpad(p_tag, 22, 'x') $$;
create function pg_temp.msg(n integer) returns uuid language sql immutable as $$
  select ('00000000-0000-4000-8000-0000023' || lpad(n::text, 5, '0'))::uuid $$;
-- Envia como `p_from` a mensagem `n` (o corpo é o próprio número).
create function pg_temp.send(p_from text, p_to text, n integer) returns uuid language plpgsql as $$
declare conversation uuid;
begin
  perform pg_temp.act_as(p_from);
  conversation := public.send_message(pg_temp.person(p_to), pg_temp.msg(n), pg_temp.body('m' || n));
  perform set_config('role', 'postgres', true);
  return conversation;
end $$;
create function pg_temp.age(n integer, p_age interval) returns void language sql as $$
  update public.messages set created_at = now() - p_age where id = pg_temp.msg(n) $$;
create function pg_temp.sign(p_name text, p_issued bigint) returns text language sql stable as $$
  select encode(extensions.hmac('message_recipients|' || pg_temp.person(p_name) || '|' || p_issued, repeat('k', 40), 'sha256'), 'hex') $$;
-- Os números (dois dígitos) das mensagens com texto que `p_name` lê.
create function pg_temp.seen(p_name text) returns text language plpgsql as $$
declare result text;
begin
  perform pg_temp.act_as(p_name);
  select coalesce(string_agg(right(id::text, 2), ',' order by id), '') into result from public.messages where body_enc is not null;
  perform set_config('role', 'postgres', true);
  return result;
end $$;

-- ---------------------------------------------------------------- envio e leitura
select lives_ok($$ select pg_temp.send('ana', 'bia', 1) $$, 'membro ativo envia');
select lives_ok($$ select pg_temp.send('bia', 'ana', 2) $$, 'a resposta usa a mesma conversa');
select is((select count(*)::int from public.conversations), 1, 'uma conversa por par');
select is((select count(*)::int from public.conversation_participants), 2, 'uma linha de caixa por pessoa');
select is(pg_temp.seen('ana'), '01,02', 'quem participa lê');
select is(pg_temp.seen('caio'), '', 'quem não participa não lê');

select pg_temp.act_as('ana');
select is((select count(*)::int from public.conversation_participants), 1, 'só a própria linha da caixa');
select throws_ok($$ insert into public.messages (id, conversation_id, body_enc) select gen_random_uuid(), id, 'x' from public.conversations $$,
  '42501', null, 'não grava mensagem pela API');
select throws_ok($$ update public.messages set read_at = now() $$, '42501', null, 'não marca lida pela API');
select throws_ok($$ delete from public.messages $$, '42501', null, 'não apaga pela API');
select throws_ok($$ insert into public.message_blocks (blocker_id, blocked_id) values (gen_random_uuid(), gen_random_uuid()) $$,
  '42501', null, 'não bloqueia pela API');
select throws_ok($$ select * from public.message_retained $$, '42501', null, 'o texto guardado não tem leitura');
select throws_ok($$ select * from public.message_reports $$, '42501', null, 'as denúncias não têm leitura direta');
select throws_ok(format($$ select public.send_message(%L, gen_random_uuid(), %L) $$, pg_temp.person('ana'), pg_temp.body('a')),
  'PT422', 'message_unavailable', 'não escreve para si');
select throws_ok(format($$ select public.send_message(gen_random_uuid(), gen_random_uuid(), %L) $$, pg_temp.body('a')),
  'PT422', 'message_unavailable', 'destinatário inexistente');
select throws_ok(format($$ select public.send_message(%L, gen_random_uuid(), 'texto puro') $$, pg_temp.person('bia')),
  '22023', null, 'texto puro é recusado');
select lives_ok(format($$ select public.send_message(%L, gen_random_uuid(), %L) $$, pg_temp.person('wait'), pg_temp.body('w')),
  'destinatário inativo: a resposta é a mesma de um envio');
select pg_temp.act_as('wait');
select throws_ok(format($$ select public.send_message(%L, gen_random_uuid(), %L) $$, pg_temp.person('ana'), pg_temp.body('w')),
  '42501', null, 'quem não é membro ativo não envia');
select is((select count(*)::int from public.messages), 0, 'nem lê');
reset role;

select pg_temp.act_as('bia');
select is(public.unread_messages(), 1, 'não lida contada');
select is((select unread from public.inbox()), 1, 'a caixa mostra as não lidas');
select lives_ok($$ select public.mark_conversation_read((select id from public.conversations)) $$, 'abrir marca como lida');
select is(public.unread_messages(), 0, 'sem não lidas');
reset role;
select is((select read_at is not null from public.messages where id = pg_temp.msg(1)), true, 'quem enviou vê a lida');
select is((select read_at is null from public.messages where id = pg_temp.msg(2)), true, 'a própria mensagem não vira lida');

-- A lida tem teto: só até o que a tela mostrou (`p_until`), e nunca depois de agora.
select pg_temp.send('ana', 'bia', 40);
select pg_temp.send('ana', 'bia', 41);
select pg_temp.age(40, interval '2 minutes');
select pg_temp.act_as('bia');
select public.mark_conversation_read((select id from public.conversations), now() - interval '1 minute');
reset role;
select is((select read_at is not null from public.messages where id = pg_temp.msg(40)), true, 'lida até onde a tela mostrou');
select is((select read_at from public.messages where id = pg_temp.msg(41)), null, 'a que chegou depois continua não lida');
select pg_temp.age(41, interval '-1 hour');
select pg_temp.act_as('bia');
select public.mark_conversation_read((select id from public.conversations), now() + interval '1 day');
reset role;
select is((select read_at from public.messages where id = pg_temp.msg(41)), null, 'um limite no futuro vale só até agora');
delete from public.messages where id in (pg_temp.msg(40), pg_temp.msg(41));

-- ---------------------------------------------------------------- apagar
select pg_temp.send('ana', 'bia', 3);
select pg_temp.age(3, interval '16 minutes');
select pg_temp.act_as('ana');
select throws_ok(format($$ select public.delete_message_for_both(%L) $$, pg_temp.msg(3)), 'PT409', null, 'fora dos 15 minutos');
select throws_ok(format($$ select public.delete_message_for_both(%L) $$, pg_temp.msg(2)), 'PT422', null, 'só quem enviou apaga para os dois');
select lives_ok(format($$ select public.delete_message_for_both(%L) $$, pg_temp.msg(1)), 'dentro da janela');
select is((select body_enc is null and erased_at is not null from public.messages where id = pg_temp.msg(1)), true,
  'o texto sai das duas caixas na hora');
reset role;
select is((select count(*)::int from public.message_retained where message_id = pg_temp.msg(1)), 1, 'e fica guardado, escondido');
update public.message_retained set retained_at = now() - interval '8 days';
select app.purge_expired_messages();
select is((select count(*)::int from public.message_retained), 0, 'depois de 7 dias o guardado é apagado');

select pg_temp.act_as('ana');
select lives_ok(format($$ select public.delete_message_for_me(%L) $$, pg_temp.msg(2)), 'apaga da própria caixa');
select is((select count(*)::int from public.messages where id = pg_temp.msg(2)), 0, 'some para quem apagou');
reset role;
select is(pg_temp.seen('bia'), '02,03', 'o outro continua vendo');
select pg_temp.act_as('bia');
select public.delete_message_for_me(pg_temp.msg(2));
reset role;
select is((select body_enc from public.messages where id = pg_temp.msg(2)), null, 'os dois apagaram: o texto sai do banco');
select pg_temp.act_as('bia');
select lives_ok($$ select public.delete_conversation_for_me((select id from public.conversations limit 1)) $$, 'apaga a conversa da própria caixa');
select is((select count(*)::int from public.inbox()), 0, 'sem mensagem visível, a conversa sai da caixa');
reset role;

-- ---------------------------------------------------------------- limites
select pg_temp.send('caio', 'ana', 10);
insert into public.messages (id, conversation_id, sender_id, body_enc)
select gen_random_uuid(), m.conversation_id, m.sender_id, pg_temp.body('lim')
from public.messages as m, generate_series(1, 59) where m.id = pg_temp.msg(10);
create function pg_temp.refusal(p_from text, p_to text) returns text language plpgsql as $$
declare detail text;
begin
  perform pg_temp.act_as(p_from);
  perform public.send_message(pg_temp.person(p_to), gen_random_uuid(), pg_temp.body('z'));
  perform set_config('role', 'postgres', true);
  return 'aceito';
exception when program_limit_exceeded then
  get stacked diagnostics detail = pg_exception_detail;
  perform set_config('role', 'postgres', true);
  return detail;
end $$;
select is(pg_temp.refusal('caio', 'ana'), '60', '60 mensagens por hora');
delete from public.messages where sender_id = pg_temp.person('caio');
insert into public.conversations (started_by) select pg_temp.person('caio') from generate_series(1, 9);
select is(pg_temp.refusal('caio', 'bia'), '60', '10 conversas novas por hora (a de ana conta)');
select is(pg_temp.refusal('caio', 'ana'), 'aceito', 'o limite de conversas não barra a conversa que já existe');
update public.conversations set created_at = now() - interval '2 hours' where started_by = pg_temp.person('caio');
insert into public.conversations (started_by, created_at) select pg_temp.person('caio'), now() - interval '2 hours' from generate_series(1, 20);
select is(pg_temp.refusal('caio', 'bia'), '1320', '30 conversas novas por dia');

-- ---------------------------------------------------------------- prazo e expurgo
truncate public.conversations cascade;
select pg_temp.send('ana', 'bia', 20);
select pg_temp.send('ana', 'bia', 21);
select pg_temp.age(20, interval '181 days');
select pg_temp.age(21, interval '179 days');
select is(pg_temp.seen('bia'), '21', 'o vencido some na leitura, antes do expurgo');
select is(app.message_retention_days(), 180, 'o prazo do banco é o da config');
select app.purge_expired_messages();
select is((select count(*)::int from public.messages), 1, 'o expurgo apaga o vencido');
select is((select last_message_at from public.conversation_participants where profile_id = pg_temp.person('bia')),
  now() - interval '179 days', 'a data da caixa volta à mensagem que sobrou');
select pg_temp.age(21, interval '181 days');
select app.purge_expired_messages();
select is((select (select count(*) from public.conversations) + (select count(*) from public.conversation_participants))::int, 0,
  'sem mensagem, a conversa e os participantes somem');
select is(has_function_privilege('authenticated', 'app.purge_expired_messages(integer)', 'execute'), false, 'o expurgo não é chamável pela API');

-- ---------------------------------------------------------------- busca de destinatário
select pg_temp.act_as('ana');
select throws_ok($$ select * from public.message_recipients(extract(epoch from now())::bigint, 'x') $$, '42501', null, 'sem assinatura do servidor');
select throws_ok(format($$ select * from public.message_recipients(%s, %L) $$, extract(epoch from now())::bigint - 400,
  pg_temp.sign('ana', extract(epoch from now())::bigint - 400)), '42501', null, 'assinatura velha');
select throws_ok(format($$ select * from public.message_recipients(%s, %L) $$, extract(epoch from now())::bigint,
  pg_temp.sign('bia', extract(epoch from now())::bigint)), '42501', null, 'assinatura de outra pessoa');
create function pg_temp.found(p_name text) returns text language plpgsql as $$
declare result text; issued bigint := extract(epoch from now())::bigint; signature text := pg_temp.sign(p_name, issued);
begin
  perform pg_temp.act_as(p_name);
  select string_agg(p.name, ',' order by p.name) into result
  from jsonb_array_elements(public.message_recipients(issued, signature)) as r join people as p on p.id = (r ->> 0)::uuid;
  perform set_config('role', 'postgres', true);
  return result;
end $$;
reset role;
select is(pg_temp.found('ana'), 'bia,caio,dani,out', 'membros ativos, menos a própria pessoa e quem não é membro');
select pg_temp.act_as('ana');
select public.block_member_messages(pg_temp.person('bia'));
reset role;
select is(pg_temp.found('ana'), 'caio,dani,out', 'quem bloqueou não acha a bloqueada');
select is(pg_temp.found('bia'), 'ana,caio,dani,out', 'a bloqueada continua achando quem a bloqueou');
create function pg_temp.houses(p_name text) returns text language plpgsql as $$
declare result text; issued bigint := extract(epoch from now())::bigint; signature text := pg_temp.sign(p_name, issued);
begin
  perform pg_temp.act_as(p_name);
  select string_agg(distinct r ->> 2, ',') into result from jsonb_array_elements(public.message_recipients(issued, signature)) as r;
  perform set_config('role', 'postgres', true);
  return result;
end $$;
select is(pg_temp.houses('caio'), 'atenas', 'o resultado traz a casa');
-- A API corta conjuntos em 1000 linhas (`max_rows`): a lista sai num valor só, inteira.
select function_returns('public', 'message_recipients', array['bigint', 'text'], 'jsonb', 'a busca não é cortada pela API');
insert into app.message_search_attempts (profile_id) select pg_temp.person('dani') from generate_series(1, 60);
select throws_ok($$ select pg_temp.found('dani') $$, '54000', null, '60 buscas por hora');
reset role;
update app.message_search_attempts set created_at = now() - interval '2 hours';
insert into app.message_search_attempts (profile_id, created_at) select pg_temp.person('dani'), now() - interval '2 hours' from generate_series(1, 140);
select throws_ok($$ select pg_temp.found('dani') $$, '54000', null, '200 buscas por dia');
reset role;

-- ---------------------------------------------------------------- exportação
truncate public.conversations cascade;
select pg_temp.send('ana', 'caio', 30);
select pg_temp.send('caio', 'ana', 31);
select pg_temp.send('ana', 'caio', 32);
select pg_temp.age(30, interval '3 minutes');
select pg_temp.age(31, interval '2 minutes');
select pg_temp.act_as('ana');
select public.delete_message_for_me(pg_temp.msg(32));
create temp table exported as select public.export_own_data() as data;
reset role;
select is((select jsonb_array_length(data -> 'messages') from exported), 2, 'as mensagens visíveis na caixa');
select is((select data -> 'messages' -> 0 ->> 'from_me' from exported), 'true', 'com o lado');
select is((select data -> 'messages' -> 1 ->> 'other_id' from exported), pg_temp.person('caio')::text, 'e o outro, para o app decifrar o nome');
select is((select data -> 'blocked_members' -> 0 ->> 'id' from exported), pg_temp.person('bia')::text, 'e quem ela bloqueou');
select pg_temp.act_as('bia');
select is(jsonb_array_length(public.export_own_data() -> 'blocked_members'), 0, 'quem foi bloqueado não sabe');
reset role;

-- ---------------------------------------------------------------- exclusão de conta
delete from auth.users where id = pg_temp.person('ana');
select is((select count(*)::int from public.messages where body_enc is not null), 3, 'o que a pessoa enviou fica');
select is((select count(*)::int from public.messages where sender_id is null), 2, 'sem o autor');
select is((select peer_id from public.conversation_participants where profile_id = pg_temp.person('caio')), null, 'o outro vê "conta excluída"');
select is((select (select count(*) from public.conversation_participants where profile_id <> pg_temp.person('caio'))
  + (select count(*) from public.message_hidden) + (select count(*) from public.message_blocks))::int, 0,
  'a caixa, as marcas e os bloqueios dela somem');
select is(pg_temp.seen('caio'), '30,31,32', 'o outro continua lendo, inclusive o que ela tinha apagado só da caixa dela');
select pg_temp.act_as('caio');
select throws_ok(format($$ select public.send_message(%L, gen_random_uuid(), %L) $$, pg_temp.person('ana'), pg_temp.body('a')),
  'PT422', 'message_unavailable', 'não se escreve para conta excluída');
select public.delete_conversation_for_me((select id from public.conversations));
reset role;
select is((select count(*)::int from public.messages where body_enc is not null), 0, 'quando quem sobrou apaga, o texto sai do banco');

select * from finish();
rollback;
