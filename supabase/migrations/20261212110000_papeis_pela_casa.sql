-- Papéis na equipe pela casa e líder de casa pela incubadora (#526; emenda à ADR 0011).
--
-- 1. Cada casa cumpre, no máximo, um papel na equipe (`houses.team_role`): coordenador da equipe (`lead`), porta-voz
--    (`spokesperson`), pesquisador (`researcher`) ou mediador (`mediator`). Qual casa cumpre qual papel vem de
--    config/instance.ts (`houses[].teamRole`), gravado aqui como catálogo da instância (tests/house-team-roles.test.ts
--    confere os dois); as funções leem a coluna, nunca um nome de casa.
-- 2. Nomeação NOVA de coordenador da equipe (`set_team_lead`) e de porta-voz (`set_team_spokesperson`,
--    `grant_role_by_email`, RLS) só aceita quem tem a casa aceita certa. Quem já ocupa o cargo fora da regra continua
--    até ser trocado (decisão de 11/12/2026): nada some sem uma ação humana, e a tela marca "fora da regra da casa".
-- 3. Um porta-voz por equipe, da equipe até ser trocado ou sair (sem ciclo). O segundo da casa certa é militante.
-- 4. Pesquisador e mediador não têm tabela: são os membros com a casa aceita de Alexandria e de Siracusa (pela config).
--    Militante: todo membro sem papel. `team_member_roles(equipe)` devolve o papel de cada membro à coordenação.
-- 5. O coordenador regional (manager NA região) concede e revoga o líder de casa (`house_coordinator`) só na própria
--    incubadora, e nenhum outro papel no mesmo nível. O nomeado tem vínculo de casa aceito e aberto com AQUELA casa e
--    está no território da região (decisão de 11/12/2026). Pode haver mais de um líder da mesma casa no mesmo
--    território (regra anterior, mantida).

-- ---------------------------------------------------------------------------------------
-- 1. A casa e o papel na equipe
-- ---------------------------------------------------------------------------------------
alter table public.houses
  add column team_role text
    constraint houses_team_role_check check (team_role in ('lead', 'spokesperson', 'researcher', 'mediator'));

-- Coordenador e porta-voz são um por equipe: uma casa só os cumpre. Pesquisador e mediador poderiam ser de mais de uma.
create unique index houses_team_role_single on public.houses (team_role) where team_role in ('lead', 'spokesperson');

comment on column public.houses.team_role is
  'Papel que a casa cumpre na equipe (#526): lead, spokesperson, researcher, mediator ou nenhum. Vem de config/instance.ts.';

-- Catálogo da instância (config/instance.ts, `houses[].teamRole`).
update public.houses as h set team_role = v.team_role
from (values
  ('esparta', 'lead'),
  ('atenas', 'spokesperson'),
  ('alexandria', 'researcher'),
  ('siracusa', 'mediator')
) as v (key, team_role)
where h.key = v.key;

-- O papel que a casa aceita (e ativa) da pessoa cumpre na equipe; nulo sem casa ou sem papel.
create or replace function app.house_team_role(p_person uuid)
returns text
language sql
stable
security definer
set search_path = ''
as $$
  select h.team_role from public.houses as h
  where h.key = app.open_house_of(p_person) and h.active;
$$;

revoke execute on function app.house_team_role(uuid) from public, anon;
grant execute on function app.house_team_role(uuid) to authenticated;

-- O manager ativo NA própria unidade (não acima), e a unidade é uma região: o coordenador regional da incubadora.
create or replace function app.manages_region_itself(p_unit uuid)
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
    where u.id = p_unit and t.key = 'region' and s.role = 'manager'
  );
$$;

revoke execute on function app.manages_region_itself(uuid) from public, anon;
grant execute on function app.manages_region_itself(uuid) to authenticated;

-- O líder de casa nomeado é da casa (vínculo aceito e aberto com ELA) e do território (vínculo vigente na unidade ou
-- abaixo). Decisão de 11/12/2026: o coordenador regional só nomeia quem já é da casa e da região.
create or replace function app.house_leader_fits(p_person uuid, p_unit uuid, p_house text)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select p_house is not null
    and app.open_house_of(p_person) = p_house
    and exists (
      select 1
      from public.unit_members as m
      join public.units as mu on mu.id = m.unit_id
      join public.units as ru on ru.id = p_unit
      where m.profile_id = p_person and m.left_at is null and mu.path operator(extensions.<@) ru.path
    );
$$;

revoke execute on function app.house_leader_fits(uuid, uuid, text) from public, anon;
grant execute on function app.house_leader_fits(uuid, uuid, text) to authenticated;

