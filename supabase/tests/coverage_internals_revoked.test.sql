-- As funções internas de cobertura e realocação (schema app) não são chamáveis por quem está logado nem por anônimo:
-- elas gravam áreas, movem pessoas e equipes ou montam o resumo, e só as funções públicas (`set_region_coverage`,
-- `set_state_coverage`), que conferem quem chama, podem usá-las. O teste trava os revokes: uma migration que recriar
-- uma delas (drop/create) sem o revoke cai aqui. Revisão do #578.
-- Ficam de fora, concedidas a `authenticated` de propósito: `app.can_set_coverage` e `app.covering_unit` (a RLS e a
-- tela as usam). Por garantia geral, nenhuma função do schema app é executável por anon (pela pg_proc, sem lista),
-- exceto `app.is_encrypted_value`: só confere o formato do valor cifrado (regex, imutável, não lê tabela nem decifra).
begin;
create extension if not exists pgtap with schema extensions;

create temp table internals (sig text primary key);
insert into internals values
  ('app.apply_region_coverage(uuid, integer[], integer[], jsonb, boolean)'),
  ('app.write_region_coverage(uuid, integer[], integer[], boolean)'),
  ('app.reallocate_state(uuid, uuid[], jsonb, boolean)'),
  ('app.move_team(uuid, uuid, uuid, uuid)'),
  ('app.check_team_decisions(jsonb)'),
  ('app.area_of_team_members()'),
  ('app.state_member_moves(uuid)'),
  ('app.mixed_team_ids(uuid)'),
  ('app.regional_team_targets(uuid)'),
  ('app.region_is_drawn(uuid)'),
  ('app.check_coverage_areas(character, integer[], integer[])'),
  ('app.coverage_region_of(uuid)'),
  ('app.coverage_state_of(uuid)'),
  ('app.state_coverage_version_of(character)'),
  ('app.coverage_max_areas()'),
  ('app.mark_coverage_first_set()'),
  ('app.tg_unit_coverage_check()'),
  ('app.tg_units_archive_with_coverage()');

select plan(4);

select is(
  array(select sig from internals where to_regprocedure(sig) is null order by sig),
  '{}'::text[],
  'todas as funções da lista existem (assinatura mudou: atualize a lista e o revoke)');
select is(
  array(select sig from internals
        where to_regprocedure(sig) is not null and has_function_privilege('authenticated', to_regprocedure(sig), 'execute')
        order by sig),
  '{}'::text[],
  'authenticated não executa nenhuma função interna de cobertura');
select is(
  array(select sig from internals
        where to_regprocedure(sig) is not null and has_function_privilege('anon', to_regprocedure(sig), 'execute')
        order by sig),
  '{}'::text[],
  'anon não executa nenhuma função interna de cobertura');

select is(
  array(select p.oid::regprocedure::text from pg_proc as p join pg_namespace as n on n.oid = p.pronamespace
        where n.nspname = 'app' and has_function_privilege('anon', p.oid, 'execute')
          and p.oid <> 'app.is_encrypted_value(text, integer)'::regprocedure
        order by 1),
  '{}'::text[],
  'nenhuma função do schema app é executável por anon (inclusive as que ainda não estão na lista)');

select * from finish();
rollback;
