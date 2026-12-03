-- Limite de tempo por consulta do app (#426). Pelo PostgREST, cada requisição roda como `authenticated` (com login) ou
-- `anon` (visitante) e herda o `statement_timeout` do papel. Sem limite, uma consulta lenta (a auditoria #411 mediu
-- de 20 a 300 s) prende uma conexão e um núcleo até o fim, e poucas ao mesmo tempo travam o banco para todos; com
-- limite, ela é cancelada com o erro 57014, e a tela mostra um aviso.
-- Os valores são os padrões do Supabase (a imagem local já os traz; o staging auto-hospedado, não). Os papéis de
-- manutenção (`postgres`, `supabase_admin`) e o `service_role` ficam sem limite próprio, para não cortar migration,
-- tarefas do servidor nem o pg_dump do backup.
alter role authenticated set statement_timeout = '8s';
alter role anon set statement_timeout = '3s';

-- O PostgREST guarda as configurações dos papéis em cache: recarrega para valer já na próxima requisição.
notify pgrst, 'reload config';
