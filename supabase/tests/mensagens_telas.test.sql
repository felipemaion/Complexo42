-- Mensagens diretas (ADR 0023): o que as telas leem sobre a outra pessoa (cabeçalho e "Pessoas bloqueadas"). Só nome e
-- casa, e nada que diga quem bloqueou quem chama. Pessoas fictícias, só nesta transação.
begin;
create extension if not exists pgtap with schema extensions;
-- A trava do banco (mensagens_desligadas.test.sql) é ligada só nesta transação.
create or replace function app.messages_enabled() returns boolean language sql stable set search_path = '' as 'select true';

select plan(12);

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

select pg_temp.send('ana', 'bia', 1);
create temp table ids as select id from public.conversations;
grant select on ids to authenticated;

select pg_temp.act_as('ana');
select results_eq($$ select conversation_id, peer_id, house_key, i_blocked, received from public.message_peer(pg_temp.person('bia')) $$,
  $$ values ((select id from ids), pg_temp.person('bia'), 'atenas'::text, false, false) $$, 'quem enviou: a conversa, sem ter recebido');
select pg_temp.act_as('bia');
select is((select received from public.message_peer(pg_temp.person('ana'))), true, 'quem recebeu pode denunciar a conversa');
select public.block_member_messages(pg_temp.person('ana'));
select is((select i_blocked from public.message_peer(pg_temp.person('ana'))), true, 'quem bloqueou vê que bloqueou');
select results_eq($$ select id from public.blocked_members() $$, $$ values (pg_temp.person('ana')) $$, 'e a lista de bloqueadas');
select pg_temp.act_as('ana');
select is((select i_blocked from public.message_peer(pg_temp.person('bia'))), false, 'quem foi bloqueado não descobre');
select is((select count(*)::int from public.blocked_members()), 0, 'nem pela lista');
select is((select conversation_id from public.message_peer(pg_temp.person('caio'))), null, 'sem conversa, só o nome e a casa de quem é membro ativo');
select is((select count(*)::int from public.message_peer(pg_temp.person('caio'))), 1, 'uma linha');
select is((select count(*)::int from public.message_peer(pg_temp.person('wait'))), 0, 'quem não é membro ativo e não tem conversa não aparece');
select is((select count(*)::int from public.message_peer(pg_temp.person('ana'))), 0, 'nem a própria pessoa');
select pg_temp.act_as('wait');
select is((select count(*)::int from public.message_peer(pg_temp.person('ana'))), 0, 'quem não é membro ativo não lê ninguém');
select is((select count(*)::int from public.blocked_members()), 0, 'nem a lista');

select * from finish();
rollback;
