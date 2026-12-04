-- Medalhas no perfil (#37, ADR 0007 §3: "medalhas são visíveis"). A medalha nasce visível e o dono escolhe quais
-- mostra e em que ordem. A RLS de `profile_badges` não muda: o perfil de outra pessoa é lido por função, com a mesma
-- porta do `public_profile`. Ocultar vale para o perfil; a coordenação da unidade da medalha continua vendo a concessão.

alter table public.profile_badges
  add column shown boolean not null default true,
  add column position smallint check (position between 1 and 999);

comment on column public.profile_badges.shown is 'O dono mostra a medalha no perfil (#37). Sem grant de select: só pelas funções.';
comment on column public.profile_badges.position is 'Ordem escolhida pelo dono; nula = no fim, as mais novas primeiro (#37).';

-- As próprias medalhas ativas, com a escolha, na ordem do perfil.
create function public.my_badges()
returns table (award_id uuid, name text, description text, icon text, unit_name text, seq integer, awarded_at timestamptz, reason text, shown boolean)
language sql
stable
security definer
set search_path = ''
as $$
  select a.id, b.name, b.description, b.icon, u.name, a.seq, a.awarded_at, a.reason, a.shown
  from public.profile_badges as a
  join public.badges as b on b.id = a.badge_id
  join public.units as u on u.id = b.scope_unit_id
  where a.profile_id = (select auth.uid())
    and a.revoked_at is null
    and app.is_active_member()
  order by a.position nulls last, a.awarded_at desc, a.id
$$;

-- As medalhas que o perfil de uma pessoa mostra. Mesma porta do `public_profile`: zero linhas para "não existe",
-- "inativo" e "sem permissão". Nunca devolve revogada, oculta, motivo de revogação nem quem concedeu.
create function public.public_profile_badges(p_id uuid)
returns table (award_id uuid, name text, description text, icon text, unit_name text, seq integer, awarded_at timestamptz, reason text)
language sql
stable
security definer
set search_path = ''
as $$
  select a.id, b.name, b.description, b.icon, u.name, a.seq, a.awarded_at, a.reason
  from public.profile_badges as a
  join public.badges as b on b.id = a.badge_id
  join public.units as u on u.id = b.scope_unit_id
  where a.profile_id = p_id
    and a.revoked_at is null
    and a.shown
    and (select auth.uid()) is not null
    and app.is_active_member()
    and app.is_active_profile(p_id)
  order by a.position nulls last, a.awarded_at desc, a.id
$$;

-- A escolha do dono: `p_awards` na ordem desejada e `p_shown` do mesmo tamanho. Medalha própria que ficou de fora
-- (concedida depois de a tela abrir) mantém a visibilidade e vai para o fim. Id que não é de uma medalha ativa de quem
-- chama: 22023.
create function public.set_my_award_prefs(p_awards uuid[], p_shown boolean[])
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  caller uuid := (select auth.uid());
  n integer := coalesce(cardinality(p_awards), 0);
begin
  if caller is null or not app.is_active_member() then
    raise exception 'só quem está ativo escolhe as medalhas' using errcode = 'insufficient_privilege';
  end if;
  if n <> coalesce(cardinality(p_shown), 0)
     or n > 999
     or exists (select 1 from unnest(p_shown) as s where s is null)
     or (select count(distinct k) from unnest(p_awards) as k) <> n
     or (select count(*) from public.profile_badges as a where a.profile_id = caller and a.revoked_at is null and a.id = any (p_awards)) <> n then
    raise exception 'medalhas inválidas' using errcode = 'invalid_parameter_value';
  end if;

  perform 1 from public.profiles as p where p.id = caller for update;

  update public.profile_badges set position = null where profile_id = caller;
  update public.profile_badges as a
  set shown = t.s, position = t.ord::smallint
  from unnest(p_awards, p_shown) with ordinality as t(k, s, ord)
  where a.id = t.k and a.profile_id = caller;
end;
$$;

comment on function public.my_badges() is 'Medalhas ativas de quem chama, com a escolha de mostrar, na ordem do perfil (#37).';
comment on function public.public_profile_badges(uuid) is
  'Medalhas que o perfil de uma pessoa ativa mostra a um membro ativo (#37); zero linhas em qualquer outro caso.';
comment on function public.set_my_award_prefs(uuid[], boolean[]) is 'Quais medalhas quem chama mostra no perfil e em que ordem (#37).';

revoke execute on function public.my_badges() from public, anon;
revoke execute on function public.public_profile_badges(uuid) from public, anon;
revoke execute on function public.set_my_award_prefs(uuid[], boolean[]) from public, anon;
grant execute on function public.my_badges() to authenticated;
grant execute on function public.public_profile_badges(uuid) to authenticated;
grant execute on function public.set_my_award_prefs(uuid[], boolean[]) to authenticated;

-- ---------------------------------------------------------------------------------------
-- "Baixar meus dados": cada medalha recebida passa a dizer se aparece no perfil e em que posição.
-- ---------------------------------------------------------------------------------------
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
        'left_at', um.left_at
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
