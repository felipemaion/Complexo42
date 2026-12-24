-- Termo de consentimento v2 (config/consent.ts, docs/TERMO_CONSENTIMENTO.md): entram a série e a trilha da casa (#605, #762,
-- ADR 0029) e quem vê habilidades e portfólio (#305). O texto mora na config; aqui, só a versão que o banco aceita.
-- Todos aceitam de novo: até lá, quem só aceitou a v1 não conta como membro ativo.
-- Para desfazer: recriar com 'v1' e voltar o texto; os aceites da v2 ficam guardados.
create or replace function app.current_consent_version()
returns text
language sql
immutable
set search_path = ''
as $$ select 'v2'::text $$;
