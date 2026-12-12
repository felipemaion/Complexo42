-- Mensagens diretas (ADR 0023): o expurgo não leva junto a prova nem a denúncia. Pessoas fictícias, só nesta
-- transação.
begin;
create extension if not exists pgtap with schema extensions;
-- A trava do banco (mensagens_desligadas.test.sql) é ligada só nesta transação.
create or replace function app.messages_enabled() returns boolean language sql stable set search_path = '' as 'select true';

select plan(13);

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

-- dani é a coordenação nacional.
insert into public.role_assignments (profile_id, role, unit_id) select pg_temp.person('dani'), 'manager', id from public.units where slug = 'br';

-- ana assedia bia; bia denuncia; ana apaga para os dois dentro dos 15 minutos e exclui a conta.
select pg_temp.send('ana', 'bia', 1);
select pg_temp.act_as('bia');
select public.report_message(pg_temp.msg(1), 'harassment');
select pg_temp.act_as('ana');
select public.delete_message_for_both(pg_temp.msg(1));
reset role;
delete from auth.users where id = pg_temp.person('ana');
create temp table report as select id, conversation_id from public.message_reports;
grant select on report to authenticated;

select app.purge_expired_messages();
select is((select status from public.message_reports), 'open', 'o expurgo não leva a denúncia aberta');
select is((select body_enc from public.message_retained), pg_temp.body('m1'), 'nem o texto guardado');
select pg_temp.act_as('dani');
select is((select public.open_reported_conversation((select id from report), 'harassment') -> 'messages' -> 0 ->> 2), pg_temp.body('m1'),
  'a coordenação nacional ainda abre com o texto');
select public.resolve_message_report((select id from report), 'action_taken');
reset role;

-- Fechada, a denúncia vive os 180 dias dela, mesmo sem mais nada na conversa.
update public.message_retained set retained_at = now() - interval '8 days';
select app.purge_expired_messages();
select is((select count(*)::int from public.message_retained), 0, 'fechada a denúncia, o guardado vence em 7 dias');
select is((select count(*)::int from public.message_reports), 1, 'a denúncia fechada não sai em cascata antes dos 180 dias');
update public.message_reports set resolved_at = now() - interval '181 days';
select app.purge_expired_messages();
select is((select count(*)::int from public.message_reports), 0, 'aos 180 dias ela sai');
select is((select count(*)::int from public.conversations where id = (select conversation_id from report)), 0,
  'e a conversa vazia vai na mesma passada');

-- Sem denúncia: o guardado ainda nos 7 dias segura a conversa.
select pg_temp.send('caio', 'bia', 2);
select pg_temp.act_as('caio');
select public.delete_message_for_both(pg_temp.msg(2));
reset role;
delete from auth.users where id = pg_temp.person('caio');
select app.purge_expired_messages();
select is((select count(*)::int from public.message_retained), 1, 'sem autor, o guardado fica os 7 dias');
select is((select count(*)::int from public.conversations), 1, 'e a conversa com ele');
update public.message_retained set retained_at = now() - interval '8 days';
select app.purge_expired_messages();
select is((select count(*)::int from public.conversations), 0, 'depois a conversa some');

-- O relato na fila não diz contra quem é: a coluna não é legível pela API, nem para quem lê a fila.
select is(has_column_privilege('authenticated', 'public.problem_reports', 'about_id', 'select'), false, 'about_id sem leitura');
select is(has_column_privilege('authenticated', 'public.problem_reports', 'message', 'select'), true, 'o resto do relato continua legível');
select is(has_function_privilege('authenticated', 'app.message_report_about_caller(uuid)', 'execute'), false,
  'a consulta de "é sobre mim" não é chamável pela API');

select * from finish();
rollback;
