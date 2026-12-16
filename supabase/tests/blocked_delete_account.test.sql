-- Bloqueado que exclui a conta (#703, decisão da #130, opção A; ADR 0008 §1): `delete_own_account(hmac)` tira o HMAC
-- do e-mail da lista de autorizados só se a conta está bloqueada, na mesma transação da exclusão. Se a pessoa volta com
-- o mesmo e-mail, cai na espera, e nada dela fica guardado. A exclusão de conta não bloqueada não mexe na lista.
-- Pessoas fictícias, só dentro desta transação.
begin;
create extension if not exists pgtap with schema extensions;

select plan(20);

create function pg_temp.h(p_tag text) returns text language sql as $$
  select encode(sha256(convert_to(p_tag, 'UTF8')), 'hex')
$$;
-- JWT de uma sessão criada há `p_age` segundos (como em delete_own_account.test.sql).
create function pg_temp.login(p_id uuid, p_age integer default 30) returns void
language plpgsql security definer as $$
declare
  sid uuid := gen_random_uuid();
begin
  insert into auth.sessions (id, user_id, created_at)
  select sid, p_id, now() - make_interval(secs => p_age) where exists (select 1 from auth.users where id = p_id);
  perform set_config('request.jwt.claims', jsonb_build_object('sub', p_id, 'role', 'authenticated', 'session_id', sid)::text, true);
end;
$$;

create temp table people (name text primary key, id uuid not null unique);
insert into people values
  ('blk',   '00000000-0000-0000-0000-000000070301'),  -- bloqueada; o e-mail está na lista
  ('blk2',  '00000000-0000-0000-0000-000000070302'),  -- bloqueada; o login dela é antigo (a exclusão falha)
  ('ok',    '00000000-0000-0000-0000-000000070303'),  -- ativa; o e-mail está na lista
  ('back',  '00000000-0000-0000-0000-000000070304'),  -- a conta nova de blk, com o mesmo e-mail
  ('backp', '00000000-0000-0000-0000-000000070305');  -- a conta nova de blk, já com o perfil pendente
insert into auth.users (id) select id from people;
create function pg_temp.person(p_name text) returns uuid language sql stable as $$ select id from people where name = p_name $$;
grant select on people to authenticated;

insert into public.profiles (id, display_name_enc, municipality_code, consent_version)
select id, 'v1.AAAAAAAAAAAAAAAA.BBBBBBBBBBBBBBBBBBBBBB', 3550308, 'v1' from people where name in ('blk', 'blk2', 'ok', 'backp');
update public.profiles set access_status = 'active', status = 'active' where id = pg_temp.person('ok');
update public.profiles set access_status = 'blocked' where id in (pg_temp.person('blk'), pg_temp.person('blk2'));
insert into public.access_allowlist (email_hmac, source) values
  (pg_temp.h('blk@exemplo.org'), 'academy'),
  (pg_temp.h('blk2@exemplo.org'), 'academy'),
  (pg_temp.h('ok@exemplo.org'), 'academy');

-- ---------------------------------------------------------------------------------------
-- Privilégios
-- ---------------------------------------------------------------------------------------
select ok(not has_function_privilege('anon', 'public.delete_own_account(text)', 'execute'), 'anônimo NÃO executa');
select ok(has_function_privilege('authenticated', 'public.delete_own_account(text)', 'execute'), 'logado executa (só a própria conta)');
select ok(not has_table_privilege('authenticated', 'public.access_allowlist', 'delete'), 'ninguém apaga da lista pela API');

set local role authenticated;

-- ---------------------------------------------------------------------------------------
-- Exclusão de conta NÃO bloqueada: a lista fica como está
-- ---------------------------------------------------------------------------------------
select pg_temp.login(pg_temp.person('ok'));
select lives_ok($$ select public.delete_own_account(pg_temp.h('ok@exemplo.org')) $$, 'a pessoa ativa exclui a conta');
reset role;
select is((select count(*)::int from auth.users where id = pg_temp.person('ok')), 0, 'a conta ativa foi apagada');
select is((select count(*)::int from public.access_allowlist where email_hmac = pg_temp.h('ok@exemplo.org')), 1,
  'e o e-mail dela continua na lista: quem sai por vontade própria e volta continua autorizado');

-- ---------------------------------------------------------------------------------------
-- Login antigo: a exclusão falha e a retirada volta junto
-- ---------------------------------------------------------------------------------------
set local role authenticated;
select pg_temp.login(pg_temp.person('blk2'), 3600);
select throws_ok($$ select public.delete_own_account(pg_temp.h('blk2@exemplo.org')) $$, 'PT401', null,
  'bloqueada com login antigo: a exclusão pede login recente');
reset role;
select is((select count(*)::int from public.access_allowlist where email_hmac = pg_temp.h('blk2@exemplo.org')), 1,
  'e o e-mail continua na lista (tudo ou nada)');
select is((select access_status from public.profiles where id = pg_temp.person('blk2')), 'blocked', 'e a conta segue bloqueada');

-- ---------------------------------------------------------------------------------------
-- Bloqueada exclui a conta: sai da lista, sem guardar nada
-- ---------------------------------------------------------------------------------------
set local role authenticated;
select pg_temp.login(pg_temp.person('blk'));
select lives_ok($$ select public.delete_own_account(pg_temp.h('blk@exemplo.org')) $$, 'a pessoa bloqueada exclui a conta');
reset role;
select is((select count(*)::int from auth.users where id = pg_temp.person('blk')), 0, 'a conta bloqueada foi apagada');
select is((select count(*)::int from public.access_allowlist where email_hmac = pg_temp.h('blk@exemplo.org')), 0,
  'o e-mail dela saiu da lista de autorizados');
select is((select count(*)::int from public.access_allowlist where email_hmac = pg_temp.h('blk2@exemplo.org')), 1,
  'só o e-mail dela: o de outra pessoa bloqueada continua');
select is((select count(*)::int from public.profiles where id = pg_temp.person('blk')), 0, 'nenhuma marca de bloqueio fica (o perfil sai)');
select is((select count(*)::int from public.access_waitlist_hmac where profile_id = pg_temp.person('blk')), 0, 'nenhum HMAC dela fica na espera');
select is((select count(*)::int from public.audit_log where event = 'account_deleted' and actor_id = pg_temp.person('blk')), 1,
  'a exclusão fica no audit_log, sem dado pessoal (como em #18)');

-- ---------------------------------------------------------------------------------------
-- Volta com o mesmo e-mail: cai na espera
-- ---------------------------------------------------------------------------------------
set local role authenticated;
select pg_temp.login(pg_temp.person('back'));
select is(public.resolve_access(pg_temp.h('blk@exemplo.org')), null,
  'conta nova sem perfil, com o e-mail de quem saiu bloqueada: não ganha acesso (segue para o cadastro e a espera)');
select pg_temp.login(pg_temp.person('backp'));
select is(public.resolve_access(pg_temp.h('blk@exemplo.org')), 'waitlisted', 'com o perfil pendente: cai na espera');
reset role;
select is((select count(*)::int from public.profiles where id = pg_temp.person('back')), 0, 'a conta sem perfil não ganhou perfil liberado');

-- A exclusão sem HMAC (o caminho do #18) continua existindo.
select ok(has_function_privilege('authenticated', 'public.delete_own_account()', 'execute'), 'a exclusão sem HMAC continua existindo');

select * from finish();
rollback;
