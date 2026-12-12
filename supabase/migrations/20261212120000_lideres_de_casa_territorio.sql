-- Líder de casa nomeado pela coordenação estadual e pela nacional (#540, item 9).
--
-- O `can_grant_role` de 20261212110000_papeis_pela_casa.sql já deixa o manager acima da unidade (o estadual nas
-- regiões abaixo dele, o nacional em qualquer unidade) e o manager da raiz nomearem `house_coordinator`, e o
-- `grant_house_leader_by_email` já exige de todos que a pessoa seja da casa e do território. Faltava uma trava, para
-- todos: o papel só cabe na raiz, num estado ou numa região, nunca numa equipe. A regra da casa e do território na API
-- direta (RLS) continua só para o coordenador regional, como no #526: o ADR 0011 §5 ainda deixa o estadual e o
-- nacional nomearem qualquer pessoa ali.

create function app.house_leader_unit(p_unit uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (
    select 1
    from public.units as u
    join public.unit_types as t on t.id = u.type_id
    where u.id = p_unit and t.key in ('national', 'state', 'region')
  );
$$;

comment on function app.house_leader_unit(uuid) is
  'A unidade aceita líder de casa (house_coordinator): a raiz, um estado ou uma região (#540).';

revoke execute on function app.house_leader_unit(uuid) from public, anon;
grant execute on function app.house_leader_unit(uuid) to authenticated;

alter policy role_assignments_insert on public.role_assignments
  with check (
    granted_by = (select auth.uid())
    and revoked_at is null
    and app.can_grant_role(role, unit_id, profile_id)
    and (house_key is null or app.is_open_house(house_key))
    and (role <> 'house_coordinator' or app.house_leader_unit(unit_id))
    and (
      role <> 'house_coordinator'
      or not app.manages_region_itself(unit_id)
      or app.house_leader_fits(profile_id, unit_id, house_key)
    )
  );

-- Cópia integral de 20261212110000_papeis_pela_casa.sql, com a unidade conferida (#540).
create or replace function public.grant_house_leader_by_email(p_email text, p_unit uuid, p_house text)
returns void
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
     or not app.is_active_profile(target) or not app.can_grant_role('house_coordinator', p_unit, target)
     or not app.house_leader_fits(target, p_unit, p_house) then
    return;
  end if;
  if exists (
    select 1 from public.role_assignments as r
    where r.profile_id = target and r.unit_id = p_unit and r.house_key = p_house and r.role = 'house_coordinator'
      and r.revoked_at is null
  ) then
    return;
  end if;
  insert into public.role_assignments (profile_id, role, unit_id, house_key, granted_by)
  values (target, 'house_coordinator', p_unit, p_house, caller);
end;
$$;

comment on function public.grant_house_leader_by_email(text, uuid, text) is
  'Nomeia o líder de uma casa na raiz, num estado ou numa região pelo e-mail (#526, #540). Resposta neutra, como grant_role_by_email.';

notify pgrst, 'reload schema';
