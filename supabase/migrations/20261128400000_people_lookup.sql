-- Busca de pessoas por nome e por e-mail na coordenação (#420, ADR 0003).
--
-- NOME: é cifrado, então o banco não compara nada. `search_people_name_candidates` aplica o escopo de quem busca e os
-- filtros de texto puro (habilidades, UF, município, equipe) e devolve só (id, nome cifrado); o servidor decifra e filtra
-- em memória. O termo NUNCA chega ao banco. Um jsonb (e não linhas) para o limite de linhas da API não cortar o escopo.
-- `people_cards` completa só a página exibida (até 50), no mesmo escopo.
--
-- E-MAIL (`auth.users`): só o endereço inteiro. Fora do escopo ou inexistente: a mesma resposta vazia.
--
-- Só gestor (os papéis da tela). Cada busca grava ator e tipo, nunca o termo nem o alvo; 60 por hora somando as duas.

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
  'people_searched_by_name', 'people_searched_by_email'
));

create function app.is_manager()
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select app.is_active_member() and exists (select 1 from app.my_scopes() as s where s.role = 'manager')
$$;

-- Confere o papel, trava por pessoa (duas buscas simultâneas não passam juntas do limite), conta e audita.
create function app.register_people_search(p_event text)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  caller uuid := (select auth.uid());
begin
  if caller is null or not app.is_manager() then
    raise exception 'sem permissão para buscar pessoas' using errcode = 'insufficient_privilege';
  end if;
  perform pg_advisory_xact_lock(hashtextextended('people_search:' || caller::text, 0));
  if (select count(*) from public.audit_log as a
      where a.actor_id = caller and a.event in ('people_searched_by_name', 'people_searched_by_email')
        and a.created_at > now() - interval '1 hour') >= 60 then
    raise exception 'limite de buscas por hora' using errcode = 'program_limit_exceeded';
  end if;
  insert into public.audit_log (actor_id, event) values (caller, p_event);
end;
$$;

revoke execute on function app.is_manager(), app.register_people_search(text) from public, anon, authenticated;

-- Quem a pessoa que chama pode ver, EM CONJUNTO: a mesma regra de `app.can_view_profile` (a própria; quem tem vínculo
-- aberto numa unidade do escopo; a casa que coordena dentro do território), sem chamar uma função por perfil — linha a
-- linha, o gestor de um estado grande levava mais de 20 s. Um pgTAP compara os dois conjuntos: mudou lá, mude aqui.
create function app.visible_people()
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
$$;

revoke execute on function app.visible_people() from public, anon, authenticated;

create function public.search_people_name_candidates(
  p_skill_ids uuid[] default null,
  p_mode text default 'all',
  p_state text default null,
  p_municipality integer default null,
  p_unit uuid default null,
  p_no_team boolean default false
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
      and (national or p.id in (select app.visible_people()))
  );
end;
$$;

comment on function public.search_people_name_candidates(uuid[], text, text, integer, uuid, boolean) is
  'Candidatos da busca por nome (#420): (id, nome cifrado) do escopo do gestor; o servidor decifra e filtra. Auditada, 60 por hora.';

-- Os dados de lista de pessoas já escolhidas, no escopo de quem chama. Interna: usada pelas duas funções abaixo.
create function app.people_cards(p_ids uuid[])
returns table (profile_id uuid, display_name_enc text, state_code text, municipality_code integer, team_name text, skill_ids uuid[])
language sql
stable
security definer
set search_path = ''
as $$
  select
    p.id,
    p.display_name_enc,
    p.state_code::text,
    p.municipality_code,
    team.name,
    array(select s.skill_id from public.profile_skills as s where s.profile_id = p.id order by s.skill_id)
  from public.profiles as p
  left join lateral (
    select u.name
    from public.unit_members as m
    join public.units as u on u.id = m.unit_id
    join public.unit_types as t on t.id = u.type_id
    where m.profile_id = p.id and m.left_at is null and t.is_team
    limit 1
  ) as team on true
  where p.id = any (p_ids)
    and app.is_active_profile(p.id)
    and (app.manages_root() or app.can_view_profile(p.id))
$$;

revoke execute on function app.people_cards(uuid[]) from public, anon, authenticated;

create function public.people_cards(p_ids uuid[])
returns table (profile_id uuid, display_name_enc text, state_code text, municipality_code integer, team_name text, skill_ids uuid[])
language plpgsql
security definer
set search_path = ''
as $$
#variable_conflict use_column
begin
  if not app.is_manager() then
    raise exception 'sem permissão para buscar pessoas' using errcode = 'insufficient_privilege';
  end if;
  if p_ids is null or cardinality(p_ids) > 50 then
    raise exception 'lista de pessoas inválida' using errcode = 'invalid_parameter_value';
  end if;
  return query select * from app.people_cards(p_ids);
end;
$$;

comment on function public.people_cards(uuid[]) is 'Cartões da página da busca por nome (#420): só gestor, só o escopo, até 50, sem contato.';

create function public.find_person_by_email(p_email text)
returns table (profile_id uuid, display_name_enc text, state_code text, municipality_code integer, team_name text, skill_ids uuid[])
language plpgsql
security definer
set search_path = ''
as $$
#variable_conflict use_column
begin
  perform app.register_people_search('people_searched_by_email');
  return query
    select * from app.people_cards(array(
      -- Igualdade, nunca padrão: o GoTrue guarda o e-mail em minúsculas. `is_sso_user` usa o índice parcial dele.
      select u.id from auth.users as u where u.email = lower(btrim(p_email)) and u.is_sso_user = false
    ));
end;
$$;

comment on function public.find_person_by_email(text) is
  'Pessoa pelo e-mail inteiro, só no escopo do gestor; fora dele e inexistente dão o mesmo vazio (#420). Auditada sem o termo.';

revoke execute on function
  public.search_people_name_candidates(uuid[], text, text, integer, uuid, boolean),
  public.people_cards(uuid[]),
  public.find_person_by_email(text)
from public, anon;
grant execute on function
  public.search_people_name_candidates(uuid[], text, text, integer, uuid, boolean),
  public.people_cards(uuid[]),
  public.find_person_by_email(text)
to authenticated;