-- ---------------------------------------------------------------------------------------
-- 2. Quem concede: o porta-voz só da casa certa e um por unidade; o líder de casa pelo coordenador regional
-- ---------------------------------------------------------------------------------------
-- Cópia integral de 20261119230000_national_houses.sql, com dois acréscimos marcados (#526).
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
      -- #526: o coordenador regional (manager NA região) nomeia o líder de casa da própria incubadora. Só este papel.
      or (
        can_grant_role.role = 'house_coordinator'
        and app.manages_region_itself(target_unit)
      )
    );
$$;

-- Pela API direta (insert com RLS), o coordenador regional também só nomeia quem é da casa e da região.
alter policy role_assignments_insert on public.role_assignments
  with check (
    granted_by = (select auth.uid())
    and revoked_at is null
    and app.can_grant_role(role, unit_id, profile_id)
    and (house_key is null or app.is_open_house(house_key))
    and (
      role <> 'house_coordinator'
      or not app.manages_region_itself(unit_id)
      or app.house_leader_fits(profile_id, unit_id, house_key)
    )
  );

-- Cópia integral de 20261119230000_national_houses.sql, com o coordenador regional (#526).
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
    -- #526: o coordenador regional revoga o líder de casa da própria incubadora, quem quer que o tenha nomeado.
    or (
      can_revoke_role.role = 'house_coordinator'
      and app.manages_region_itself(target_unit)
    );
$$;

-- ---------------------------------------------------------------------------------------
-- 3. Coordenador da equipe: nomeação nova só da casa certa
-- ---------------------------------------------------------------------------------------
-- Cópia integral de 20261128330000_teams.sql, com a regra da casa (#526). Manter quem já é o líder (mesmo fora da
-- regra) não é nomeação nova: passa. Tirar o líder (nulo) também.
create or replace function public.set_team_lead(p_team uuid, p_profile uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  caller uuid := (select auth.uid());
begin
  if caller is null or p_team is null or not app.is_active_member() or not app.can_manage_unit(p_team) then
    raise exception 'sem permissão para mexer nesta equipe' using errcode = 'insufficient_privilege';
  end if;
  perform 1 from public.units as u where u.id = p_team for update;
  if not exists (
    select 1 from public.units as u join public.unit_types as t on t.id = u.type_id
    where u.id = p_team and t.is_team and u.status = 'active'
  ) then
    raise exception 'equipe inválida' using errcode = 'invalid_parameter_value';
  end if;
  if p_profile is not null and not exists (
    select 1 from public.unit_members as m where m.unit_id = p_team and m.profile_id = p_profile and m.left_at is null
  ) then
    raise exception 'a pessoa não está na equipe' using errcode = 'no_data_found';
  end if;
  if p_profile is not null
     and app.house_team_role(p_profile) is distinct from 'lead'
     and not exists (
       select 1 from public.unit_members as m
       where m.unit_id = p_team and m.profile_id = p_profile and m.left_at is null and m.member_role = 'lead'
     ) then
    raise exception 'team_lead_wrong_house' using errcode = 'PT422';
  end if;
  update public.unit_members as m set member_role = 'member' where m.unit_id = p_team and m.left_at is null and m.member_role <> 'member';
  if p_profile is not null then
    update public.unit_members as m set member_role = 'lead' where m.unit_id = p_team and m.profile_id = p_profile and m.left_at is null;
  end if;
end;
$$;

-- ---------------------------------------------------------------------------------------
-- 4. Porta-voz da equipe: trocar (ou tirar) numa operação só
-- ---------------------------------------------------------------------------------------
-- Quem pode: o mesmo que concede o porta-voz (manager acima da equipe). `p_profile` nulo tira o atual. A pessoa é membro
-- vigente da equipe com a casa certa (senão PT422 `team_spokesperson_wrong_house`); se já é o porta-voz, nada muda.
create or replace function public.set_team_spokesperson(p_team uuid, p_profile uuid)
returns void
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  caller uuid := (select auth.uid());
begin
  if caller is null or p_team is null or not app.is_active_member() or not exists (
    select 1 from public.units as u
    join app.my_scopes() as s
      on u.path operator(extensions.<@) s.unit_path and u.path operator(extensions.<>) s.unit_path
    where u.id = p_team and s.role = 'manager'
  ) then
    raise exception 'sem permissão para mexer nesta equipe' using errcode = 'insufficient_privilege';
  end if;
  perform 1 from public.units as u where u.id = p_team for update;
  if not exists (
    select 1 from public.units as u join public.unit_types as t on t.id = u.type_id
    where u.id = p_team and t.is_team and u.status = 'active'
  ) then
    raise exception 'equipe inválida' using errcode = 'invalid_parameter_value';
  end if;
  if p_profile is not null and exists (
    select 1 from public.role_assignments as r
    where r.unit_id = p_team and r.role = 'spokesperson' and r.profile_id = p_profile and r.revoked_at is null
  ) then
    return;
  end if;
  if p_profile is not null then
    if p_profile = caller or not app.is_active_profile(p_profile) or not exists (
      select 1 from public.unit_members as m where m.unit_id = p_team and m.profile_id = p_profile and m.left_at is null
    ) then
      raise exception 'a pessoa não está na equipe' using errcode = 'no_data_found';
    end if;
    if app.house_team_role(p_profile) is distinct from 'spokesperson' then
      raise exception 'team_spokesperson_wrong_house' using errcode = 'PT422';
    end if;
  end if;
  update public.role_assignments as r set revoked_at = now()
  where r.unit_id = p_team and r.role = 'spokesperson' and r.revoked_at is null;
  if p_profile is not null then
    insert into public.role_assignments (profile_id, role, unit_id, granted_by)
    values (p_profile, 'spokesperson', p_team, caller);
  end if;
end;
$$;

-- Um porta-voz vigente por unidade, também no banco (as funções já garantem; o índice fecha a corrida).
create unique index role_assignments_one_spokesperson on public.role_assignments (unit_id)
  where role = 'spokesperson' and revoked_at is null;

comment on function public.set_team_spokesperson(uuid, uuid) is
  'Define (ou tira) o porta-voz da equipe: um só, membro vigente da casa que cumpre o papel (#526).';

-- ---------------------------------------------------------------------------------------
-- 5. Líder de casa da incubadora, por e-mail (tela de papéis, #22)
-- ---------------------------------------------------------------------------------------
-- Resposta neutra como `grant_role_by_email`: não diz se a conta existe nem por que não nomeou. Só é nomeado quem tem
-- vínculo de casa aceito e aberto com AQUELA casa e vínculo de território vigente na região ou abaixo (decisão de
-- 11/12/2026). Na prática, o coordenador regional cria monitores da casa na própria região, limitados a quem já é dela.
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
  'Nomeia o líder de uma casa na incubadora pelo e-mail (#526). Resposta neutra, como grant_role_by_email.';

-- ---------------------------------------------------------------------------------------
-- 6. O papel de cada membro, para a coordenação da equipe
-- ---------------------------------------------------------------------------------------
-- `team_role`: lead (coordenador), spokesperson (porta-voz), researcher, mediator (pela casa) ou militant.
-- `house_fits`: o coordenador e o porta-voz são da casa que cumpre o papel? (falso = "fora da regra da casa", ficou de
-- antes da regra). Para os outros, sempre verdadeiro. `house_role`: o papel que a casa aceita da pessoa cumpre (ou
-- nulo), para a tela oferecer só quem pode ser coordenador ou porta-voz. Só quem coordena a equipe (monitor ou manager
-- acima), que já vê a casa de quem está no seu escopo.
create or replace function public.team_member_roles(p_team uuid)
returns table (profile_id uuid, team_role text, house_fits boolean, house_role text)
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
  if (select auth.uid()) is null or p_team is null or not app.is_active_member() or not app.can_manage_unit(p_team) then
    raise exception 'sem permissão para ver esta equipe' using errcode = 'insufficient_privilege';
  end if;
  return query
  with members as (
    select m.profile_id, m.member_role = 'lead' as is_lead, app.house_team_role(m.profile_id) as house_role,
      exists (
        select 1 from public.role_assignments as r
        where r.unit_id = p_team and r.profile_id = m.profile_id and r.role = 'spokesperson' and r.revoked_at is null
      ) as is_spokesperson
    from public.unit_members as m
    where m.unit_id = p_team and m.left_at is null
  )
  select x.profile_id,
    case
      when x.is_lead then 'lead'
      when x.is_spokesperson then 'spokesperson'
      when x.house_role in ('researcher', 'mediator') then x.house_role
      else 'militant'
    end,
    case
      when x.is_lead then x.house_role is not distinct from 'lead'
      when x.is_spokesperson then x.house_role is not distinct from 'spokesperson'
      else true
    end,
    x.house_role
  from members as x;
end;
$$;

comment on function public.team_member_roles(uuid) is
  'O papel de cada membro da equipe pela casa (#526) e se o coordenador e o porta-voz cumprem a regra da casa.';

revoke execute on function public.set_team_spokesperson(uuid, uuid) from public, anon;
revoke execute on function public.grant_house_leader_by_email(text, uuid, text) from public, anon;
revoke execute on function public.team_member_roles(uuid) from public, anon;
grant execute on function public.set_team_spokesperson(uuid, uuid) to authenticated;
grant execute on function public.grant_house_leader_by_email(text, uuid, text) to authenticated;
grant execute on function public.team_member_roles(uuid) to authenticated;
