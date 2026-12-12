-- Bloqueio silencioso (ADR 0023, critérios 1 a 3, 5 e 6): para quem foi bloqueado, tudo o que ele vê é igual com e
-- sem o bloqueio, e igual com "bloquear" e com "bloquear e denunciar". Como no #641: o mesmo cenário, para a mesma
-- pessoa, desfeito entre uma rodada e outra, e as fotos comparadas inteiras. Pessoas fictícias, só nesta transação.
begin;
create extension if not exists pgtap with schema extensions;
-- A trava do banco (mensagens_desligadas.test.sql) é ligada só nesta transação.
create or replace function app.messages_enabled() returns boolean language sql stable set search_path = '' as 'select true';

select plan(17);

truncate public.units cascade;
insert into public.units (type_id, slug, name, path) select id, 'br', 'br', 'br' from public.unit_types where key = 'national';

create temp table people (name text primary key, id uuid not null unique);
insert into people values
  ('ana', '00000000-0000-0000-0000-000000023101'),   -- manda e é bloqueada
  ('bia', '00000000-0000-0000-0000-000000023102'),   -- bloqueia
  ('nova', '00000000-0000-0000-0000-000000023103'),  -- bloqueia sem nunca ter conversado
  ('boss', '00000000-0000-0000-0000-000000023104'),  -- tech_admin e coordenação nacional, também bloqueada
  ('cris', '00000000-0000-0000-0000-000000023105');
grant select on people to authenticated;
insert into auth.users (id, email) select id, name || '0231@exemplo.org' from people;
insert into public.profiles (id, display_name_enc, municipality_code, consent_version)
select id, 'v1.AAAAAAAAAAAAAAAA.' || rpad(name, 22, 'x'), 3550308, 'v1' from people;
update public.profiles set access_status = 'active', status = 'active';
insert into public.consent_acceptances (user_id, version) select id, app.current_consent_version() from people;
insert into public.house_members (profile_id, house_key, join_method, joined_at, accepted_at)
select id, 'atenas', 'self', now() - interval '8 days', now() - interval '8 days' from people;
insert into public.role_assignments (profile_id, role, unit_id)
select p.id, r.role, u.id from people as p cross join (values ('tech_admin'), ('manager')) as r (role), public.units as u
where p.name = 'boss' and u.parent_id is null;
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
  select ('00000000-0000-4000-8000-0000231' || lpad(n::text, 5, '0'))::uuid $$;
create function pg_temp.send(p_from text, p_to text, n integer) returns void language plpgsql as $$
begin
  perform pg_temp.act_as(p_from);
  perform public.send_message(pg_temp.person(p_to), pg_temp.msg(n), pg_temp.body('m' || n));
  perform set_config('role', 'postgres', true);
end $$;
create function pg_temp.try(p_sql text) returns text language plpgsql as $$
declare detail text;
begin
  execute p_sql;
  return 'ok';
exception when others then
  get stacked diagnostics detail = pg_exception_detail;
  return sqlstate || ' ' || sqlerrm || ' ' || coalesce(detail, '');
end $$;

-- Antes de tudo: ana e bia já conversaram (ana também recebeu dela); boss conversou com ana e escreveu para bia.
select pg_temp.send('ana', 'bia', 1);
select pg_temp.send('bia', 'ana', 2);
select pg_temp.send('ana', 'boss', 3);
select pg_temp.send('boss', 'ana', 4);
select pg_temp.send('boss', 'bia', 5);
update public.messages set read_at = now();

-- Tudo o que `p_who` consegue ver. Os ids de conversa são sorteados e ficam fora da foto.
create function pg_temp.queue() returns jsonb language plpgsql as $$
begin
  return (select coalesce(jsonb_agg(to_jsonb(q) - 'id'), '[]'::jsonb) from public.problem_report_queue() as q);
exception when insufficient_privilege then
  return to_jsonb('sem permissão'::text);
end $$;
create function pg_temp.view_of(p_who text) returns jsonb language plpgsql as $$
declare
  result jsonb;
  issued bigint := extract(epoch from now())::bigint;
  signature text := encode(extensions.hmac('message_recipients|' || pg_temp.person(p_who) || '|' || issued, repeat('k', 40), 'sha256'), 'hex');
