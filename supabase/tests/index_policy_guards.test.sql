-- Guardas de índice e de política (#419), para toda migration futura, como as de privilégio:
--   1. toda chave estrangeira em `public`/`app` tem um índice que começa pela coluna dela (sem ele, apagar a linha
--      referenciada, um perfil ou uma versão de termo, varre a tabela inteira);
--   2. nenhuma política chama solta uma função `app.*()` sem argumento e não imutável: ela não depende da linha, então
--      vai embrulhada em `(select app.f())`, que o Postgres avalia uma vez por consulta (initPlan) em vez de uma por linha.
-- Falhou? A mensagem lista os culpados: crie o índice ou embrulhe a chamada na migration.
begin;
create extension if not exists pgtap with schema extensions;

select plan(2);

select is(
  (select coalesce(string_agg(c.conrelid::regclass || '.' || a.attname, ', ' order by 1), '')
   from pg_constraint as c
   join pg_class as t on t.oid = c.conrelid
   join pg_attribute as a on a.attrelid = c.conrelid and a.attnum = c.conkey[1]
   where c.contype = 'f'
     and t.relnamespace in ('public'::regnamespace, 'app'::regnamespace)
     and not exists (select 1 from pg_index as i where i.indrelid = c.conrelid and i.indkey[0] = c.conkey[1])),
  '',
  'toda chave estrangeira tem índice que começa pela coluna dela');

select is(
  (select coalesce(string_agg(distinct c.relname || '.' || p.polname || ' -> ' || m[1], ', '), '')
   from pg_policy as p
   join pg_class as c on c.oid = p.polrelid
   cross join lateral regexp_matches(
     regexp_replace(coalesce(pg_get_expr(p.polqual, p.polrelid), '') || ' ' || coalesce(pg_get_expr(p.polwithcheck, p.polrelid), ''),
                    'SELECT app\.[a-z_]+\(\)', '', 'gi'),
     'app\.([a-z_]+)\(\)', 'g') as m
   join pg_proc as f on f.proname = m[1] and f.pronamespace = 'app'::regnamespace and f.pronargs = 0
   where c.relnamespace = 'public'::regnamespace
     and f.provolatile <> 'i'),
  '',
  'nenhuma política chama solta uma função app.*() sem argumento (vai em (select ...), uma vez por consulta)');

select * from finish();
rollback;
