-- As auxiliares internas do pedido de contato (#534, schema app) não são chamáveis pela API: elas leem os pedidos,
-- encerram pedidos e auditam, e só as funções públicas (`request_contact`, `decide_contact_request`,
-- `revoke_contact_request`, `contact_request_state`) e as regras de leitura as usam. Para anon, a asserção geral do
-- coverage_internals_revoked.test.sql (pela pg_proc) já cobre; este teste trava authenticated.
begin;
create extension if not exists pgtap with schema extensions;

create temp table internals (sig text primary key);
insert into internals values
  ('app.in_open_team(uuid, uuid)'),
  ('app.contact_request_window()'),
  ('app.contact_request_kinds(uuid, uuid)'),
  ('app.close_contact_requests(uuid, uuid, text)'),
  ('app.tg_contact_requests_on_leave()'),
  ('app.tg_contact_requests_on_archive()');

select plan(3);

select is(
  array(select sig from internals where to_regprocedure(sig) is null order by sig),
  '{}'::text[],
  'todas as funções da lista existem (assinatura mudou: atualize a lista e o revoke)');
select is(
  array(select sig from internals
        where to_regprocedure(sig) is not null and has_function_privilege('authenticated', to_regprocedure(sig), 'execute')
        order by sig),
  '{}'::text[],
  'authenticated não executa nenhuma auxiliar interna do pedido de contato');
select is(
  array(select sig from internals
        where to_regprocedure(sig) is not null and has_function_privilege('anon', to_regprocedure(sig), 'execute')
        order by sig),
  '{}'::text[],
  'anon não executa nenhuma auxiliar interna do pedido de contato');

select * from finish();
rollback;