begin
  perform pg_temp.act_as(p_who);
  result := jsonb_build_object(
    'conversations', (select jsonb_agg(jsonb_build_object('started_by', c.started_by, 'created_at', c.created_at)
      order by c.started_by, c.created_at) from public.conversations as c),
    'participants', (select jsonb_agg(to_jsonb(p) - 'conversation_id' order by p.peer_id) from public.conversation_participants as p),
    'messages', (select jsonb_agg(to_jsonb(m) - 'conversation_id' order by m.id) from public.messages as m where m.id is not null),
    'hidden', (select jsonb_agg(to_jsonb(h) order by h.message_id) from public.message_hidden as h),
    'blocks', (select jsonb_agg(to_jsonb(b)) from public.message_blocks as b),
    'inbox', (select jsonb_agg(to_jsonb(i) - 'conversation_id' order by i.peer_id) from public.inbox() as i),
    'unread', public.unread_messages(),
    'search', (select jsonb_agg(r ->> 0 order by r ->> 0) from jsonb_array_elements(public.message_recipients(issued, signature)) as r),
    'export', public.export_own_data(),
    'queue', pg_temp.queue(),
    'queue_count', (select count(*) from public.problem_reports),
    'review', (select jsonb_agg(to_jsonb(r)) from public.message_reports_to_review() as r),
    'audit', (select jsonb_agg(a.event order by a.event) from public.audit_log as a where a.event <> 'data_exported'));
  perform set_config('role', 'postgres', true);
  return result;
end $$;

-- O cenário: `p_blocker` não faz nada, bloqueia ou bloqueia e denuncia; `p_blocked` manda mais duas mensagens, apaga
-- uma e bate no limite. Tudo é desfeito e só a foto e as respostas voltam.
create function pg_temp.scenario(p_mode text, p_blocker text, p_blocked text) returns jsonb language plpgsql as $$
declare
  result jsonb;
  responses text[] := '{}';
begin
  begin
    if p_mode <> 'sem' then
      perform pg_temp.act_as(p_blocker);
      perform public.block_member_messages(pg_temp.person(p_blocked));
      if p_mode = 'bloquear e denunciar' then
        perform public.report_conversation(
          (select conversation_id from public.conversation_participants where peer_id = pg_temp.person(p_blocked)), 'harassment');
      end if;
      perform set_config('role', 'postgres', true);
    end if;
    perform pg_temp.act_as(p_blocked);
    for n in 50..51 loop
      responses := responses || pg_temp.try(format('select public.send_message(%L, %L, %L)',
        pg_temp.person(p_blocker), pg_temp.msg(n), pg_temp.body('m' || n)));
    end loop;
    responses := responses || pg_temp.try(format('select public.delete_message_for_both(%L)', pg_temp.msg(50)));
    perform set_config('role', 'postgres', true);
    -- O limite por hora responde igual: completa até 60 e tenta a 61ª.
    insert into public.messages (id, conversation_id, sender_id, body_enc, created_at)
    select pg_temp.msg(100 + g), m.conversation_id, m.sender_id, pg_temp.body('lim'), now() - interval '30 minutes'
    from public.messages as m, generate_series(1, 56) as g where m.id = pg_temp.msg(51);
    perform pg_temp.act_as(p_blocked);
    responses := responses || pg_temp.try(format('select public.send_message(%L, gen_random_uuid(), %L)',
      pg_temp.person(p_blocker), pg_temp.body('z')));
    perform set_config('role', 'postgres', true);
    result := jsonb_build_object('view', pg_temp.view_of(p_blocked), 'responses', to_jsonb(responses));
    raise exception using errcode = 'P0001', message = 'desfaz';
  exception when sqlstate 'P0001' then
    if sqlerrm <> 'desfaz' then raise; end if;
  end;
  perform set_config('role', 'postgres', true);
  return result;
end $$;

