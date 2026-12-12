-- Líder de casa nomeado pela coordenação estadual e pela nacional (#540, item 9).
--
-- Quem nomeia `house_coordinator`, e onde:
--   * o coordenador regional, na própria região (#526);
--   * o estadual, no próprio estado (decisão do Felipe, 12/12/2026) e nas regiões abaixo dele;
--   * o nacional, na raiz e em qualquer estado ou região.
-- O papel só cabe na raiz, num estado ou numa região, nunca numa equipe (`app.house_leader_unit`). Quem nomeia na
-- própria unidade (regional ou estadual) só nomeia quem é da casa e do território (`house_leader_fits`), também pela
-- API direta; pela tela (`grant_house_leader_by_email`), a regra vale para todos. Pela API direta, o manager acima da
-- unidade (e o da raiz, na raiz) ainda nomeia qualquer pessoa (ADR 0011 §5).

-- O manager ativo NA própria unidade (não acima), e a unidade é uma região ou um estado: quem nomeia o líder de casa
-- ali. Substitui `app.manages_region_itself` (#526), que só valia para a região.
create function app.manages_house_leader_unit(p_unit uuid)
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
    join app.my_scopes() as s on s.unit_id = u.id
    where u.id = p_unit and t.key in ('region', 'state') and s.role = 'manager'
  );
$$;

revoke execute on function app.manages_house_leader_unit(uuid) from public, anon;
grant execute on function app.manages_house_leader_unit(uuid) to authenticated;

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

-- Cópia integral de 20261212110000_papeis_pela_casa.sql, com o estadual no próprio estado (#540).
create or replace function app.can_grant_role(role text, target_unit uuid, grantee uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select (select auth.uid()) is not null
    and app.is_active_member()
    and grantee is not null
    and grantee <> (select auth.uid())
    -- #526: porta-voz só da casa que cumpre o papel, e um por unidade (trocar = revogar o atual antes, ou
    -- `set_team_spokesperson`, que faz os dois).
    and (
      can_grant_role.role <> 'spokesperson'
      or (
        app.house_team_role(grantee) = 'spokesperson'
        and not exists (
          select 1 from public.role_assignments as r
          where r.unit_id = target_unit and r.role = 'spokesperson' and r.revoked_at is null
        )
      )
    )
    and (
      (
        can_grant_role.role in ('monitor', 'manager', 'spokesperson', 'house_coordinator')
        and exists (
          select 1
          from public.units as u
          join app.my_scopes() as s
            on u.path operator(extensions.<@) s.unit_path
           and u.path operator(extensions.<>) s.unit_path
          where u.id = target_unit
            and s.role = 'manager'
        )
      )
      or (
        can_grant_role.role = 'manager'
        and exists (
          select 1 from public.units as u
          where u.id = target_unit and u.parent_id is null
        )
        and exists (
          select 1 from public.role_assignments as r
          where r.profile_id = (select auth.uid())
            and r.role = 'tech_admin'
            and r.revoked_at is null
        )
        and not exists (
          select 1 from public.role_assignments as r
          where r.unit_id = target_unit
            and r.role = 'manager'
            and r.revoked_at is null
        )
      )
      -- Exceção aprovada (PR #141): o coordenador NACIONAL de casa (na raiz) é concedido pelo
      -- manager ativo da própria raiz, que não tem ninguém acima. Só este papel, só na raiz.
      or (
        can_grant_role.role = 'house_coordinator'
        and exists (
          select 1 from public.units as u
          where u.id = target_unit and u.parent_id is null
        )
        and app.manages_root()
      )
      -- #526: o coordenador regional (manager NA região) nomeia o líder de casa da própria incubadora; #540: o
      -- estadual, também no próprio estado. Só este papel.
      or (
        can_grant_role.role = 'house_coordinator'
        and app.manages_house_leader_unit(target_unit)
      )
    );
$$;

-- Cópia integral de 20261212110000_papeis_pela_casa.sql, com o estadual no próprio estado (#540).
create or replace function app.can_revoke_role(target_unit uuid, granter uuid, role text)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select app.can_revoke_role(target_unit, granter)
    or (
      can_revoke_role.role = 'house_coordinator'
      and exists (
        select 1 from public.units as u
        where u.id = target_unit and u.parent_id is null
      )
      and app.manages_root()
    )
    -- #526: o coordenador regional revoga o líder de casa da própria incubadora, quem quer que o tenha nomeado; #540: o
    -- estadual, também o do próprio estado.
    or (
      can_revoke_role.role = 'house_coordinator'
      and app.manages_house_leader_unit(target_unit)
    );
$$;

alter policy role_assignments_insert on public.role_assignments
  with check (
    granted_by = (select auth.uid())
    and revoked_at is null
    and app.can_grant_role(role, unit_id, profile_id)
    and (house_key is null or app.is_open_house(house_key))
    and (role <> 'house_coordinator' or app.house_leader_unit(unit_id))
    and (
      role <> 'house_coordinator'
      or not app.manages_house_leader_unit(unit_id)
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

drop function app.manages_region_itself(uuid);

notify pgrst, 'reload schema';
