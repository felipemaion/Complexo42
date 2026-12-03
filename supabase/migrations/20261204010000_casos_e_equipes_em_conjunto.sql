-- Casos de casa e vínculos de unidade sem função de quem lê avaliada linha a linha (#418). As políticas chamavam, por
-- linha, `can_read_questionnaire_data(profile_id)` (casos abertos) e `can_manage_unit(unit_id)` (vínculos): SQL
-- `security definer`, não embutidas, que refaziam as buscas de quem lê a cada linha. Com 500 mil perfis, os casos abertos
-- levavam até 4,7 s e os membros de uma equipe, para quem não a gere, 48 s (#411).
--
-- A regra NÃO muda; o que só depende de quem lê é avaliado uma vez (initPlan) ou vira um conjunto montado uma vez.

-- Casos de casa: `can_read_questionnaire_data(alvo)` decomposta como na #416 (próprio em entrada, nacional com alvo
-- ativo, delegação em conjunto), mais a janela de validade que a política já tinha.
alter policy house_analysis_requests_select on public.house_analysis_requests
  using (
    (
      (profile_id = (select auth.uid()) and (select app.is_onboarding_member()))
      or ((select app.manages_root()) and app.is_active_profile(profile_id))
      or profile_id in (select app.questionnaire_delegated_ids())
    )
    and (status = 'resolved' or opened_at > now() - app.analysis_max_age())
  );

-- A fila de casos abertos, da mais nova para a mais antiga.
create index house_analysis_requests_open_created_idx on public.house_analysis_requests (created_at desc) where status = 'open';

-- Unidades que a pessoa logada gere (monitor ou gestor), com as de baixo: `can_manage_unit` em conjunto.
-- `rows 100`: o planejador monta a tabela de hash uma vez.
create function app.managed_unit_ids()
returns setof uuid
language sql
stable
security definer
set search_path = ''
rows 100
as $$
  select distinct u.id
  from app.my_scopes() as s
  join public.units as u on u.path operator(extensions.<@) s.unit_path
  where s.role in ('monitor', 'manager')
$$;

comment on function app.managed_unit_ids() is
  'Unidades que a pessoa logada gere (monitor ou gestor), com as de baixo: can_manage_unit em conjunto (#418).';

revoke execute on function app.managed_unit_ids() from public, anon;
grant execute on function app.managed_unit_ids() to authenticated;

alter policy unit_members_select on public.unit_members
  using (
    (profile_id = (select auth.uid()) and (select app.is_active_member()))
    or (unit_id in (select app.managed_unit_ids()) and app.is_active_profile(profile_id))
  );
