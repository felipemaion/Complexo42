-- Resultados do questionário sem `can_read_questionnaire_data` linha a linha (#416). A política e a RPC
-- `coordination_other_house_results` chamavam a função para cada resultado: SQL `security definer`, não embutida, que
-- refazia as buscas de quem lê (`is_active_member`, `manages_root`, delegação) a cada linha, e a tabela não tinha índice
-- para o `order by created_at desc`. A tela de casas levava de 8 a 14 s com 50 mil (#411), para qualquer papel.
--
-- A regra NÃO muda; ela é decomposta. `can_read_questionnaire_data(alvo)` é:
--   (alvo = eu e sou membro em entrada)  OU  (gestão nacional e alvo ativo)  OU  (alvo no escopo da minha delegação)
-- O que só depende de quem lê (`is_onboarding_member`, `manages_root`) vira initPlan, avaliado uma vez; a delegação vira
-- um conjunto montado uma vez (`app.questionnaire_delegated_ids`). Por linha sobram a comparação com quem lê e, no ramo
-- da gestão nacional, `is_active_profile(profile_id)`, que continua por linha (uma busca pela chave primária de
-- `profiles`, barata; com o índice em `created_at`, a tela para nas primeiras 51). O fim do
-- `questionnaire_results.test.sql` confere, por papel e nos estados de fim, que dá o mesmo que a função.

-- Pessoas cujo resultado a pessoa logada lê por DELEGAÇÃO: o mesmo de `has_questionnaire_delegation_over`, em conjunto.
-- `rows 100`: a estimativa baixa faz o planejador montar a tabela de hash uma vez (a delegação é de uma incubadora).
create function app.questionnaire_delegated_ids()
returns setof uuid
language sql
stable
security definer
set search_path = ''
rows 100
as $$
  select distinct m.profile_id
  from public.questionnaire_data_grants as g
  join public.units as gu on gu.id = g.unit_id
  join public.role_assignments as r
    on r.id = g.role_assignment_id and r.profile_id = g.grantee_id and r.unit_id = g.unit_id
       and r.role = 'manager' and r.revoked_at is null
  join public.units as mu on mu.path operator(extensions.<@) gu.path
  join public.unit_members as m on m.unit_id = mu.id and m.left_at is null
  join public.profiles as p on p.id = m.profile_id and p.access_status = 'active' and p.status = 'active'
  where g.grantee_id = (select auth.uid())
    and g.revoked_at is null
    and gu.parent_id is not null
    and m.profile_id <> (select auth.uid())
    and app.is_active_member()
$$;

comment on function app.questionnaire_delegated_ids() is
  'Pessoas cujo resultado do questionário a pessoa logada lê por delegação: has_questionnaire_delegation_over em conjunto (#416).';

revoke execute on function app.questionnaire_delegated_ids() from public, anon;
grant execute on function app.questionnaire_delegated_ids() to authenticated;

-- Serve o `order by created_at desc` da tela e da RPC (com o desempate por pessoa da RPC).
create index questionnaire_results_created_at_idx on public.questionnaire_results (created_at desc, profile_id);

alter policy questionnaire_results_select on public.questionnaire_results
  using (
    (profile_id = (select auth.uid()) and (select app.is_onboarding_member()))
    or ((select app.manages_root()) and app.is_active_profile(profile_id))
    or profile_id in (select app.questionnaire_delegated_ids())
  );

create or replace function public.coordination_other_house_results(p_house text, p_limit integer)
returns table (profile_id uuid, house_key text, created_at timestamptz)
language plpgsql
stable
security definer
set search_path = ''
as $$
#variable_conflict use_column
declare
  caller uuid := (select auth.uid());
  is_root boolean;
  is_self_reader boolean;
  sees_own boolean;
begin
  if caller is null then
    raise exception 'sessão obrigatória' using errcode = 'insufficient_privilege';
  end if;
  -- O que só depende de quem chama, uma vez (antes, a cada linha). A regra é a de `can_read_questionnaire_data`.
  is_root := app.manages_root();
  is_self_reader := app.is_onboarding_member();
  sees_own := is_root or app.holds_questionnaire_grant();
  return query
    select r.profile_id, r.house_key, r.created_at
    from public.questionnaire_results as r
    join public.house_members as h
      on h.profile_id = r.profile_id and h.left_at is null and h.accepted_at is not null
    where h.house_key <> r.house_key
      and (p_house is null or r.house_key = p_house)
      and (r.profile_id <> caller or sees_own)
      and (
        (r.profile_id = caller and is_self_reader)
        or (is_root and exists (
              select 1 from public.profiles as p
              where p.id = r.profile_id and p.access_status = 'active' and p.status = 'active'))
        or r.profile_id in (select app.questionnaire_delegated_ids())
      )
    order by r.created_at desc, r.profile_id
    limit least(greatest(coalesce(p_limit, 201), 1), 201);
end;
$$;
