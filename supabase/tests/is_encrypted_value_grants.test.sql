-- app.is_encrypted_value: anon não executa; authenticated e service_role executam, porque a função roda nos CHECK das
-- colunas *_enc com o privilégio de quem grava. O cadastro (insert) e a edição (update) do perfil pela API continuam
-- passando. Pessoa fictícia, só dentro desta transação.
begin;
create extension if not exists pgtap with schema extensions;

select plan(7);

select ok(not has_function_privilege('anon', 'app.is_encrypted_value(text, integer)', 'execute'),
  'anon não executa app.is_encrypted_value');
select ok(has_function_privilege('authenticated', 'app.is_encrypted_value(text, integer)', 'execute'),
  'authenticated executa app.is_encrypted_value (CHECK das colunas cifradas)');
select ok(has_function_privilege('service_role', 'app.is_encrypted_value(text, integer)', 'execute'),
  'service_role executa app.is_encrypted_value');

create function pg_temp.enc(p_tag text) returns text language sql as $$
  select 'v1.AAAAAAAAAAAAAAAA.' || rpad(p_tag, 22, 'x')
$$;

insert into auth.users (id) values ('00000000-0000-0000-0000-0000000000e1');
insert into public.consent_acceptances (user_id, version) values ('00000000-0000-0000-0000-0000000000e1', 'v1');

set local role authenticated;
select set_config('request.jwt.claims',
  json_build_object('sub', '00000000-0000-0000-0000-0000000000e1', 'role', 'authenticated')::text, true);

select is(public.save_own_profile(pg_temp.enc('e1'), 3550308, null, pg_temp.enc('wa'), repeat('e', 64), null, null),
  'saved', 'authenticated cadastra o próprio perfil (insert com os CHECK cifrados)');
select is(public.save_own_profile(pg_temp.enc('e1b'), 3550308, null, pg_temp.enc('wb'), repeat('f', 64), null, null),
  'saved', 'authenticated edita o próprio perfil (update com os CHECK cifrados)');
select ok(app.is_encrypted_value(pg_temp.enc('x'), 512), 'authenticated chama a função direto');

reset role;
set local role anon;
select throws_ok($$ select app.is_encrypted_value('v1.AAAAAAAAAAAAAAAA.xxxxxxxxxxxxxxxxxxxxxx', 512) $$, '42501', null,
  'anon recebe permissão negada');

select * from finish();
rollback;
