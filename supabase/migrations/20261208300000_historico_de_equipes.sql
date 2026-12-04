-- Histórico de equipes e porta-vozes (#69, ADR 0007 §1 e §2).
--
-- 1. `unit_members.left_reason`: por que o vínculo acabou, em CÓDIGO (nunca texto livre, nunca dado pessoal):
--    `moved` (foi para outra unidade: outra equipe, ou a do estado), `removed` (a coordenação tirou da equipe; a pessoa
--    volta à unidade do estado) e `unknown` (vínculos encerrados antes desta migration, ou fechados sem dizer o motivo).
--    Aberto ⇔ sem motivo. As funções que fecham vínculo dizem o motivo; um gatilho põe `unknown` em quem não diz.
-- 2. As funções que fecham vínculo (`add_team_members`, `remove_team_member`, `app.tg_join_state_unit`) e o "Baixar meus
--    dados" (`export_own_data`, que agora leva o motivo) são as definições vigentes, copiadas sem mudança além disso.
-- 3. `person_history(pessoa)`: as unidades da pessoa por período, para a COORDENAÇÃO (monitor ou gestor) com escopo sobre
--    alguma delas. Cada período fora do escopo de quem chama aparece só como "outra equipe": datas só com o dia, sem nome
--    da unidade, sem motivo e sem porta-voz. Assim, quem coordena uma equipe antiga não descobre para onde a pessoa foi, e quem
--    coordena a atual não vê de onde ela veio fora do seu escopo. O porta-voz, o coordenador de casa, o membro e a
--    própria pessoa (que tem o "Baixar meus dados") recebem 42501.
-- O ciclo do porta-voz é o período do papel `spokesperson` (`granted_at`/`revoked_at`), sem duração fixa (pergunta 62).

alter table public.unit_members
  add column left_reason text
    constraint unit_members_left_reason_check check (left_reason in ('moved', 'removed', 'unknown'));
update public.unit_members set left_reason = 'unknown' where left_at is not null;
alter table public.unit_members
  add constraint unit_members_left_reason_iff_closed check ((left_at is null) = (left_reason is null));
comment on column public.unit_members.left_reason is
  'Por que o vínculo acabou (#69): moved, removed ou unknown. Nulo enquanto aberto. Código, nunca texto livre.';

-- Quem fecha um vínculo sem dizer o motivo (operação, ou uma função antiga) fica com `unknown`; reabrir apaga o motivo.
create function app.tg_unit_members_left_reason()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if new.left_at is null then
    new.left_reason := null;
  elsif new.left_reason is null then
    new.left_reason := 'unknown';
  end if;
  return new;
end;
$$;
revoke execute on function app.tg_unit_members_left_reason() from public, anon, authenticated;
create trigger unit_members_left_reason
  before insert or update of left_at, left_reason on public.unit_members
  for each row execute function app.tg_unit_members_left_reason();

-- Vigentes, com o motivo (só a linha do update muda).
create or replace function public.add_team_members(p_team uuid, p_profiles uuid[], p_max integer default null)
returns table (profile_id uuid, added boolean)
language plpgsql
security definer
set search_path = ''
as $$
#variable_conflict use_column
declare
  caller uuid := (select auth.uid());
  pid uuid;
  current_unit uuid;
  open_count integer;
  cap integer := app.team_max_members();
begin
  if caller is null or p_team is null or not app.is_active_member() or not app.can_manage_unit(p_team) then
    raise exception 'sem permissão para mexer nesta equipe' using errcode = 'insufficient_privilege';
  end if;
  -- Trava a equipe ANTES de conferir se está ativa: sem isso, um `archive_team` concorrente passa entre a checagem e a trava.
  perform 1 from public.units as u where u.id = p_team for update;
  if not exists (
    select 1 from public.units as u join public.unit_types as t on t.id = u.type_id
    where u.id = p_team and t.is_team and u.status = 'active'
  ) then
    raise exception 'equipe inválida' using errcode = 'invalid_parameter_value';
  end if;
  if p_profiles is null or cardinality(p_profiles) > 200 or (p_max is not null and p_max < 1) then
    raise exception 'lista de pessoas inválida' using errcode = 'invalid_parameter_value';
  end if;

  for pid in select distinct x from unnest(p_profiles) as x where x is not null order by x loop
    profile_id := pid;
    added := false;
    perform 1 from public.profiles as p where p.id = pid for update;

    if pid <> caller and app.can_view_profile(pid) then
      current_unit := null;
      select m.unit_id into current_unit
      from public.unit_members as m
      where m.profile_id = pid and m.left_at is null;

      if current_unit = p_team then
        added := true;
      elsif current_unit is null or app.can_manage_unit(current_unit) then
        select count(*) into open_count from public.unit_members as m where m.unit_id = p_team and m.left_at is null;
        if open_count < least(coalesce(p_max, cap), cap) then
          update public.unit_members as m set left_at = now(), left_reason = 'moved' where m.profile_id = pid and m.left_at is null;
          insert into public.unit_members (unit_id, profile_id) values (p_team, pid);
          insert into public.audit_log (actor_id, event, target_id, from_unit_id, to_unit_id)
          values (caller, 'member_moved', pid, current_unit, p_team);
          added := true;
        end if;
      end if;
    end if;
    return next;
  end loop;
end;
$$;

create or replace function public.remove_team_member(p_team uuid, p_profile uuid)
returns boolean
language plpgsql
security definer
set search_path = ''
as $$
declare
  caller uuid := (select auth.uid());
  state_unit uuid;
begin
  if caller is null or p_team is null or p_profile is null or not app.is_active_member() or not app.can_manage_unit(p_team) then
    raise exception 'sem permissão para mexer nesta equipe' using errcode = 'insufficient_privilege';
  end if;
  perform 1 from public.units as u where u.id = p_team for update;
  if not exists (
    select 1 from public.units as u join public.unit_types as t on t.id = u.type_id
    where u.id = p_team and t.is_team and u.status = 'active'
  ) then
    raise exception 'equipe inválida' using errcode = 'invalid_parameter_value';
  end if;
  perform 1 from public.profiles as p where p.id = p_profile for update;
  if not exists (select 1 from public.unit_members as m where m.unit_id = p_team and m.profile_id = p_profile and m.left_at is null) then
    return false;
  end if;
  update public.unit_members as m set left_at = now(), left_reason = 'removed' where m.unit_id = p_team and m.profile_id = p_profile and m.left_at is null;
  select u.id into state_unit
  from public.profiles as p
  join public.units as u on u.state_code = p.state_code and u.status = 'active'
  where p.id = p_profile;
  if state_unit is not null then
    insert into public.unit_members (unit_id, profile_id) values (state_unit, p_profile);
  end if;
  insert into public.audit_log (actor_id, event, target_id, from_unit_id, to_unit_id)
  values (caller, 'member_moved', p_profile, p_team, state_unit);
  return true;
end;
$$;

create or replace function app.tg_join_state_unit()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  state_unit uuid;
  open_unit uuid;
  open_is_state boolean;
begin
  if new.state_code is null
     or (tg_op = 'UPDATE' and new.state_code is not distinct from old.state_code) then
    return null;
  end if;

  select u.id into state_unit
  from public.units as u
  where u.state_code = new.state_code and u.status = 'active';

  if state_unit is null then
    return null;
  end if;

  select m.unit_id, u.state_code is not null into open_unit, open_is_state
  from public.unit_members as m
  join public.units as u on u.id = m.unit_id
  where m.profile_id = new.id and m.left_at is null;

  if open_unit = state_unit or (open_unit is not null and not open_is_state) then
    return null;
  end if;

  if open_unit is not null then
    update public.unit_members
    set left_at = now(), left_reason = 'moved'
    where profile_id = new.id and left_at is null;
  end if;

  insert into public.unit_members (unit_id, profile_id) values (state_unit, new.id);
  return null;
end;
$$;

-- "Baixar meus dados": os vínculos levam o motivo.
create or replace function public.export_own_data()
returns jsonb
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  caller uuid := (select auth.uid());
  max_per_hour constant integer := 5;
begin
  if caller is null then
    raise exception 'sessão obrigatória' using errcode = 'insufficient_privilege';
  end if;

  perform pg_advisory_xact_lock(hashtextextended('export_own_data:' || caller::text, 0));
  if (
    select count(*) from public.audit_log as a
    where a.actor_id = caller
      and a.event = 'data_exported'
      and a.created_at > now() - interval '1 hour'
  ) >= max_per_hour then
    raise exception 'limite de exportações por hora atingido'
      using errcode = 'program_limit_exceeded';
  end if;

  insert into public.audit_log (actor_id, event, target_id)
  values (caller, 'data_exported', caller);

  return jsonb_build_object(
    'profile', (
      select jsonb_build_object(
        'display_name_enc', p.display_name_enc,
        'municipality_code', p.municipality_code,
        'municipality_name', m.name,
        'state_code', p.state_code,
        'district_code', p.district_code,
        'district_name', d.name,
        'neighborhood_enc', p.neighborhood_enc,
        'status', p.status,
        'access_status', p.access_status,
        'consent_version', p.consent_version,
        'consent_at', p.consent_at,
        'profile_completed_at', p.profile_completed_at,
        'created_at', p.created_at,
        'updated_at', p.updated_at
      )
      from public.profiles as p
      left join public.municipalities as m on m.code = p.municipality_code
      left join public.districts as d on d.code = p.district_code
      where p.id = caller
    ),
    'contact', (
      select jsonb_build_object(
        'whatsapp_enc', c.whatsapp_enc,
        'social_links_enc', c.social_links_enc,
        'updated_at', c.updated_at
      )
      from public.profile_contacts as c
      where c.profile_id = caller
    ),
    'profile_photo', (
      select jsonb_build_object('photo_enc', f.photo_enc, 'updated_at', f.updated_at)
      from public.profile_photos as f
      where f.profile_id = caller
    ),
    'background', (
      select jsonb_build_object(
        'education_level_enc', b.education_level_enc,
        'education_detail_enc', b.education_detail_enc,
        'occupation_enc', b.occupation_enc,
        'updated_at', b.updated_at
      )
      from public.profile_background as b
      where b.profile_id = caller
    ),
    'academy_years', coalesce((
      select jsonb_agg(jsonb_build_object(
        'year_enc', y.year_enc,
        'state', y.state,
        'declared_at', y.declared_at,
        'decided_at', y.decided_at
      ) order by y.declared_at, y.year_hmac)
      from public.profile_academy_years as y
      where y.profile_id = caller
    ), '[]'::jsonb),
    'memberships', coalesce((
      select jsonb_agg(jsonb_build_object(
        'unit_name', u.name,
        'unit_type', t.label,
        'member_role', um.member_role,
        'joined_at', um.joined_at,
        'left_at', um.left_at,
        'left_reason', um.left_reason
      ) order by um.joined_at, um.id)
      from public.unit_members as um
      join public.units as u on u.id = um.unit_id
      join public.unit_types as t on t.id = u.type_id
      where um.profile_id = caller
    ), '[]'::jsonb),
    'house_memberships', coalesce((
      select jsonb_agg(jsonb_build_object(
        'house_key', h.house_key,
        'join_method', h.join_method,
        'consent_version', h.consent_version,
        'joined_at', h.joined_at,
        'accepted_at', h.accepted_at,
        'left_at', h.left_at
      ) order by h.joined_at, h.id)
      from public.house_members as h
      where h.profile_id = caller
    ), '[]'::jsonb),
    'questionnaire_consents', coalesce((
      select jsonb_agg(jsonb_build_object(
        'term_version', q.term_version,
        'consented_at', q.consented_at
      ) order by q.consented_at, q.term_version)
      from public.questionnaire_consents as q
      where q.profile_id = caller
    ), '[]'::jsonb),
    'consent_acceptances', coalesce((
      select jsonb_agg(jsonb_build_object(
        'version', c.version,
        'accepted_at', c.accepted_at
      ) order by c.accepted_at, c.version)
      from public.consent_acceptances as c
      where c.user_id = caller
    ), '[]'::jsonb),
    'roles', coalesce((
      select jsonb_agg(jsonb_build_object(
        'role', r.role,
        'unit_name', u.name,
        'unit_type', t.label,
        'house_key', r.house_key,
        'granted_at', r.granted_at,
        'revoked_at', r.revoked_at
      ) order by r.granted_at, r.id)
      from public.role_assignments as r
      join public.units as u on u.id = r.unit_id
      join public.unit_types as t on t.id = u.type_id
      where r.profile_id = caller
    ), '[]'::jsonb),
    'questionnaire_result', (
      select jsonb_build_object(
        'house_key', r.house_key,
        'totem_enc', r.totem_enc,
        'totem_state', r.totem_state,
        'scores_enc', r.scores_enc,
        'answers_enc', r.answers_enc,
        'term_version', r.term_version,
        'source', r.source,
        'created_at', r.created_at
      )
      from public.questionnaire_results as r
      where r.profile_id = caller
    ),
    'house_analysis_requests', coalesce((
      select jsonb_agg(jsonb_build_object(
        'status', q.status,
        'resolution', q.resolution,
        'term_version', q.term_version,
        'kind', q.kind,
        'tied_axes', q.tied_axes,
        'answers_enc', q.answers_enc,
        'created_at', q.created_at,
        'resolved_at', q.resolved_at
      ) order by q.created_at, q.id)
      from public.house_analysis_requests as q
      where q.profile_id = caller
    ), '[]'::jsonb),
    'questionnaire_access_grants', coalesce((
      select jsonb_agg(jsonb_build_object(
        'unit_name', u.name,
        'unit_type', t.label,
        'granted_at', g.granted_at,
        'revoked_at', g.revoked_at
      ) order by g.granted_at, g.id)
      from public.questionnaire_data_grants as g
      join public.units as u on u.id = g.unit_id
      join public.unit_types as t on t.id = u.type_id
      where g.grantee_id = caller
    ), '[]'::jsonb),
    'skills', coalesce((
      select jsonb_agg(jsonb_build_object('name', s.name, 'category', s.category) order by s.name)
      from public.profile_skills as ps
      join public.skills as s on s.id = ps.skill_id
      where ps.profile_id = caller
    ), '[]'::jsonb),
    'skill_suggestions', coalesce((
      select jsonb_agg(jsonb_build_object(
        'name', q.name,
        'status', q.status,
        'created_at', q.created_at,
        'decided_at', q.decided_at
      ) order by q.created_at, q.id)
      from public.skill_suggestions as q
      where q.profile_id = caller
    ), '[]'::jsonb),
    'audit_events', coalesce((
      select jsonb_agg(jsonb_build_object(
        'event', a.event,
        'reason', a.reason,
        'term_version', a.term_version,
        'house_key', a.house_key,
        'created_at', a.created_at
      ) order by a.created_at, a.id)
      from public.audit_log as a
      where a.target_id = caller
         or (a.actor_id = caller and a.event in ('house_accepted', 'questionnaire_consented', 'consent_accepted'))
    ), '[]'::jsonb),
    'contact_views', coalesce((
      select jsonb_agg(jsonb_build_object(
        'viewer_id', a.actor_id,
        'viewer_name_enc', p.display_name_enc,
        'kind', a.reason,
        'viewed_at', a.created_at
      ) order by a.created_at, a.id)
      from public.audit_log as a
      left join public.profiles as p on p.id = a.actor_id
      where a.target_id = caller
        and a.event = 'contact_viewed'
    ), '[]'::jsonb),
    'badge_prefs', coalesce((
      select jsonb_agg(jsonb_build_object('badge_kind', b.badge_kind, 'position', b.position, 'shown', b.shown) order by b.position)
      from public.profile_badge_prefs as b
      where b.profile_id = caller
    ), '[]'::jsonb),
    'team_tasks', coalesce((
      select jsonb_agg(jsonb_build_object(
        'team', u.name, 'mission', t.title, 'title', k.title, 'description', k.description, 'due_on', k.due_on,
        'status', k.status, 'created_at', k.created_at, 'delivered_at', k.delivered_at, 'approved_at', k.approved_at
      ) order by k.created_at, k.id)
      from public.team_tasks as k
      join public.team_missions as t on t.id = k.mission_id
      join public.units as u on u.id = k.unit_id
      where k.assignee_id = caller
    ), '[]'::jsonb),
    'team_missions', coalesce((
      select jsonb_agg(jsonb_build_object(
        'team', u.name, 'title', t.title, 'description', t.description, 'due_on', t.due_on, 'status', t.status,
        'created_at', t.created_at, 'closed_at', t.closed_at
      ) order by t.created_at, t.id)
      from public.team_missions as t
      join public.units as u on u.id = t.unit_id
      where t.owner_id = caller
    ), '[]'::jsonb),
    'team_events', coalesce((
      select jsonb_agg(jsonb_build_object(
        'team', u.name, 'event', e.event, 'by_you', e.actor_id is not distinct from caller,
        'about_you', e.subject_id is not distinct from caller, 'old_due_on', e.old_due_on, 'new_due_on', e.new_due_on,
        'refusal_reason', case when e.subject_id = caller then e.refusal_reason end, 'created_at', e.created_at
      ) order by e.created_at, e.id)
      from public.team_task_events as e
      left join public.units as u on u.id = e.unit_id
      where e.actor_id = caller or e.subject_id = caller
    ), '[]'::jsonb),
    -- Medalhas recebidas (#34), inclusive as revogadas.
    'badges', coalesce((
      select jsonb_agg(jsonb_build_object(
        'name', b.name, 'unit', u.name, 'seq', a.seq, 'reason', a.reason, 'awarded_at', a.awarded_at,
        'revoked_at', a.revoked_at, 'revoked_reason', a.revoked_reason, 'shown', a.shown, 'position', a.position
      ) order by a.awarded_at, a.id)
      from public.profile_badges as a
      join public.badges as b on b.id = a.badge_id
      join public.units as u on u.id = b.scope_unit_id
      where a.profile_id = caller
    ), '[]'::jsonb),
    -- Medalhas que a pessoa concedeu: só o nome da medalha e a data, sem ids nem quem recebeu.
    'badges_granted', coalesce((
      select jsonb_agg(jsonb_build_object('name', b.name, 'awarded_at', a.awarded_at) order by a.awarded_at, a.id)
      from public.profile_badges as a
      join public.badges as b on b.id = a.badge_id
      where a.awarded_by = caller
    ), '[]'::jsonb)
  );
end;
$$;

create function public.person_history(p_person uuid)
returns table (joined_at timestamptz, left_at timestamptz, in_scope boolean, unit_name text, left_reason text, spokespersons jsonb)
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  caller uuid := (select auth.uid());
begin
  if caller is null or p_person is null or p_person = caller or not app.is_active_member() then
    raise exception 'sem permissão' using errcode = 'insufficient_privilege';
  end if;
  if not exists (
    select 1 from public.unit_members as m join public.units as u on u.id = m.unit_id
    where m.profile_id = p_person and app.has_scope_over(u.path, array['monitor', 'manager'])
  ) then
    raise exception 'sem permissão' using errcode = 'insufficient_privilege';
  end if;
  return query
  -- Fora do escopo, as datas vão só com o DIA (em Brasília): o instante exato do mesmo `now()` ligaria duas pessoas
  -- movidas juntas à mesma equipe nova (revisão do #516).
  select
    case when s.ok then m.joined_at else date_trunc('day', m.joined_at, 'America/Sao_Paulo') end,
    case when s.ok then m.left_at else date_trunc('day', m.left_at, 'America/Sao_Paulo') end,
    s.ok,
    case when s.ok then u.name end,
    case when s.ok then m.left_reason end,
    case when s.ok then coalesce((
      select jsonb_agg(jsonb_build_object('profile_id', r.profile_id, 'display_name_enc', p.display_name_enc) order by r.granted_at, r.id)
      from public.role_assignments as r
      join public.profiles as p on p.id = r.profile_id
      where r.unit_id = m.unit_id
        and r.role = 'spokesperson'
        and r.granted_at <= coalesce(m.left_at, now())
        and (r.revoked_at is null or r.revoked_at >= m.joined_at)
        and app.is_active_profile(r.profile_id)
    ), '[]'::jsonb) else '[]'::jsonb end
  from public.unit_members as m
  join public.units as u on u.id = m.unit_id
  cross join lateral (select app.has_scope_over(u.path, array['monitor', 'manager']) as ok) as s
  where m.profile_id = p_person
  order by m.joined_at, m.id;
end;
$$;

comment on function public.person_history(uuid) is
  'Histórico de unidades da pessoa (#69): só para monitor ou gestor com escopo sobre alguma delas; períodos fora do escopo de quem chama vêm sem nome, motivo e porta-voz.';
revoke execute on function public.person_history(uuid) from public, anon;
grant execute on function public.person_history(uuid) to authenticated;
