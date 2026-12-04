-- Filtro por turma na busca de pessoas (#519). A turma é o ano da Academia, que está CIFRADO; o índice cego é HMAC(pessoa,
-- ano), então o banco não acha sozinho "quem é de 2021" (e um índice igual para todos deixaria deduzir o ano de cada um).
--
-- 1. `academy_cohort_candidates(p_search)`: (pessoa, índice) só dos anos APROVADOS de quem quem chama já pode ler pela regra de
--    `app.can_view_background`, calculada em conjunto (um pgTAP compara as duas: mudou lá, mude aqui). O servidor calcula o
--    índice das turmas pedidas e fica com as pessoas que casam. Nada é decifrado. Não amplia leitura: a RLS da tabela já
--    deixa essas linhas.
-- 2. As duas buscas ganham `p_cohort uuid[]` (nulo = sem filtro; vazio = ninguém), aplicado com E sobre o escopo de sempre:
--    um id forjado só estreita. A busca por habilidade passa a aceitar a turma sozinha, sem habilidade.
--    A função antiga é trocada por uma com o parâmetro novo com default: o app anterior continua chamando pelos mesmos nomes.

alter table public.audit_log drop constraint audit_log_event_check;
alter table public.audit_log add constraint audit_log_event_check check (event in (
  'contact_viewed', 'role_granted', 'role_revoked', 'member_moved', 'logo_approved',
  'export', 'badge_granted', 'badge_revoked', 'submission_approved',
  'submission_rejected', 'points_adjusted', 'account_deleted',
  'allowlist_imported', 'access_granted', 'access_blocked', 'data_exported',
  'house_accepted', 'questionnaire_consented', 'consent_accepted',
  'member_blocked', 'member_unblocked',
  'house_analysis_requested', 'house_analysis_resolved',
  'questionnaire_access_granted', 'questionnaire_access_revoked',
  'questionnaire_result_viewed', 'house_changed',
  'house_window_opened', 'house_window_closed',
  'skill_suggestion_decided', 'skill_reactivated',
  'skills_searched',
  'skill_created', 'skill_renamed', 'skill_moved', 'skill_deactivated', 'skill_merged', 'skill_group_renamed',
  'members_attached_to_state',
  'news_published', 'news_archived',
  'academy_approved', 'academy_refused',
  'people_searched_by_name', 'people_searched_by_email',
  'badge_created', 'badge_image_changed',
  'cohort_candidates_read'
));

-- Conta no limite ANTES de varrer: quem estourou o limite da busca não paga a varredura nem os índices no servidor.
create function public.academy_cohort_candidates(p_search text)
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
      select h.profile_id
      from public.role_assignments as r
      join public.units as ru on ru.id = r.unit_id
      join public.house_members as h on h.house_key = r.house_key and h.left_at is null and h.accepted_at is not null
      join public.unit_members as m on m.profile_id = h.profile_id and m.left_at is null
      join public.units as mu on mu.id = m.unit_id and mu.path operator(extensions.<@) ru.path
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

comment on function public.academy_cohort_candidates(text) is
  '(pessoa, índice cego) dos anos aprovados que quem chama pode ler (#519): o servidor casa a turma pedida. Nada decifrado.';

revoke execute on function public.academy_cohort_candidates(text) from public, anon;
grant execute on function public.academy_cohort_candidates(text) to authenticated;

-- ---------------------------------------------------------------------------------------
-- Busca por habilidade (e agora por turma, com ou sem habilidade)
-- ---------------------------------------------------------------------------------------
drop function public.search_people_by_skills(uuid[], text, text, integer, integer, uuid, boolean, integer, integer, uuid);

