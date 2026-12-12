-- Mensagens diretas (ADR 0023): a trava do banco. Até as telas e o termo, enviar, buscar destinatário e bloquear
-- respondem "indisponível" e não gravam nada. Pessoas fictícias, só nesta transação.
begin;
create extension if not exists pgtap with schema extensions;

select plan(11);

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
create function pg_temp.sign(p_name text, p_issued bigint) returns text language sql stable as $$
  select encode(extensions.hmac('message_recipients|' || pg_temp.person(p_name) || '|' || p_issued, repeat('k', 40), 'sha256'), 'hex') $$;
create function pg_temp.stored() returns integer language sql stable security definer as $$
  select ((select count(*) from public.conversations) + (select count(*) from public.conversation_participants)
    + (select count(*) from public.messages) + (select count(*) from public.message_blocks)
    + (select count(*) from app.message_search_attempts))::int $$;
grant execute on all functions in schema pg_temp to authenticated;

select is(app.messages_enabled(), true, 'ligado pela migration das telas');
-- Desligar é redefinir a função: o resto confere que a trava continua valendo.
create or replace function app.messages_enabled() returns boolean language sql stable set search_path = '' as 'select false';

select pg_temp.act_as('ana');
select throws_ok($$ select public.send_message(pg_temp.person('bia'), pg_temp.msg(1), pg_temp.body('m1')) $$,
  'PT422', 'message_unavailable', 'enviar: indisponível');
select throws_ok($$ select * from public.message_recipients(extract(epoch from now())::bigint,
  pg_temp.sign('ana', extract(epoch from now())::bigint)) $$, 'PT422', 'message_unavailable', 'buscar destinatário: indisponível');
select throws_ok($$ select public.block_member_messages(pg_temp.person('bia')) $$,
  'PT422', 'message_unavailable', 'bloquear: indisponível');
select throws_ok($$ select app.messages_enabled() $$, '42501', null, 'o navegador não consulta a trava direto');
select is(pg_temp.stored(), 0, 'desligado, nada gravado: nem conversa, mensagem, bloqueio ou contagem de busca');

-- Ligado, só nesta transação: as mesmas chamadas passam, então a recusa acima era a trava.
set local role postgres;
create or replace function app.messages_enabled() returns boolean language sql stable set search_path = '' as 'select true';

select pg_temp.act_as('ana');
select lives_ok($$ select public.send_message(pg_temp.person('bia'), pg_temp.msg(1), pg_temp.body('m1')) $$, 'ligado: envia');
select lives_ok($$ select * from public.message_recipients(extract(epoch from now())::bigint,
  pg_temp.sign('ana', extract(epoch from now())::bigint)) $$, 'ligado: busca');
select lives_ok($$ select public.block_member_messages(pg_temp.person('caio')) $$, 'ligado: bloqueia');
select ok(pg_temp.stored() > 0, 'ligado: grava');
select is((select count(*)::int from public.messages), 1, 'ligado: a mensagem está lá');

select * from finish();
rollback;
