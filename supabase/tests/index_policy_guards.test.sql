-- Guardas de índice e de política (#419), para toda migration futura, como as de privilégio:
--   1. toda chave estrangeira em `public`/`app` tem um índice que começa pela coluna dela, completo ou só `where coluna is not null` (sem ele, apagar a linha
--      referenciada, um perfil ou uma versão de termo, varre a tabela inteira);
--   2. nenhuma política chama solta uma função de quem lê (`app.*()` sem argumento e não imutável, ou `auth.uid()`): ela não depende da linha, então
--      vai embrulhada em `(select app.f())`, que o Postgres avalia uma vez por consulta (initPlan) em vez de uma por linha.
-- Falhou? A mensagem lista os culpados: crie o índice ou embrulhe a chamada na migration.
begin;
create extension if not exists pgtap with schema extensions;

select plan(2);

-- O texto das políticas (pg_get_expr) depende do search_path: com `app` ou `auth` no caminho, os nomes saem sem schema
-- e a guarda não os veria. Calcula com o caminho vazio (nomes sempre qualificados) e devolve o caminho ao pgTAP depois.
create temp table guard_saved_path as select current_setting('search_path') as path;
set local search_path = '';

create temp table guard_fk_sem_indice as
select coalesce(string_agg(c.conrelid::regclass || '.' || a.attname, ', ' order by 1), '') as culpados
from pg_catalog.pg_constraint as c
join pg_catalog.pg_class as t on t.oid = c.conrelid
join pg_catalog.pg_attribute as a on a.attrelid = c.conrelid and a.attnum = c.conkey[1]
where c.contype = 'f'
  and t.relnamespace in ('public'::regnamespace, 'app'::regnamespace)
  -- Índice parcial não serve: a checagem da chave estrangeira olha a tabela inteira, não só as linhas do predicado. A
  -- exceção é o predicado ser só `(coluna IS NOT NULL)`: a checagem não procura nulos, então ele cobre tudo o que ela lê.
  and not exists (
    select 1 from pg_catalog.pg_index as i
    where i.indrelid = c.conrelid and i.indkey[0] = c.conkey[1]
      and (i.indpred is null
           or pg_catalog.pg_get_expr(i.indpred, i.indrelid) = '(' || pg_catalog.quote_ident(a.attname) || ' IS NOT NULL)'));

create temp table guard_chamada_solta as
select coalesce(string_agg(distinct x.culpado, ', '), '') as culpados
from (
  -- Funções app.*() sem argumento e não imutáveis, fora de `(select ...)`.
  select c.relname || '.' || p.polname || ' -> app.' || m[1] || '()' as culpado
  from pg_catalog.pg_policy as p
  join pg_catalog.pg_class as c on c.oid = p.polrelid
  cross join lateral pg_catalog.regexp_matches(
    pg_catalog.regexp_replace(coalesce(pg_catalog.pg_get_expr(p.polqual, p.polrelid), '') || ' ' || coalesce(pg_catalog.pg_get_expr(p.polwithcheck, p.polrelid), ''),
                              'SELECT app\.[a-z_]+\(\)', '', 'gi'),
    'app\.([a-z_]+)\(\)', 'g') as m
  join pg_catalog.pg_proc as f on f.proname = m[1] and f.pronamespace = 'app'::regnamespace and f.pronargs = 0
  where c.relnamespace = 'public'::regnamespace and f.provolatile <> 'i'
  union all
  -- `auth.uid()` fora de `(select ...)`: também é de quem lê, uma vez por consulta.
  select c.relname || '.' || p.polname || ' -> auth.uid()'
  from pg_catalog.pg_policy as p
  join pg_catalog.pg_class as c on c.oid = p.polrelid
  where c.relnamespace = 'public'::regnamespace
    and pg_catalog.regexp_replace(coalesce(pg_catalog.pg_get_expr(p.polqual, p.polrelid), '') || ' ' || coalesce(pg_catalog.pg_get_expr(p.polwithcheck, p.polrelid), ''),
                                  'SELECT auth\.uid\(\)', '', 'gi') ~ 'auth\.uid\(\)'
) as x;

select pg_catalog.set_config('search_path', (select path from guard_saved_path), true);

select is((select culpados from guard_fk_sem_indice), '', 'toda chave estrangeira tem índice que começa pela coluna dela (completo, ou parcial só em coluna is not null)');
select is((select culpados from guard_chamada_solta), '',
  'nenhuma política chama solta uma função de quem lê (app.*() sem argumento, auth.uid()): vai em (select ...), uma vez por consulta');

select * from finish();
rollback;