create function public.search_people_by_skills(
  p_skill_ids uuid[],
  p_mode text default 'all',
  p_state text default null,
  p_municipality integer default null,
  p_district integer default null,
  p_unit uuid default null,
  p_no_team boolean default false,
  p_limit integer default 20,
  p_after_common integer default null,
  p_after_id uuid default null,
  p_cohort uuid[] default null
)
returns table (
  profile_id uuid,
  display_name_enc text,
  state_code text,
  municipality_code integer,
  team_name text,
  common_count integer,
  skill_ids uuid[]
)
language plpgsql
security definer
set search_path = ''
as $$
declare
  caller uuid := (select auth.uid());
  ids uuid[];
  page_size integer;
  national boolean;
begin
  if caller is null then
    raise exception 'sessão obrigatória' using errcode = 'insufficient_privilege';
  end if;

  ids := array(select distinct x from unnest(p_skill_ids) as x where x is not null);
  if (cardinality(ids) = 0 and p_cohort is null) or cardinality(ids) > 5 or p_mode is null or p_mode not in ('all', 'any') then
    raise exception 'busca inválida' using errcode = 'invalid_parameter_value';
  end if;

  -- Quem não está liberado, ou não tem a casa, não busca: lista vazia, não erro.
  if not app.is_active_member() then
    return;
  end if;

  -- Trava por pessoa: duas buscas ao mesmo tempo não contam as mesmas linhas e passam juntas do limite (como em view_contact).
  perform pg_advisory_xact_lock(hashtextextended('search_people_by_skills:' || caller::text, 0));
  if (select count(*) from public.audit_log as a
      where a.actor_id = caller and a.event = 'skills_searched' and a.created_at > now() - interval '1 hour') >= 60 then
    raise exception 'limite de buscas por hora' using errcode = 'program_limit_exceeded';
  end if;
  insert into public.audit_log (actor_id, event) values (caller, 'skills_searched');

  page_size := greatest(1, least(coalesce(p_limit, 20), 50));
  national := app.manages_root();

  -- Sem coordenação (de território ou de casa) não há quem achar: sai sem varrer as habilidades.
  if not national
    and not exists (select 1 from app.my_scopes())
    and not exists (
      select 1 from public.role_assignments as r
      where r.profile_id = caller and r.role = 'house_coordinator' and r.revoked_at is null
    )
  then
    return;
  end if;

  return query
  with scope as materialized (
    select v.id from app.visible_people() as v(id) where not national
  ),
  cohort as materialized (
    select distinct c.id from unnest(p_cohort) as c(id)
  ),
  hits as (
    (
      select ps.profile_id as pid, count(*)::integer as common
      from public.profile_skills as ps
      where ps.skill_id = any (ids)
        and (national or ps.profile_id in (select s.id from scope as s))
        and (p_cohort is null or ps.profile_id in (select c.id from cohort as c))
      group by ps.profile_id
      having p_mode = 'any' or count(*) = cardinality(ids)
    )
    union all
    -- Só a turma: as pessoas dela, no escopo.
    select c.id, 0
    from cohort as c
    where cardinality(ids) = 0 and (national or c.id in (select s.id from scope as s))
  ),
  page as (
    select p.id, h.common
    from hits as h
    join public.profiles as p on p.id = h.pid
    where p.access_status = 'active' and p.status = 'active' -- o predicado de `app.is_active_profile`, sem chamada por linha
      and (p_state is null or p.state_code = p_state)
      and (p_municipality is null or p.municipality_code = p_municipality)
      and (p_district is null or p.district_code = p_district)
      and (p_unit is null or exists (
        select 1 from public.unit_members as m where m.profile_id = p.id and m.left_at is null and m.unit_id = p_unit
      ))
      and (not coalesce(p_no_team, false) or not exists (
        select 1
        from public.unit_members as m
        join public.units as u on u.id = m.unit_id
        join public.unit_types as t on t.id = u.type_id
        where m.profile_id = p.id and m.left_at is null and t.is_team
      ))
      and (p_after_common is null or p_after_id is null or h.common < p_after_common or (h.common = p_after_common and p.id > p_after_id))
    order by h.common desc, p.id
    limit page_size + 1
  )
  select
    p.id,
    p.display_name_enc,
    p.state_code::text,
    p.municipality_code,
    (
      select u.name
      from public.unit_members as m
      join public.units as u on u.id = m.unit_id
      join public.unit_types as t on t.id = u.type_id
      where m.profile_id = p.id and m.left_at is null and t.is_team
      limit 1
    ),
    g.common,
    array(select s.skill_id from public.profile_skills as s where s.profile_id = p.id order by s.skill_id)
  from page as g
  join public.profiles as p on p.id = g.id
  order by g.common desc, p.id;
