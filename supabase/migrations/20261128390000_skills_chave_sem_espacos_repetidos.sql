-- Espaços repetidos não distinguem habilidades (#412): app.norm_text também tira os das pontas e junta os do meio,
-- como normalizeSkillText na tela. Quem usa a função em índice é reindexado aqui: se já houver dois nomes que só
-- diferem em espaços, o reindex recusa a migration inteira (mesclar ou renomear antes).
create or replace function app.norm_text(t text)
returns text
language sql
immutable
strict
set search_path = ''
as $$ select btrim(regexp_replace(lower(extensions.unaccent('extensions.unaccent'::regdictionary, t)), ' {2,}', ' ', 'g')) $$;

reindex index public.skills_name_norm_key;
reindex index public.skill_suggestions_open_name_idx;

-- Sinônimos já gravados passam de novo pelo gatilho que os normaliza.
update public.skills set aliases = aliases;
