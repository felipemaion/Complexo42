-- Medalhas (#34, ADR 0006 §8 e ADR 0007 §3): o catálogo (`badges`) e quem recebeu (`profile_badges`).
-- Sem escrita direta: só `create_badge`, `grant_badge` e `revoke_badge`. Quem pode está numa função só,
-- `app.can_manage_badges`. Nesta fatia só há medalha manual; as automáticas e especiais são de outras issues.
-- O audit guarda quem e quando, nunca nome, descrição ou justificativa.

-- ---------------------------------------------------------------------------------------
-- 1. Tabelas
-- ---------------------------------------------------------------------------------------
create table public.badges (
  id uuid primary key default gen_random_uuid(),
  scope_unit_id uuid not null references public.units (id) on delete restrict,
  created_by uuid references public.profiles (id) on delete set null,
  name text not null check (char_length(name) between 2 and 60 and name !~ '[<>]'),
  description text not null default '' check (char_length(description) <= 300 and description !~ '[<>]'),
  icon text not null default 'estrela'
    check (icon in ('estrela', 'trofeu', 'fogo', 'livro', 'megafone', 'camera', 'coracao', 'escudo')),
  rule_type text not null default 'manual' check (rule_type in (
    'manual', 'event', 'worked_with', 'milestone', 'attendance', 'mission_completed', 'team_mission_completed',
    'points_threshold'
  )),
  -- Último número de ordem dado ("você é o N-ésimo"). Só cresce: excluir uma conta não libera o número.
  last_seq integer not null default 0 check (last_seq >= 0),
  created_at timestamptz not null default now()
);

comment on table public.badges is
  'Catálogo de medalhas (#34). Nome e descrição são públicos entre os membros e não levam dado pessoal. Só `create_badge` escreve.';

create unique index badges_name_per_unit on public.badges (scope_unit_id, lower(name));
create index badges_created_by_idx on public.badges (created_by);

create table public.profile_badges (
  id uuid primary key default gen_random_uuid(),
  profile_id uuid not null references public.profiles (id) on delete cascade,
  badge_id uuid not null references public.badges (id) on delete restrict,
  seq integer not null check (seq > 0),
  awarded_at timestamptz not null default now(),
  awarded_by uuid references public.profiles (id) on delete set null,
  reason text not null check (char_length(reason) between 3 and 300 and reason !~ '[<>]'),
  revoked_at timestamptz,
  revoked_by uuid references public.profiles (id) on delete set null,
  revoked_reason text check (char_length(revoked_reason) between 3 and 300 and revoked_reason !~ '[<>]'),
  constraint profile_badges_revocation_complete check ((revoked_at is null) = (revoked_reason is null)),
  constraint profile_badges_seq_per_badge unique (badge_id, seq)
);

comment on table public.profile_badges is
  'Medalhas concedidas (#34). `reason` é texto livre e público: não leva dado pessoal. Revogar não apaga. Só `grant_badge` e `revoke_badge` escrevem.';

create unique index profile_badges_one_active on public.profile_badges (profile_id, badge_id) where revoked_at is null;
create index profile_badges_profile_idx on public.profile_badges (profile_id);
create index profile_badges_awarded_by_idx on public.profile_badges (awarded_by);
create index profile_badges_revoked_by_idx on public.profile_badges (revoked_by);

-- ---------------------------------------------------------------------------------------
-- 2. Quem pode criar, conceder, revogar e ver as concedidas
-- ---------------------------------------------------------------------------------------
-- A regra mora SÓ em `app.my_badge_units`. Hoje: monitor ou gestor com escopo sobre a unidade da medalha. Líder
-- de equipe e coordenação de casa ficam fora até decisão (para incluir o líder, no `where`: `or app.is_team_lead(u.id)`).
create or replace function app.my_badge_units()
returns setof uuid
language sql
stable
security definer
set search_path = ''
as $$
  select u.id from public.units as u where app.has_scope_over(u.path, array['monitor', 'manager']);
$$;

create or replace function app.can_manage_badges(p_unit uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (select 1 from app.my_badge_units() as mine(id) where mine.id = p_unit);
$$;

comment on function app.my_badge_units() is
  'Unidades cujas medalhas quem chama cria, concede, revoga e vê (#34): monitor ou gestor com escopo sobre elas.';
comment on function app.can_manage_badges(uuid) is
  'A unidade está em app.my_badge_units().';

revoke execute on function app.my_badge_units(), app.can_manage_badges(uuid) from public, anon;
grant execute on function app.my_badge_units(), app.can_manage_badges(uuid) to authenticated;

-- Membro de verdade (ADR 0017), agora para qualquer pessoa: quem recebe medalha precisa passar pelo mesmo predicado de
-- quem usa a plataforma, para nada público nascer sobre quem ainda está na /espera.
create or replace function app.is_member_profile(target uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select app.is_active_profile(target)
    and exists (
      select 1 from public.profiles as p
      where p.id = target and p.profile_completed_at is not null
    )
    and exists (
      select 1 from public.consent_acceptances as c
      where c.user_id = target and c.version = app.current_consent_version()
    )
    and exists (
      select 1 from public.house_members as h
      where h.profile_id = target and h.left_at is null and h.accepted_at is not null
    );
$$;

comment on function app.is_member_profile(uuid) is
  'Membro de verdade: liberado, com o termo vigente aceito, o perfil completo e a casa aceita (ADR 0008 §1, ADR 0017).';

revoke execute on function app.is_member_profile(uuid) from public, anon, authenticated;

create or replace function app.is_active_member()
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select app.is_member_profile((select auth.uid()));
$$;

-- ---------------------------------------------------------------------------------------
-- 3. Leitura
-- ---------------------------------------------------------------------------------------
alter table public.badges enable row level security;
alter table public.profile_badges enable row level security;

create policy badges_select on public.badges
  for select to authenticated
  using ((select app.is_active_member()));

create policy profile_badges_select on public.profile_badges
  for select to authenticated
  using (
    (select app.is_active_member())
    and (
      profile_id = (select auth.uid())
      -- O conjunto é calculado uma vez por consulta, não por linha.
      or badge_id in (select b.id from public.badges as b where b.scope_unit_id in (select app.my_badge_units()))
    )
  );

revoke all on public.badges from public, anon, authenticated;
revoke all on public.profile_badges from public, anon, authenticated;
grant select (id, scope_unit_id, name, description, icon, rule_type, created_at) on public.badges to authenticated;
grant select (id, profile_id, badge_id, seq, awarded_at, reason, revoked_at, revoked_reason)
  on public.profile_badges to authenticated;

-- ---------------------------------------------------------------------------------------
-- 4. Auditoria
-- ---------------------------------------------------------------------------------------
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
  'badge_created'
));

-- ---------------------------------------------------------------------------------------
-- 5. Escrita
-- ---------------------------------------------------------------------------------------
create or replace function public.create_badge(p_unit uuid, p_name text, p_description text default '', p_icon text default 'estrela')
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  caller uuid := (select auth.uid());
  name_clean text := btrim(p_name);
  description_clean text := coalesce(btrim(p_description), '');
  new_id uuid;
begin
  -- Unidade que não existe e unidade fora do escopo respondem igual: não revela a árvore.
  if caller is null
     or not exists (select 1 from public.units as u where u.id = p_unit and u.status = 'active')
     or not app.can_manage_badges(p_unit) then
    raise exception 'sem permissão para criar medalha nesta unidade' using errcode = 'insufficient_privilege';
  end if;
  if name_clean is null or char_length(name_clean) not between 2 and 60 or name_clean ~ '[<>]'
     or char_length(description_clean) > 300 or description_clean ~ '[<>]'
     or p_icon is null or p_icon not in ('estrela', 'trofeu', 'fogo', 'livro', 'megafone', 'camera', 'coracao', 'escudo') then
    raise exception 'nome, descrição ou ícone inválido' using errcode = 'invalid_parameter_value';
  end if;
  insert into public.badges (scope_unit_id, created_by, name, description, icon)
  values (p_unit, caller, name_clean, description_clean, p_icon)
  returning id into new_id;
  insert into public.audit_log (actor_id, event) values (caller, 'badge_created');
  return new_id;
end;
$$;

create or replace function public.grant_badge(p_badge uuid, p_profile uuid, p_reason text)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  caller uuid := (select auth.uid());
  badge public.badges%rowtype;
  scope_path extensions.ltree;
  scope_is_root boolean;
  scope_active boolean;
  reason_clean text := btrim(p_reason);
  new_id uuid;
begin
  -- A trava na linha da medalha serializa o número de ordem.
  select b.* into badge from public.badges as b where b.id = p_badge for update;
  if caller is null or badge.id is null or not app.can_manage_badges(badge.scope_unit_id) then
    raise exception 'sem permissão para conceder esta medalha' using errcode = 'insufficient_privilege';
  end if;
  -- Ninguém concede a si, e quem criou não recebe a própria medalha (ADR 0007 §3).
  if p_profile = caller or p_profile is not distinct from badge.created_by then
    raise exception 'ninguém cria nem concede medalha para si' using errcode = 'insufficient_privilege';
  end if;
  if reason_clean is null or char_length(reason_clean) not between 3 and 300 or reason_clean ~ '[<>]' then
    raise exception 'justificativa inválida: de 3 a 300 caracteres, sem HTML' using errcode = 'invalid_parameter_value';
  end if;
  select u.path, u.parent_id is null, u.status = 'active' into scope_path, scope_is_root, scope_active
  from public.units as u where u.id = badge.scope_unit_id;
  if not scope_active then
    raise exception 'a unidade desta medalha está arquivada' using errcode = 'invalid_parameter_value';
  end if;
  -- Quem recebe é membro de verdade (não está na /espera) e, se a medalha não é nacional, tem vínculo aberto na
  -- unidade dela ou abaixo.
  if not app.is_member_profile(p_profile) or not (
    scope_is_root or exists (
      select 1 from public.unit_members as m join public.units as u on u.id = m.unit_id
      where m.profile_id = p_profile and m.left_at is null and u.path operator(extensions.<@) scope_path
    )
  ) then
    raise exception 'esta pessoa não pode receber esta medalha' using errcode = 'invalid_parameter_value';
  end if;
  if exists (select 1 from public.profile_badges as a where a.profile_id = p_profile and a.badge_id = p_badge and a.revoked_at is null) then
    raise exception 'a pessoa já tem esta medalha' using errcode = 'unique_violation';
  end if;
  update public.badges set last_seq = last_seq + 1 where id = p_badge returning last_seq into badge.last_seq;
  insert into public.profile_badges (profile_id, badge_id, seq, awarded_by, reason)
  values (p_profile, p_badge, badge.last_seq, caller, reason_clean)
  returning id into new_id;
  insert into public.audit_log (actor_id, event, target_id) values (caller, 'badge_granted', p_profile);
  return new_id;
end;
$$;

-- Idempotente: revogar de novo não muda o motivo nem grava outro registro.
create or replace function public.revoke_badge(p_award uuid, p_reason text)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  caller uuid := (select auth.uid());
  holder uuid;
  unit uuid;
  was_revoked timestamptz;
  reason_clean text := btrim(p_reason);
begin
  select a.profile_id, b.scope_unit_id, a.revoked_at into holder, unit, was_revoked
  from public.profile_badges as a join public.badges as b on b.id = a.badge_id
  where a.id = p_award
  for update of a;
  if caller is null or holder is null or holder = caller or not app.can_manage_badges(unit) then
    raise exception 'sem permissão para revogar esta medalha' using errcode = 'insufficient_privilege';
  end if;
  if reason_clean is null or char_length(reason_clean) not between 3 and 300 or reason_clean ~ '[<>]' then
    raise exception 'motivo inválido: de 3 a 300 caracteres, sem HTML' using errcode = 'invalid_parameter_value';
  end if;
  if was_revoked is null then
    update public.profile_badges set revoked_at = now(), revoked_by = caller, revoked_reason = reason_clean where id = p_award;
    insert into public.audit_log (actor_id, event, target_id) values (caller, 'badge_revoked', holder);
  end if;
end;
$$;

comment on function public.create_badge(uuid, text, text, text) is
  'Cria uma medalha manual na unidade (quem: app.can_manage_badges); grava badge_created sem o texto (#34).';
comment on function public.grant_badge(uuid, uuid, text) is
  'Concede a medalha com justificativa pública; nunca a si nem a quem a criou; grava badge_granted (#34).';
comment on function public.revoke_badge(uuid, text) is
  'Revoga com motivo, sem apagar o histórico; grava badge_revoked (#34).';

revoke execute on function public.create_badge(uuid, text, text, text) from public, anon;
revoke execute on function public.grant_badge(uuid, uuid, text) from public, anon;
revoke execute on function public.revoke_badge(uuid, text) from public, anon;
grant execute on function public.create_badge(uuid, text, text, text) to authenticated;
grant execute on function public.grant_badge(uuid, uuid, text) to authenticated;
grant execute on function public.revoke_badge(uuid, text) to authenticated;

-- ---------------------------------------------------------------------------------------
-- 6. "Baixar meus dados" passa a incluir as medalhas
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
        'revoked_at', a.revoked_at, 'revoked_reason', a.revoked_reason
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