end;
$$;

comment on function public.search_people_by_skills(uuid[], text, text, integer, integer, uuid, boolean, integer, integer, uuid, uuid[]) is
  'Busca de pessoas por habilidade (#23) e turma (#519): no banco, no escopo de quem chama, sem contato, paginada por cursor, 60 por hora, auditada.';

revoke execute on function public.search_people_by_skills(uuid[], text, text, integer, integer, uuid, boolean, integer, integer, uuid, uuid[]) from public, anon;
grant execute on function public.search_people_by_skills(uuid[], text, text, integer, integer, uuid, boolean, integer, integer, uuid, uuid[]) to authenticated;

-- ---------------------------------------------------------------------------------------
-- Candidatos da busca por nome
-- ---------------------------------------------------------------------------------------
drop function public.search_people_name_candidates(uuid[], text, text, integer, uuid, boolean);

create function public.search_people_name_candidates(
  p_skill_ids uuid[] default null,
  p_mode text default 'all',
  p_state text default null,
  p_municipality integer default null,
  p_unit uuid default null,
  p_no_team boolean default false,
  p_cohort uuid[] default null
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  ids uuid[];
  national boolean;
begin
  perform app.register_people_search('people_searched_by_name');
  ids := array(select distinct x from unnest(p_skill_ids) as x where x is not null);
  if cardinality(ids) > 5 or p_mode is null or p_mode not in ('all', 'any') then
    raise exception 'busca inválida' using errcode = 'invalid_parameter_value';
  end if;
  national := app.manages_root();

  return (
    select coalesce(jsonb_agg(jsonb_build_array(p.id, p.display_name_enc)), '[]'::jsonb)
    from public.profiles as p
    where p.access_status = 'active' and p.status = 'active'
      and (p_state is null or p.state_code = p_state)
      and (p_municipality is null or p.municipality_code = p_municipality)
      and (cardinality(ids) = 0 or p.id in (
        select ps.profile_id from public.profile_skills as ps
        where ps.skill_id = any (ids)
        group by ps.profile_id
        having p_mode = 'any' or count(*) = cardinality(ids)
      ))
      and (p_unit is null or exists (
        select 1 from public.unit_members as m where m.profile_id = p.id and m.left_at is null and m.unit_id = p_unit
      ))
      and (not coalesce(p_no_team, false) or not exists (
        select 1 from public.unit_members as m
        join public.units as u on u.id = m.unit_id
        join public.unit_types as t on t.id = u.type_id
        where m.profile_id = p.id and m.left_at is null and t.is_team
      ))
      and (p_cohort is null or p.id in (select c.id from unnest(p_cohort) as c(id)))
      and (national or p.id in (select app.visible_people()))
  );
end;
$$;

comment on function public.search_people_name_candidates(uuid[], text, text, integer, uuid, boolean, uuid[]) is
  'Candidatos da busca por nome (#420, turma na #519): (id, nome cifrado) do escopo do gestor; o servidor decifra e filtra. Auditada, 60 por hora.';

revoke execute on function public.search_people_name_candidates(uuid[], text, text, integer, uuid, boolean, uuid[]) from public, anon;
grant execute on function public.search_people_name_candidates(uuid[], text, text, integer, uuid, boolean, uuid[]) to authenticated;
