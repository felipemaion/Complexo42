-- A nomeação do líder de casa diz se valeu e, se não valeu, o motivo (refs #526, #540).
--
-- Antes, `grant_house_leader_by_email` não devolvia nada, e a tela respondia "Pedido concluído" mesmo sem nomear. Agora
-- devolve um código:
--   named              nomeou;
--   already            já era líder dessa casa ali; nada muda;
--   outside_territory  a pessoa não está no território;
--   other_house        a pessoa está no território, mas não é dessa casa;
--   not_confirmed      qualquer outro caso.
-- `already`, `outside_territory` e `other_house` só saem para quem já gere a pessoa (`app.manages_member`), que já lê o
-- vínculo e a casa dela. E-mail sem conta, conta inativa e pessoa fora do alcance dão todos `not_confirmed`: a função
-- continua sem servir para descobrir quem tem conta. O limite de 30 tentativas por hora continua.
--
-- Cópia de 20261212120000_lideres_de_casa_territorio.sql; quem pode nomear, e quem pode ser nomeado, não muda. O tipo de
-- retorno mudou, por isso o `drop`. O app anterior ignora o retorno e continua funcionando.
drop function public.grant_house_leader_by_email(text, uuid, text);

create function public.grant_house_leader_by_email(p_email text, p_unit uuid, p_house text)
returns text
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  caller uuid := (select auth.uid());
  target uuid;
begin
  if caller is null or not app.is_active_member() then
    raise exception 'sessão de membro ativo obrigatória' using errcode = 'insufficient_privilege';
  end if;
  perform app.require_normalized_email(p_email);
  perform app.count_role_grant_attempt();
  target := app.account_by_email(p_email);
  if target is null or p_unit is null or p_house is null or not app.is_open_house(p_house)
     or not app.house_leader_unit(p_unit)
     or not app.is_active_profile(target) or not app.can_grant_role('house_coordinator', p_unit, target) then
    return 'not_confirmed';
  end if;
  if not app.house_leader_fits(target, p_unit, p_house) then
    if not app.manages_member(target) then
      return 'not_confirmed';
    end if;
    if not exists (
      select 1
      from public.unit_members as m
      join public.units as mu on mu.id = m.unit_id
      join public.units as ru on ru.id = p_unit
      where m.profile_id = target and m.left_at is null and mu.path operator(extensions.<@) ru.path
    ) then
      return 'outside_territory';
    end if;
    return 'other_house';
  end if;
  if exists (
    select 1 from public.role_assignments as r
    where r.profile_id = target and r.unit_id = p_unit and r.house_key = p_house and r.role = 'house_coordinator'
      and r.revoked_at is null
  ) then
    return 'already';
  end if;
  insert into public.role_assignments (profile_id, role, unit_id, house_key, granted_by)
  values (target, 'house_coordinator', p_unit, p_house, caller);
  return 'named';
end;
$$;
comment on function public.grant_house_leader_by_email(text, uuid, text) is
  'Nomeia o líder de uma casa na raiz, num estado ou numa região pelo e-mail (#526, #540). Devolve named, already, outside_territory, other_house ou not_confirmed; o motivo só sai para quem já gere a pessoa.';

revoke execute on function public.grant_house_leader_by_email(text, uuid, text) from public, anon;
grant execute on function public.grant_house_leader_by_email(text, uuid, text) to authenticated;

notify pgrst, 'reload schema';
