-- Linha de base de desempenho do banco (#411), COM RLS: cada consulta roda como `authenticated`, com o
-- `request.jwt.claims` de uma pessoa do volume, em quatro papéis (membro sem papel, gestora estadual de `br.sp`, gestora
-- regional de `br.sp.abc` e gestora nacional `br`). O EXPLAIN como `postgres` ignora o RLS e dá um plano otimista e falso; aqui não.
-- FORA do CI e só no banco LOCAL: precisa do volume do `npm run db:seed-volume` (50 mil ou 500 mil) e roda numa
-- transação que NO FIM DESFAZ TUDO (rollback). Os contadores (pg_stat_*) entram como diferença entre o começo e o fim.
--
--   psql "postgresql://postgres:postgres@127.0.0.1:54322/postgres" -f scripts/perf-baseline.sql
--   psql ... -v planos=1 -f scripts/perf-baseline.sql    # também imprime os planos, inclusive os de dentro das funções
--   psql ... -v rodadas=7 -f scripts/perf-baseline.sql   # rodadas por medição (padrão 5; vale a mediana)
-- Recusa banco sem o volume e banco com conta que não seja fictícia (a mesma regra do seed), como a demo.
-- `rodadas` vai de 1 a 28: a busca por habilidade tem limite de 60 por hora por pessoa, e cada papel faz
-- 2 × (rodadas + 1) buscas, mais 2 com `planos=1`; acima disso a medição vira "erro: limite de buscas por hora".
--
-- Saída: (1) tabela consulta × papel com a mediana e o pior tempo de execução, as linhas devolvidas e as tabelas lidas
-- inteiras (Seq Scan); (2) com `planos=1`, os planos como gestora estadual de `br.sp` (auto_explain, com BUFFERS); (3) as
-- consultas mais caras no pg_stat_statements; (4) seq scans por tabela, chaves estrangeiras sem índice e índices não
-- usados. Copie a tabela para docs/TESTES.md §5.
-- A coluna seq_scans só enxerga o plano de fora: nas RPCs, as varreduras de dentro das funções não aparecem (coluna
-- vazia não quer dizer "sem Seq Scan"); para vê-las, use `planos=1`.
-- O `set local role` não aplica o `statement_timeout` do papel `authenticated`, que só vale no login (PostgREST).
-- No staging nenhum papel tem limite (03/12), então os tempos daqui são também os do app; com um limite (o Supabase
-- hospedado põe 8 s no `authenticated`), o que passar dele vira erro 57014 no app.
\set ON_ERROR_STOP on
\pset pager off
\if :{?planos}
\else
\set planos 0
\endif
\if :{?rodadas}
\else
\set rodadas 5
\endif
select :rodadas::integer between 1 and 28 as rodadas_ok \gset
\if :rodadas_ok
\else
\echo 'perf-baseline: rodadas vai de 1 a 28 (limite de 60 buscas por habilidade por hora).'
\quit
\endif
\if :{?banco_de_teste}
\else
\set banco_de_teste 0
\endif

-- O banco precisa estar com o volume carregado e só com contas fictícias (a mesma trava do seed).
select count(*) >= 1000 as tem_volume from auth.users where email like 'vol-%@exemplo.invalid' \gset
\if :tem_volume
\else
\echo 'perf-baseline: carregue o volume antes (npm run db:seed-volume -- --count 50000 --sim-local).'
\quit
\endif
-- `-v banco_de_teste=1` só no banco descartável do CI, onde os outros testes criam contas de teste.
select :banco_de_teste::boolean or count(*) = 0 as so_ficticio from auth.users
where email is null or (email !~ '^[a-z0-9-]+@exemplo\.invalid$' and email !~ '^perfil-ficticio-[0-9]+@example\.com$') \gset
\if :so_ficticio
\else
\echo 'perf-baseline: recusado, o banco tem conta que não é fictícia (demo ou dado de verdade).'
\quit
\endif

create extension if not exists pg_stat_statements with schema extensions;
-- Sem superusuário no Supabase (não há pg_stat_reset): guarda os contadores agora e mostra a diferença no fim.
create temp table perf_tab0 as select relid, seq_scan, seq_tup_read, coalesce(idx_scan, 0) as idx_scan from pg_stat_user_tables;
create temp table perf_idx0 as select indexrelid, idx_scan from pg_stat_user_indexes;
select extensions.pg_stat_statements_reset();
set pg_stat_statements.track = 'all';

begin;

-- Pessoas do próprio volume (já liberadas, com termo, perfil completo e casa aceita): uma sem papel, uma gestora estadual
-- (`br.sp`), uma regional (`br.sp.abc`) e uma nacional (raiz `br`); e mais uma, só como alvo de "ver o perfil de outra pessoa".
select (select id from auth.users where email = 'vol-1@exemplo.invalid') as membro,
       (select id from auth.users where email = 'vol-2@exemplo.invalid') as estadual,
       (select id from auth.users where email = 'vol-5@exemplo.invalid') as regional,
       (select id from auth.users where email = 'vol-3@exemplo.invalid') as nacional,
       (select id from auth.users where email = 'vol-4@exemplo.invalid') as alvo \gset
insert into public.role_assignments (profile_id, role, unit_id) values
  (:'estadual', 'manager', (select id from public.units where path = 'br.sp'::extensions.ltree)),
  (:'regional', 'manager', (select id from public.units where path = 'br.sp.abc'::extensions.ltree)),
  (:'nacional', 'manager', (select id from public.units where path = 'br'::extensions.ltree));

-- O volume (#74) ainda não tem fila de espera, resultados do questionário nem casos de casa: cria uma fração deles,
-- fictícia, só nesta transação. 5% na fila de espera, 30% com resultado do questionário, 1% com caso aberto.
create temp table perf_vol on commit drop as
select u.id, substring(u.email from 'vol-([0-9]+)@')::integer as n
from auth.users as u where u.email like 'vol-%@exemplo.invalid';

update public.profiles as p set access_status = 'waitlisted'
from perf_vol as v where v.id = p.id and v.n % 20 = 0;

insert into public.questionnaire_results (profile_id, term_version, house_key, source, totem_state, created_at)
select v.id, (select min(version) from app.questionnaire_term_versions), h.house_key, 'questionnaire', 'undecided',
       now() - make_interval(mins => v.n)
from perf_vol as v
join public.house_members as h on h.profile_id = v.id and h.left_at is null and h.accepted_at is not null
where v.n % 10 in (1, 4, 7)
on conflict do nothing;

insert into public.house_analysis_requests (profile_id, term_version, tied_axes, answers_enc)
select v.id, (select min(version) from app.questionnaire_term_versions), array['house1', 'house2'],
       'v1.AAAAAAAAAAAAAAAA.BBBBBBBBBBBBBBBBBBBBBB'
from perf_vol as v
where v.n % 100 = 7
on conflict do nothing;

analyze public.profiles, public.questionnaire_results, public.house_analysis_requests, public.role_assignments;

-- Parâmetros das consultas: as duas habilidades mais comuns, a maior equipe e 20 pessoas (a página da tela de pessoas).
select (select skill_id from public.profile_skills group by skill_id order by count(*) desc limit 1) as hab1,
       (select skill_id from public.profile_skills group by skill_id order by count(*) desc offset 1 limit 1) as hab2,
       (select m.unit_id from public.unit_members as m join public.units as u on u.id = m.unit_id join public.unit_types as t on t.id = u.type_id
         where t.is_team and m.left_at is null group by m.unit_id order by count(*) desc limit 1) as equipe,
       (select array_agg(id)::text from (select id from public.profiles order by id limit 20) as s) as pagina \gset

-- As consultas, na forma em que o app as faz (PostgREST ou RPC). `$EU` vira o id de quem chama.
create temp table perf_query (ordem integer, consulta text, sql text);
insert into perf_query values
  (1, 'pessoas: listagem por escopo (50 mais recentes)',
      'select id, display_name_enc, municipality_code from public.profiles order by created_at desc, id limit 50'),
  (2, 'pessoas: contagem no escopo',
      'select count(*) from public.profiles'),
  (3, 'pessoas: busca 1 habilidade (OU)',
      format('select * from public.search_people_by_skills(array[%L]::uuid[], ''any'')', :'hab1')),
  (4, 'pessoas: busca 2 habilidades (E) em SP',
      format('select * from public.search_people_by_skills(array[%L, %L]::uuid[], ''all'', ''SP'')', :'hab1', :'hab2')),
  (5, 'pessoas: casas da página (20)',
      format('select * from public.member_houses(%L::uuid[])', :'pagina')),
  (6, 'pessoas: totens da página (20)',
      format('select * from public.member_totems(%L::uuid[])', :'pagina')),
  (7, 'pessoas: ver o perfil de outra pessoa',
      format('select * from public.public_profile(%L)', :'alvo')),
  (8, 'perfil próprio: perfil',
      'select * from public.profiles where id = $EU'),
  (9, 'perfil próprio: habilidades',
      'select ps.skill_id, s.name, s.category from public.profile_skills as ps join public.skills as s on s.id = ps.skill_id where ps.profile_id = $EU'),
  (10, 'perfil próprio: contato',
      'select c.* from public.profile_contacts as c where c.profile_id = $EU'),
  (11, 'portão: casa aceita (toda página)',
      'select house_key from public.house_members where profile_id = $EU and left_at is null and accepted_at is not null'),
  (12, 'equipes: membros de uma equipe',
      format('select m.profile_id from public.unit_members as m where m.unit_id = %L and m.left_at is null limit 51', :'equipe')),
  (13, 'equipes: as minhas',
      'select u.name from public.unit_members as m join public.units as u on u.id = m.unit_id where m.profile_id = $EU and m.left_at is null'),
  (14, 'casas: resultados recentes (51)',
      'select profile_id, house_key, created_at from public.questionnaire_results order by created_at desc limit 51'),
  (15, 'casas: resultados de outra casa (RPC)',
      'select * from public.coordination_other_house_results(null, 51)'),
  (16, 'casas: casos abertos (51)',
      'select id, profile_id, kind, tied_axes, created_at from public.house_analysis_requests where status = ''open'' order by created_at desc limit 51'),
  (17, 'coordenação: fila de espera (50)',
      'select * from public.list_waitlist(50)'),
  (18, 'coordenação: papéis dados',
      'select id, profile_id, role, granted_by, granted_at, unit_id from public.role_assignments where revoked_at is null and house_key is null order by granted_at desc'),
  (19, 'atividades: as minhas (RPC)', 'select * from public.my_activities()'),
  (20, 'atividades: as que cuido ou aprovo (RPC)', 'select * from public.managed_activities()'),
  (21, 'atividades: fila de uma da Nacional (RPC)',
      format('select * from public.activity_queue(%L)', (select id from public.activities where house_key is null and status = 'open' and id::text like '5eed0003-%' order by id limit 1))),
  (22, 'atividades: listagem pela política (50)', 'select id, title, due_on from public.activities order by due_on limit 50'),
  (23, 'atividades: contagem pela política (can_see_activity)', 'select count(*) from public.activities');

create temp table perf_result (
  ordem serial, consulta text, papel text, mediana_ms numeric, pior_ms numeric, linhas bigint, seq_scans text
);
grant select on perf_query to authenticated;
grant all on perf_result to authenticated;
grant all on sequence perf_result_ordem_seq to authenticated;

-- Mede uma consulta como quem está na sessão: aquece uma vez, roda `p_rodadas` vezes o EXPLAIN (ANALYZE, FORMAT JSON)
-- e guarda a mediana, o pior tempo, as linhas e as tabelas lidas inteiras. Um erro vira linha na tabela, não para tudo.
create function pg_temp.medir(p_consulta text, p_papel text, p_sql text, p_rodadas integer)
returns void language plpgsql as $$
declare
  stmt text := replace(p_sql, '$EU', quote_literal((select auth.uid())::text) || '::uuid');
  plano jsonb;
  tempos numeric[] := '{}';
  rodadas integer := p_rodadas;
begin
  -- A primeira rodada aquece o cache e fica de fora; a consulta lenta (mais de 2 s nela) mede uma vez só, com ela.
  execute 'explain (analyze, buffers, format json) ' || stmt into plano;
  if (plano -> 0 ->> 'Execution Time')::numeric > 2000 then
    tempos := array[(plano -> 0 ->> 'Execution Time')::numeric];
    rodadas := 0;
  end if;
  for i in 1 .. rodadas loop
    execute 'explain (analyze, buffers, format json) ' || stmt into plano;
    tempos := tempos || (plano -> 0 ->> 'Execution Time')::numeric;
  end loop;
  insert into perf_result (consulta, papel, mediana_ms, pior_ms, linhas, seq_scans)
  values (
    p_consulta, p_papel,
    round((select percentile_cont(0.5) within group (order by t) from unnest(tempos) as t)::numeric, 2),
    round((select max(t) from unnest(tempos) as t), 2),
    (plano -> 0 -> 'Plan' ->> 'Actual Rows')::bigint,
    (select string_agg(distinct r #>> '{}', ', ')
       from jsonb_path_query(plano, 'strict $.** ? (@."Node Type" == "Seq Scan")."Relation Name"') as r)
  );
exception when others then
  insert into perf_result (consulta, papel, seq_scans) values (p_consulta, p_papel, 'erro: ' || sqlerrm);
end;
$$;

-- Roda tudo num papel: troca para `authenticated` com o JWT da pessoa (o mesmo que o PostgREST faz) e mede.
create function pg_temp.rodar(p_papel text, p_pessoa uuid, p_rodadas integer)
returns void language plpgsql as $$
declare
  q record;
begin
  perform set_config('request.jwt.claims', json_build_object('sub', p_pessoa, 'role', 'authenticated')::text, true);
  execute 'set local role authenticated';
  for q in select * from perf_query order by ordem loop
    perform pg_temp.medir(q.consulta, p_papel, q.sql, p_rodadas);
  end loop;
  execute 'reset role';
end;
$$;

\echo '--- medindo (como authenticated, com RLS) ---'
select pg_temp.rodar('membro', :'membro', :rodadas);
select pg_temp.rodar('gestor estadual br.sp', :'estadual', :rodadas);
select pg_temp.rodar('gestor regional br.sp.abc', :'regional', :rodadas);
select pg_temp.rodar('gestor nacional', :'nacional', :rodadas);

\echo ''
\echo '=== consulta × papel (ms de execução: mediana e pior de' :rodadas 'rodadas) ==='
select (select count(*) from public.profiles) as perfis, pg_size_pretty(pg_database_size(current_database())) as banco;
select r.consulta, r.papel, r.mediana_ms, r.pior_ms, r.linhas, coalesce(r.seq_scans, '') as seq_scans
from perf_result as r
order by (select min(q.ordem) from perf_query as q where q.consulta = r.consulta), r.ordem;

\if :planos
\echo ''
\echo '=== planos como gestora estadual de br.sp, com os de dentro das funções (auto_explain, ANALYZE e BUFFERS) ==='
set auto_explain.log_min_duration = 0;
set auto_explain.log_analyze = on;
set auto_explain.log_buffers = on;
set auto_explain.log_nested_statements = on;
set client_min_messages = log;
select set_config('request.jwt.claims', json_build_object('sub', :'estadual', 'role', 'authenticated')::text, true);
set local role authenticated;
select pg_temp.medir(consulta, 'planos', sql, 1) from perf_query order by ordem;
reset role;
set client_min_messages = notice;
\endif

-- Desfaz tudo o que a medição criou. Os contadores de estatística ficam (são gravados mesmo no rollback).
rollback;
select pg_stat_force_next_flush();
-- O rollback desfaz o pg_statistic, mas não o reltuples/relpages que o ANALYZE grava no pg_class: refaz com os dados reais.
analyze public.profiles, public.questionnaire_results, public.house_analysis_requests, public.role_assignments;

\echo ''
\echo '=== pg_stat_statements: as 15 mais caras na medição (inclui as de dentro das funções) ==='
select round(total_exec_time::numeric, 1) as total_ms, calls, round(mean_exec_time::numeric, 3) as media_ms,
       left(regexp_replace(query, '\s+', ' ', 'g'), 150) as consulta
from extensions.pg_stat_statements
where dbid = (select oid from pg_database where datname = current_database())
  and query not ilike '%pg_stat%' and query not ilike 'explain%' and query not ilike '%perf_%'
  and query not ilike '%pg_temp.%'
order by total_exec_time desc
limit 15;

\echo ''
\echo '=== tabelas com mais de mil linhas lidas inteiras (seq scan) ==='
select t.relname as tabela, t.n_live_tup as linhas, t.seq_scan - b.seq_scan as seq_scan,
       t.seq_tup_read - b.seq_tup_read as linhas_lidas_em_seq, coalesce(t.idx_scan, 0) - b.idx_scan as idx_scan
from pg_stat_user_tables as t join perf_tab0 as b using (relid)
where t.schemaname = 'public' and t.n_live_tup > 1000 and t.seq_scan > b.seq_scan
order by 4 desc;

\echo ''
\echo '=== chaves estrangeiras sem índice que comece pela coluna ==='
select c.conrelid::regclass as tabela, a.attname as coluna, c.confrelid::regclass as referencia
from pg_constraint as c
join pg_attribute as a on a.attrelid = c.conrelid and a.attnum = c.conkey[1]
where c.contype = 'f' and c.connamespace = 'public'::regnamespace
  and not exists (select 1 from pg_index as i where i.indrelid = c.conrelid and i.indkey[0] = c.conkey[1])
order by 1, 2;

\echo ''
\echo '=== índices não usados na medição (idx_scan = 0) em tabelas com mais de mil linhas ==='
select s.relname as tabela, s.indexrelname as indice, pg_size_pretty(pg_relation_size(s.indexrelid)) as tamanho
from pg_stat_user_indexes as s
join perf_idx0 as b using (indexrelid)
join pg_stat_user_tables as t on t.relid = s.relid
where s.schemaname = 'public' and s.idx_scan = b.idx_scan and t.n_live_tup > 1000
order by pg_relation_size(s.indexrelid) desc;
