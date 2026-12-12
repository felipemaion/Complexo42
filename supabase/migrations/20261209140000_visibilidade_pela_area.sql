-- Visibilidade pela área (#528, parte 3c; ADR 0020 §8).
--
-- Numa equipe estadual ou nacional, quem coordena a área da pessoa continua VENDO e ACOMPANHANDO a pessoa: a coordenação
-- da região que cobre a área dela ou, sem região, a do estado dela, e o coordenador de casa nesse território. Agir sobre a
-- pessoa (bloquear, decidir acesso, conceder papel, mexer no vínculo de casa, delegar o questionário, dar medalha) fica
-- com quem coordena a equipe: essas funções não mudam.
--
-- 1. `app.coverage_region_of(pessoa)`: a unidade da área da pessoa (a região que a cobre, ou a unidade do estado dela), só
--    quando o vínculo aberto dela é uma equipe estadual ou nacional (equipe cujo pai é um estado ou a raiz). Senão, nulo.
--    `app.has_area_scope_over(pessoa, papéis)`: quem chama tem um desses papéis na unidade da área ou acima. É o segundo
--    caminho de escopo, ao lado do vínculo aberto.
-- 2. `app.area_of_team_members()`: o mesmo, em conjunto (pessoa, caminho da unidade da área), para as buscas e a RLS de
--    `profiles`. Só passa por quem está em equipe estadual ou nacional; a área sai de um join com `unit_coverage`, sem
--    função por linha.
-- 3. Entram no segundo caminho: `can_view_profile`, `visible_people` (e por ela `visible_profile_ids`, a RLS de
--    `profiles` e `profile_skills` e as buscas), `can_view_contact`, `contact_access`, `can_view_background`,
--    `coordinates_house_in_territory` (e por ela `is_house_coordinator_of`) e `academy_cohort_candidates`.
-- 4. `app.follows_member(pessoa)`: `manages_member` mais o caminho da área (manager). Só para `can_read_audit` (leitura).
--    `manages_member` não muda: ele decide bloquear, desbloquear, decidir acesso e conceder papel por e-mail.
-- 5. `app.coordinates_house_by_link`: a checagem antiga do coordenador de casa (só pelo vínculo aberto). O
--    `can_manage_house_member` passa a usá-la e fica idêntico: mexer no vínculo de casa é ação.
-- As funções alteradas são as vigentes, copiadas, com só essas mudanças.

-- ---------------------------------------------------------------------------------------
-- 1. A unidade da área de quem está em equipe estadual ou nacional
-- ---------------------------------------------------------------------------------------
create function app.coverage_region_of(p_profile uuid)
returns uuid
language sql
stable
security definer
set search_path = ''
as $$
  select coalesce(app.covering_unit(p.municipality_code, p.district_code), s.id)
  from public.profiles as p
  left join public.units as s on s.state_code = p.state_code and s.status = 'active'
  where p.id = p_profile
    and exists (
      select 1
      from public.unit_members as m
      join public.units as t on t.id = m.unit_id
      join public.unit_types as ty on ty.id = t.type_id and ty.is_team
      join public.units as par on par.id = t.parent_id
      where m.profile_id = p.id
        and m.left_at is null
        and (par.parent_id is null or par.state_code is not null)
    );
$$;
comment on function app.coverage_region_of(uuid) is
  'Unidade da área da pessoa (região que a cobre, ou o estado), só se o vínculo aberto é equipe estadual ou nacional (#528).';
revoke execute on function app.coverage_region_of(uuid) from public, anon, authenticated;

create function app.has_area_scope_over(target uuid, roles text[])
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select coalesce(
    app.has_scope_over((select u.path from public.units as u where u.id = app.coverage_region_of(target)), roles),
    false
  );
$$;
comment on function app.has_area_scope_over(uuid, text[]) is
  'Quem chama tem um dos papéis sobre a unidade da área de target (segundo caminho de escopo, #528)?';
revoke execute on function app.has_area_scope_over(uuid, text[]) from public, anon, authenticated;

-- ---------------------------------------------------------------------------------------
-- 2. O mesmo em conjunto
-- ---------------------------------------------------------------------------------------
-- O distrito coberto prevalece sobre o município (como `app.covering_unit`); sem cobertura, o estado.
-- Parte das equipes estaduais e nacionais e lê os membros e os perfis pelo índice, um por um (os `lateral ... offset 0`
-- impedem o planejador de juntar as subconsultas e trocar por leitura inteira de `unit_members` e `profiles` quando a
-- estatística superestima o tamanho das equipes). Com 500 mil perfis e 4 mil em 40 equipes: 20 ms, contra 57 ms.
create function app.area_of_team_members()
returns table (profile_id uuid, area_path extensions.ltree)
language sql
stable
security definer
set search_path = ''
rows 1000
as $$
  select m.profile_id, coalesce(r.path, s.path)
  from public.units as par
  join public.units as t on t.parent_id = par.id
  join public.unit_types as ty on ty.id = t.type_id and ty.is_team
  cross join lateral (
    select m.profile_id from public.unit_members as m where m.unit_id = t.id and m.left_at is null offset 0
  ) as m
  cross join lateral (
    select p.municipality_code, p.district_code, p.state_code from public.profiles as p where p.id = m.profile_id offset 0
  ) as p
  left join public.unit_coverage as cd on cd.district_code = p.district_code
  left join public.unit_coverage as cm on cm.municipality_code = p.municipality_code and cm.district_code is null
  left join public.units as r on r.id = coalesce(cd.unit_id, cm.unit_id)
  left join public.units as s on s.state_code = p.state_code and s.status = 'active'
  where par.parent_id is null or par.state_code is not null;
$$;
comment on function app.area_of_team_members() is
  'Quem está em equipe estadual ou nacional e o caminho da unidade da sua área (#528), para as funções em conjunto.';
revoke execute on function app.area_of_team_members() from public, anon, authenticated;

-- ---------------------------------------------------------------------------------------
-- 3. Ver e acompanhar
-- ---------------------------------------------------------------------------------------
create or replace function app.can_view_profile(target uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select (select auth.uid()) is not null
    and (
      target = (select auth.uid())
      or (
        app.is_active_member()
        and app.is_active_profile(target)
        and (
          exists (
            select 1
            from public.unit_members as m
            join public.units as u on u.id = m.unit_id
            where m.profile_id = target
              and m.left_at is null
              and app.has_scope_over(u.path, array['monitor', 'manager', 'spokesperson'])
          )
          -- Pela área, se a pessoa está em equipe estadual ou nacional (#528).
          or app.has_area_scope_over(target, array['monitor', 'manager', 'spokesperson'])
          -- Casa dentro do território (ADR 0011).
          or app.is_house_coordinator_of((select auth.uid()), target)
        )
      )
    );
$$;

-- `app.can_view_profile` em conjunto: mudou lá, mude aqui (o pgTAP compara os dois).
create or replace function app.visible_people()
returns setof uuid
language sql
stable
security definer
set search_path = ''
as $$
  select (select auth.uid())
  union
  select m.profile_id
  from app.my_scopes() as s
  join public.units as u on u.path operator(extensions.<@) s.unit_path
  join public.unit_members as m on m.unit_id = u.id and m.left_at is null
  where app.is_active_member()
  union
  -- Pela área, se a pessoa está em equipe estadual ou nacional (#528).
  select a.profile_id
  from app.my_scopes() as s
  join app.area_of_team_members() as a on a.area_path operator(extensions.<@) s.unit_path
  where app.is_active_member()
  union
  select h.profile_id
  from public.role_assignments as r
  join public.units as ru on ru.id = r.unit_id
  join public.house_members as h on h.house_key = r.house_key and h.left_at is null and h.accepted_at is not null
  join public.unit_members as m on m.profile_id = h.profile_id and m.left_at is null
  join public.units as mu on mu.id = m.unit_id and mu.path operator(extensions.<@) ru.path
  where r.profile_id = (select auth.uid())
    and r.role = 'house_coordinator'
    and r.revoked_at is null
    and app.is_active_member()
  union
  -- A casa que coordena, pela área de quem está em equipe estadual ou nacional (#528).
  select h.profile_id
  from public.role_assignments as r
  join public.units as ru on ru.id = r.unit_id
  join public.house_members as h on h.house_key = r.house_key and h.left_at is null and h.accepted_at is not null
  join app.area_of_team_members() as a on a.profile_id = h.profile_id and a.area_path operator(extensions.<@) ru.path
  where r.profile_id = (select auth.uid())
    and r.role = 'house_coordinator'
    and r.revoked_at is null
    and app.is_active_member()
$$;

create or replace function app.can_view_contact(target uuid, kind text)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select (select auth.uid()) is not null
    and target is not null
    and coalesce(kind in ('whatsapp', 'social', 'email'), false)
    and (
      target = (select auth.uid())
      or (
        app.is_active_member()
        and app.is_active_profile(target)
        and (
          -- Coordenação do escopo (ADR 0002 e 0010): pelo território...
          exists (
            select 1
            from public.unit_members as m
            join public.units as u on u.id = m.unit_id
            where m.profile_id = target
              and m.left_at is null
              and app.has_scope_over(u.path, array['monitor', 'manager'])
          )
          -- ... pela área, se a pessoa está em equipe estadual ou nacional (#528)...
          or app.has_area_scope_over(target, array['monitor', 'manager'])
          -- ... ou o coordenador da casa do alvo, dentro do seu território (ADR 0011).
          or app.is_house_coordinator_of((select auth.uid()), target)
          -- Colega, se a pessoa autorizou (ADR 0010).
          or app.shares_contact_group(target, app.contact_visibility_of(target, kind))
        )
      )
    );
$$;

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
     or app.has_area_scope_over(p_target, array['monitor', 'manager'])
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

create or replace function app.can_view_background(target uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select (select auth.uid()) is not null
    and target is not null
    and (
      target = (select auth.uid())
      or (
        app.is_active_member()
        and app.is_active_profile(target)
        and (
          exists (
            select 1
            from public.unit_members as m
            join public.units as u on u.id = m.unit_id
            where m.profile_id = target
              and m.left_at is null
              and app.has_scope_over(u.path, array['monitor', 'manager'])
          )
          or app.has_area_scope_over(target, array['monitor', 'manager'])
          or app.is_house_coordinator_of((select auth.uid()), target)
        )
      )
    );
$$;

-- ---------------------------------------------------------------------------------------
-- Coordenador de casa: pelo vínculo (ação) e pelo território com a área (ver)
-- ---------------------------------------------------------------------------------------
-- O corpo antigo de `coordinates_house_in_territory`: só o vínculo aberto de `target` no território do papel.
create function app.coordinates_house_by_link(viewer uuid, target uuid, house text)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select viewer is not null and target is not null and house is not null
    and app.is_active_profile(viewer)
    and app.is_active_profile(target)
    and exists (
      select 1
      from public.role_assignments as r
      join public.units as ru on ru.id = r.unit_id
      join public.unit_members as m
        on m.profile_id = target
       and m.left_at is null
      join public.units as mu on mu.id = m.unit_id
      where r.profile_id = viewer
        and r.role = 'house_coordinator'
        and r.revoked_at is null
        and r.house_key = house
        and mu.path operator(extensions.<@) ru.path
    );
$$;
revoke execute on function app.coordinates_house_by_link(uuid, uuid, text) from public, anon, authenticated;

-- Pelo vínculo, ou pela área de quem está em equipe estadual ou nacional (#528). Cobre `is_house_coordinator_of`.
create or replace function app.coordinates_house_in_territory(viewer uuid, target uuid, house text)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select app.coordinates_house_by_link(viewer, target, house)
    or coalesce(
      viewer is not null and target is not null and house is not null
      and app.is_active_profile(viewer)
      and app.is_active_profile(target)
      and exists (
        select 1
        from public.role_assignments as r
        join public.units as ru on ru.id = r.unit_id
        join public.units as au on au.id = app.coverage_region_of(target)
        where r.profile_id = viewer
          and r.role = 'house_coordinator'
          and r.revoked_at is null
          and r.house_key = house
          and au.path operator(extensions.<@) ru.path
      ),
      false
    );
$$;

-- Mexer no vínculo de casa é ação: fica só pelo vínculo aberto, como antes.
create or replace function app.can_manage_house_member(target uuid, house text)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select app.is_active_member()
    and target is not null
    and target <> (select auth.uid())
    and app.is_active_profile(target)
    and (
      exists (
        select 1
        from public.unit_members as m
        join public.units as u on u.id = m.unit_id
        where m.profile_id = target
          and m.left_at is null
          and app.has_scope_over(u.path, array['monitor', 'manager'])
      )
      or (
        house = app.open_house_of(target)
        and coalesce(app.coordinates_house_by_link((select auth.uid()), target, app.open_house_of(target)), false)
      )
    );
$$;

-- ---------------------------------------------------------------------------------------
-- 4. Leitura do audit_log
-- ---------------------------------------------------------------------------------------
create function app.follows_member(target uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select app.manages_member(target)
    or (
      app.is_active_member()
      and target is not null
      and target <> (select auth.uid())
      and app.has_area_scope_over(target, array['manager'])
    );
$$;
comment on function app.follows_member(uuid) is
  'manages_member ou o gestor da área de quem está em equipe estadual ou nacional (#528). Só leitura (audit_log).';
revoke execute on function app.follows_member(uuid) from public, anon, authenticated;

create or replace function app.can_read_audit(event text, target uuid, actor uuid default null, house text default null)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select (
      app.is_onboarding_member()
      and (
        (event in ('house_accepted', 'questionnaire_consented') and actor is not null and actor = (select auth.uid()))
        or (event = 'house_changed' and target = (select auth.uid()))
      )
    )
    or (
      app.is_active_member()
      and (
        (event = 'allowlist_imported' and app.manages_root())
        or (event in ('house_window_opened', 'house_window_closed') and app.manages_root())
        or (event in ('house_analysis_requested', 'house_analysis_resolved') and app.manages_root())
        or (
          event in ('house_analysis_requested', 'house_analysis_resolved')
          and target is not null
          and app.has_questionnaire_delegation_over(target)
        )
        or (event in ('questionnaire_access_granted', 'questionnaire_access_revoked', 'questionnaire_result_viewed') and app.manages_root())
        or (
          target is not null
          and event not in ('house_analysis_requested', 'house_analysis_resolved',
                            'questionnaire_access_granted', 'questionnaire_access_revoked',
                            'questionnaire_result_viewed')
          and app.follows_member(target)
        )
        or (
          event = 'house_accepted'
          and target is not null
          and house is not null
          and house = app.open_house_of(target)
          and app.is_house_coordinator_of((select auth.uid()), target)
        )
      )
    );
$$;

-- ---------------------------------------------------------------------------------------
-- 5. Busca por turma: os mesmos dois caminhos pela área
-- ---------------------------------------------------------------------------------------
create or replace function public.academy_cohort_candidates(p_search text)
-- jsonb, e não tabela: a API corta tabelas em 1000 linhas, e nenhuma função devolve coluna com HMAC no nome.
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  caller uuid := (select auth.uid());
  national boolean;
  member boolean;
  events text[];
begin
  if caller is null then
    raise exception 'sessão obrigatória' using errcode = 'insufficient_privilege';
  end if;
  events := case p_search
    when 'skills' then array['skills_searched']
    when 'name' then array['people_searched_by_name', 'people_searched_by_email']
  end;
  if events is null then
    raise exception 'busca inválida' using errcode = 'invalid_parameter_value';
  end if;
  -- O mesmo teto de 60 por hora da busca pedida. A leitura tem registro próprio, para a busca com turma não contar em
  -- dobro e para a chamada direta desta função também ter teto.
  perform pg_advisory_xact_lock(hashtextextended('academy_cohort_candidates:' || caller::text, 0));
  if (select count(*) from public.audit_log as a
      where a.actor_id = caller and a.event = any (events) and a.created_at > now() - interval '1 hour') >= 60
    or (select count(*) from public.audit_log as a
      where a.actor_id = caller and a.event = 'cohort_candidates_read' and a.created_at > now() - interval '1 hour') >= 60
  then
    raise exception 'limite de buscas por hora' using errcode = 'program_limit_exceeded';
  end if;
  insert into public.audit_log (actor_id, event) values (caller, 'cohort_candidates_read');
  -- Uma vez só: dentro do WHERE seriam chamadas por linha (segundos com 50 mil pessoas).
  national := app.manages_root();
  member := app.is_active_member();

  return (
    with visible as materialized (
      select caller as id
      union
      select m.profile_id
      from app.my_scopes() as s
      join public.units as u on u.path operator(extensions.<@) s.unit_path
      join public.unit_members as m on m.unit_id = u.id and m.left_at is null
      where not national and member and s.role in ('monitor', 'manager')
      union
      -- Pela área, se a pessoa está em equipe estadual ou nacional (#528).
      select a.profile_id
      from app.my_scopes() as s
      join app.area_of_team_members() as a on a.area_path operator(extensions.<@) s.unit_path
      where not national and member and s.role in ('monitor', 'manager')
      union
      select h.profile_id
      from public.role_assignments as r
      join public.units as ru on ru.id = r.unit_id
      join public.house_members as h on h.house_key = r.house_key and h.left_at is null and h.accepted_at is not null
      join public.unit_members as m on m.profile_id = h.profile_id and m.left_at is null
      join public.units as mu on mu.id = m.unit_id and mu.path operator(extensions.<@) ru.path
      where not national and member and r.profile_id = caller and r.role = 'house_coordinator' and r.revoked_at is null
      union
      select h.profile_id
      from public.role_assignments as r
      join public.units as ru on ru.id = r.unit_id
      join public.house_members as h on h.house_key = r.house_key and h.left_at is null and h.accepted_at is not null
      join app.area_of_team_members() as a on a.profile_id = h.profile_id and a.area_path operator(extensions.<@) ru.path
      where not national and member and r.profile_id = caller and r.role = 'house_coordinator' and r.revoked_at is null
    )
    select coalesce(jsonb_agg(jsonb_build_array(y.profile_id, y.year_hmac)), '[]'::jsonb)
    from public.profile_academy_years as y
    join public.profiles as p on p.id = y.profile_id
    where y.state = 'approved'
      and (y.profile_id = caller or (member and p.access_status = 'active' and p.status = 'active'))
      and (national or y.profile_id in (select v.id from visible as v))
  );
end;
$$;
