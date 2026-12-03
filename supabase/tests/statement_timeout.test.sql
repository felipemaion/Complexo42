-- Limite de tempo por consulta do app (#426). Pelo PostgREST, cada requisição roda como `authenticated` (ou `anon`) e
-- herda o `statement_timeout` do papel: uma consulta lenta vira o erro 57014 em vez de prender uma conexão e um núcleo
-- até o fim. Os papéis de manutenção ficam sem limite, para não cortar migration nem o pg_dump do backup.
-- O `set local role` daqui não aplica as configurações do papel (só o login e o PostgREST aplicam); por isso o 57014 é
-- forçado com um limite curto, e o caminho inteiro pelo PostgREST fica no E2E (statement-timeout-live).
begin;
create extension if not exists pgtap with schema extensions;

select plan(5);

create function pg_temp.role_timeout(p_role text) returns text
language sql stable as $$
  select split_part(setting, '=', 2)
  from pg_db_role_setting as s
  join pg_roles as r on r.oid = s.setrole and s.setdatabase = 0
  cross join unnest(s.setconfig) as setting
  where r.rolname = p_role and setting like 'statement_timeout=%'
$$;

select is(pg_temp.role_timeout('authenticated'), '8s', 'authenticated tem limite de 8 s por consulta');
select is(pg_temp.role_timeout('anon'), '3s', 'anon (visitante) tem limite de 3 s por consulta');
select is(pg_temp.role_timeout('postgres'), null, 'postgres (migration, backup) não tem limite');
select is(pg_temp.role_timeout('service_role'), null, 'service_role (tarefas do servidor) não tem limite');

-- Com um limite valendo, a consulta lenta é cancelada com 57014. Aqui o limite é de 100 ms, para o teste não esperar
-- 8 s; o caminho de verdade, com o limite do papel, está no E2E. O `throws_ok` não serve: o `when others` do PL/pgSQL
-- não pega o cancelamento (query_canceled), só o handler que o nomeia.
create function pg_temp.sqlstate_of_slow_query() returns text
language plpgsql as $$
begin
  perform pg_sleep(1);
  return 'terminou';
exception when query_canceled then
  return sqlstate;
end;
$$;
grant execute on function pg_temp.sqlstate_of_slow_query() to authenticated;
set local role authenticated;
select set_config('statement_timeout', '100ms', true);
select is(pg_temp.sqlstate_of_slow_query(), '57014', 'como authenticated, a consulta acima do limite é cancelada com 57014');
select set_config('statement_timeout', '0', true);
reset role;

select * from finish();
rollback;
