-- Arrumação de índices e políticas achada na auditoria #411 (#419). Nada disso é gargalo hoje; tudo cresce com o uso.
-- O pgTAP `index_policy_guards` impede que volte: chave estrangeira sem índice e função de quem lê chamada por linha.

-- Chaves estrangeiras sem índice que comece pela coluna: apagar a linha referenciada (um perfil, uma versão de termo)
-- varria a tabela inteira. A `granted_by` também aparece no OR da política de `role_assignments`.
create index role_assignments_granted_by_idx on public.role_assignments (granted_by);
create index role_assignments_revoked_by_idx on public.role_assignments (revoked_by);
create index unit_members_ended_by_idx on public.unit_members (ended_by);
create index questionnaire_consents_term_version_idx on public.questionnaire_consents (term_version);
create index house_members_consent_version_idx on public.house_members (consent_version);
create index team_missions_created_by_idx on public.team_missions (created_by);
-- Estas tinham só índice PARCIAL (do vínculo aberto, da concessão viva...), que não serve à checagem da chave
-- estrangeira: ela olha a tabela inteira. (O parcial `where coluna is not null` serve, porque a checagem não procura
-- nulos: por isso `role_assignments.house_key` não ganha outro.)
create index unit_members_profile_id_fk_idx on public.unit_members (profile_id);
create index unit_members_unit_id_fk_idx on public.unit_members (unit_id);
create index role_assignments_profile_id_fk_idx on public.role_assignments (profile_id);
create index house_members_house_key_fk_idx on public.house_members (house_key);
create index questionnaire_data_grants_grantee_id_fk_idx on public.questionnaire_data_grants (grantee_id);

-- Funções sem argumento (só dependem de quem lê) chamadas soltas nas políticas: o Postgres as avaliava por linha. Em
-- `(select ...)` viram initPlan, uma vez por consulta. As expressões são as de antes, só com a chamada embrulhada.
alter policy districts_select on public.districts
  using ((select app.can_read_municipalities()));
alter policy municipalities_select on public.municipalities
  using ((select app.can_read_municipalities()));
alter policy houses_select on public.houses
  using ((select app.is_onboarding_member()));
alter policy house_transfer_window_select on public.house_transfer_window
  using ((select app.is_onboarding_member()));
alter policy house_members_select on public.house_members
  using (
    (profile_id = (select auth.uid()) and (select app.is_onboarding_member()))
    or (accepted_at is not null and app.can_manage_house_member(profile_id, house_key))
  );
alter policy questionnaire_data_grants_select on public.questionnaire_data_grants
  using ((select app.is_active_member()) and (grantee_id = (select auth.uid()) or (select app.manages_root())));
alter policy role_assignments_select on public.role_assignments
  using (
    (select app.is_active_member())
    and (profile_id = (select auth.uid()) or granted_by = (select auth.uid()) or app.can_manage_unit(unit_id))
  );
alter policy skill_suggestions_select on public.skill_suggestions
  using ((select app.is_active_member()) and (profile_id = (select auth.uid()) or (select app.manages_root())));
alter policy skills_select on public.skills
  using ((select app.is_active_member()));
alter policy unit_types_select on public.unit_types
  using ((select app.is_active_member()));
