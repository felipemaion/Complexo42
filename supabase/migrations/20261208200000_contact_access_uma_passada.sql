-- `contact_access` numa passada só (#514). Antes: três chamadas a `app.can_view_contact` (WhatsApp, redes, e-mail), cada
-- uma refazendo as mesmas checagens. Com 500 mil perfis era 12,7 ms dos ~17 ms do dia a dia de um membro (#43). Agora o
-- que é comum aos três tipos roda uma vez, a visibilidade dos três vem numa consulta, e equipe e casa só são avaliadas
-- quando alguma escolha precisa delas.
--
-- A REGRA NÃO MUDA: é a mesma de `app.can_view_contact` (ADR 0010), passo a passo, com as mesmas funções:
--   1. sem sessão ou sem alvo: nada;
--   2. a própria pessoa: tudo;
--   3. quem chama e o alvo precisam estar ativos (`is_active_member`, `is_active_profile`);
--   4. coordenação do escopo (monitor ou gestor sobre a unidade aberta do alvo) ou coordenador da casa do alvo no
--      território: tudo;
--   5. senão, por tipo, o que a pessoa autorizou: `team` (mesma equipe aberta), `team_house` (equipe ou casa, com a
--      carência), `none` (nada).
-- `app.can_view_contact` fica como está: o `view_contact` usa a regra por tipo, e o pgTAP
-- (contact_access_equivalence.test.sql) compara as duas em toda a matriz de papéis.

create or replace function public.contact_access(p_target uuid)
returns table (whatsapp_ok boolean, social_ok boolean, login_ok boolean)
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  me uuid := (select auth.uid());
  v_whatsapp text;
  v_social text;
  v_email text;
  team boolean := false;
  house boolean := false;
begin
  if me is null or p_target is null then
    return query select false, false, false;
    return;
  end if;
  if p_target = me then
    return query select true, true, true;
    return;
  end if;
  if not (app.is_active_member() and app.is_active_profile(p_target)) then
    return query select false, false, false;
    return;
  end if;
  if exists (
       select 1
       from public.unit_members as m
       join public.units as u on u.id = m.unit_id
       where m.profile_id = p_target
         and m.left_at is null
         and app.has_scope_over(u.path, array['monitor', 'manager'])
     )
     or app.is_house_coordinator_of(me, p_target) then
    return query select true, true, true;
    return;
  end if;

  select coalesce(max(v.scope) filter (where v.kind = 'whatsapp'), 'none'),
         coalesce(max(v.scope) filter (where v.kind = 'social'), 'none'),
         coalesce(max(v.scope) filter (where v.kind = 'email'), 'none')
    into v_whatsapp, v_social, v_email
  from public.contact_visibility as v
  where v.profile_id = p_target;

  if 'team' in (v_whatsapp, v_social, v_email) or 'team_house' in (v_whatsapp, v_social, v_email) then
    team := app.shares_open_team(me, p_target);
  end if;
  if 'team_house' in (v_whatsapp, v_social, v_email) and not team then
    house := app.shares_open_house(me, p_target);
  end if;

  return query select
    (v_whatsapp = 'team' and team) or (v_whatsapp = 'team_house' and (team or house)),
    (v_social = 'team' and team) or (v_social = 'team_house' and (team or house)),
    (v_email = 'team' and team) or (v_email = 'team_house' and (team or house));
end;
$$;

comment on function public.contact_access(uuid) is
  'Quem chama pode ver cada contato do alvo? Só booleanos, sem ler o valor e sem auditar (#48); numa passada só (#514), com a mesma regra de app.can_view_contact. A leitura é view_contact.';

revoke execute on function public.contact_access(uuid) from public, anon;
grant execute on function public.contact_access(uuid) to authenticated;
