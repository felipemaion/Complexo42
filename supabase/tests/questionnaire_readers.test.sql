-- Quem toca o resultado do questionário no banco (ADR 0014, "Limites"; issue #395). Listas FECHADAS: função, política ou visão
-- nova que mencione `questionnaire_results`, `scores_enc` ou `answers_enc` falha aqui até ser acrescentada de propósito. Antes de
-- acrescentar, confira que o uso cabe nos "Limites": o resultado não entra em avaliação, acesso, equipe, bloqueio nem ranking.
begin;
create extension if not exists pgtap with schema extensions;

select plan(3);

select bag_eq(
  $$select n.nspname || '.' || p.proname
    from pg_proc p join pg_namespace n on n.oid = p.pronamespace
    where n.nspname not in ('pg_catalog', 'information_schema')
      and coalesce(pg_get_function_sqlbody(p.oid), p.prosrc) ~* 'questionnaire_results|scores_enc|answers_enc'$$,
  array[
    'app.close_open_analysis',
    'app.purge_expired_analysis',
    'app.tg_house_members_close_analysis',
    'app.tg_questionnaire_results_answers',
    'public.coordination_other_house_results',
    'public.export_own_data',
    'public.house_member_scores_enc',
    'public.member_totems',
    'public.own_questionnaire_answers_enc',
    'public.record_questionnaire_result',
    'public.record_totem_pending',
    'public.request_house_analysis',
    'public.resolve_house_analysis'
  ],
  'só as funções da lista tocam o resultado, as notas ou as respostas'
);

select bag_eq(
  $$select schemaname || '.' || tablename || '.' || policyname
    from pg_policies
    where tablename in ('questionnaire_results', 'house_analysis_requests')
       or concat_ws(' ', qual, with_check) ~* 'questionnaire_results|scores_enc|answers_enc'$$,
  array[
    'public.house_analysis_requests.house_analysis_requests_select',
    'public.questionnaire_results.questionnaire_results_select'
  ],
  'só as políticas da lista alcançam o resultado e os pedidos de análise'
);

select is_empty(
  $$select schemaname || '.' || viewname from pg_views
    where schemaname not in ('pg_catalog', 'information_schema')
      and definition ~* 'questionnaire_results|scores_enc|answers_enc'
    union all
    select schemaname || '.' || matviewname from pg_matviews
    where definition ~* 'questionnaire_results|scores_enc|answers_enc'$$,
  'nenhuma visão expõe o resultado'
);

select * from finish();
rollback;