select matches(pg_temp.scenario('sem', 'bia', 'ana') -> 'responses' ->> 3, '^54000', 'o cenário chega ao limite');
select is(pg_temp.scenario('bloquear', 'bia', 'ana'), pg_temp.scenario('sem', 'bia', 'ana'),
  'conversa que já existe: quem foi bloqueado vê exatamente o mesmo');
select is(pg_temp.scenario('bloquear', 'nova', 'ana'), pg_temp.scenario('sem', 'nova', 'ana'),
  'conversa nova: idem, inclusive a busca e os limites');
select is(pg_temp.scenario('bloquear e denunciar', 'bia', 'ana'), pg_temp.scenario('bloquear', 'bia', 'ana'),
  '"bloquear e denunciar" tem o mesmo efeito visível do bloqueio simples');
select is(pg_temp.scenario('bloquear e denunciar', 'bia', 'ana'), pg_temp.scenario('sem', 'bia', 'ana'),
  'e o mesmo de não haver bloqueio');
select is(pg_temp.scenario('bloquear e denunciar', 'bia', 'boss'), pg_temp.scenario('bloquear', 'bia', 'boss'),
  'denunciado tech_admin e coordenação nacional: nada na fila, na lista, na auditoria nem na exportação');

-- O lado de quem bloqueou.
select pg_temp.act_as('bia');
select public.block_member_messages(pg_temp.person('ana'));
select public.block_member_messages(pg_temp.person('ana'));
select is((select count(*)::int from public.message_blocks where blocked_id = pg_temp.person('ana')), 1, 'bloquear de novo não duplica');
reset role;
update public.conversation_participants set last_message_at = now() - interval '1 day'
  where profile_id = pg_temp.person('bia') and peer_id = pg_temp.person('ana');
select pg_temp.send('ana', 'bia', 60);
select pg_temp.act_as('nova');
select public.block_member_messages(pg_temp.person('cris'));
reset role;
select pg_temp.send('cris', 'nova', 62);
select is((select last_message_at from public.conversation_participants where profile_id = pg_temp.person('bia') and peer_id = pg_temp.person('ana')),
  now() - interval '1 day', 'a mensagem escondida não mexe na caixa de quem bloqueou');
select is((select count(*)::int from public.conversation_participants where profile_id = pg_temp.person('nova') and peer_id = pg_temp.person('cris')), 0,
  'nem cria a linha quando a conversa é nova');
select pg_temp.act_as('bia');
select is((select count(*)::int from public.messages where id = pg_temp.msg(60)), 0, 'quem bloqueou não vê');
select is(public.unread_messages(), 0, 'nem conta');
select public.mark_conversation_read((select conversation_id from public.conversation_participants where peer_id = pg_temp.person('ana')), now() + interval '1 day');
reset role;
select is((select read_at from public.messages where id = pg_temp.msg(60)), null, 'abrir a conversa não marca a escondida como lida');
select pg_temp.act_as('bia');
select throws_ok(format($$ select public.send_message(%L, gen_random_uuid(), %L) $$, pg_temp.person('ana'), pg_temp.body('b')),
  'PT409', 'unblock_first', 'quem bloqueou desbloqueia antes de escrever');
reset role;

-- "Os dois apagaram" não conta a escondida por bloqueio: quem assedia não apaga a própria prova.
select pg_temp.act_as('ana');
select public.delete_message_for_me(pg_temp.msg(60));
reset role;
select app.purge_expired_messages();
select isnt((select body_enc from public.messages where id = pg_temp.msg(60)), null, 'o texto continua no banco');

select pg_temp.act_as('bia');
select public.unblock_member_messages(pg_temp.person('ana'));
select is((select count(*)::int from public.messages where id = pg_temp.msg(60)), 0, 'o desbloqueio não traz o que foi escondido');
reset role;
select pg_temp.send('ana', 'bia', 63);
select pg_temp.act_as('bia');
select is((select count(*)::int from public.messages where id = pg_temp.msg(63)), 1, 'depois do desbloqueio volta a chegar');
select is(public.unread_messages(), 1, 'e conta');

select * from finish();
rollback;
