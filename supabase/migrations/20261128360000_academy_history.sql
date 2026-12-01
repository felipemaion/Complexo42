-- Participação anterior no programa (issue #397), decidida ANO A ANO.
--
-- 1. `public.profile_background` ganha a declaração: UMA lista cifrada (`academy_years_enc`, AAD
--    `profile_background.academy_years_enc.<profile_id>`) com cada ano e a situação dele (pendente, aprovado ou recusado), e UM
--    resumo em claro (`academy_has_pending`), só para a fila filtrar. Quem revela os anos continua cifrado; o resumo diz apenas
--    "há algum ano esperando decisão". Lista e resumo nascem juntos e somem juntos (o "não" limpa).
-- 2. O banco não decifra, então quem monta a lista nova é o servidor (a pessoa ao declarar, a coordenação nacional ao decidir),
--    e o banco só grava se o valor anterior (`expected`) ainda é o gravado: alteração ou decisão no meio dá `P0002`
--    (no servidor: `not_pending` ou "tente de novo"). Ninguém escreve as colunas direto (o dono só tem privilégio nas colunas de
--    formação e atividade); quem escreve é `set_my_academy` (a própria pessoa) e `decide_academy` (só a coordenação nacional).
-- 3. `list_academy_pending()`: a fila nacional, de quem tem ano pendente (nome e lista ainda cifrados; o servidor decifra).
-- 4. Auditoria: `academy_approved` e `academy_refused`, uma por decisão, com quem decidiu e o perfil (`target_id`), SEM o ano
--    (o padrão do projeto é não copiar o dado pessoal para o rastro; o ano mora só na lista cifrada).
-- 5. `export_own_data()` leva a lista cifrada e o resumo. A exclusão da conta já apaga a linha (cascata).

alter table public.profile_background
  add column academy_years_enc text
    constraint profile_background_academy_years_enc_format
    check (academy_years_enc is null or app.is_encrypted_value(academy_years_enc, 4096)),
  add column academy_has_pending boolean,
  add column academy_declared_at timestamptz,
  add constraint profile_background_academy_together
    check ((academy_years_enc is null) = (academy_has_pending is null));

comment on column public.profile_background.academy_years_enc is
  'Lista cifrada dos anos de participação anterior, cada um com a situação (#397). Só `set_my_academy` e `decide_academy` gravam.';
comment on column public.profile_background.academy_has_pending is
  'Resumo em claro: há ano pendente? Só a fila usa; a lista cifrada é a que vale (#397).';

create index profile_background_academy_pending_idx on public.profile_background (academy_declared_at, profile_id)
  where academy_has_pending;

-- O dono não ganha privilégio nenhum nas colunas novas: os grants de `20261128093000_profile_background.sql` listam colunas.

-- ---------------------------------------------------------------------------------------
-- Auditoria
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
  'academy_approved', 'academy_refused'
));

-- ---------------------------------------------------------------------------------------
-- Declarar (a própria pessoa)
-- ---------------------------------------------------------------------------------------
-- `p_years_enc` nulo = "não" (limpa). `p_expected_enc` é o valor que o servidor leu: se mudou no meio (alguém decidiu), recusa.
create or replace function public.set_my_academy(p_years_enc text, p_has_pending boolean, p_expected_enc text default null)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  caller uuid := (select auth.uid());
  current_enc text;
begin
  if caller is null or not app.can_edit_profile(caller) then
    raise exception 'sem permissão para alterar este perfil' using errcode = 'insufficient_privilege';
  end if;
  if p_years_enc is not null and (p_has_pending is null or not app.is_encrypted_value(p_years_enc, 4096)) then
    raise exception 'valor inválido' using errcode = 'invalid_parameter_value';
  end if;

  select b.academy_years_enc into current_enc from public.profile_background as b where b.profile_id = caller for update;
  if current_enc is distinct from p_expected_enc then
    raise exception 'a declaração mudou; leia de novo' using errcode = 'no_data_found';
  end if;

  if p_years_enc is null then
    update public.profile_background
    set academy_years_enc = null, academy_has_pending = null, academy_declared_at = null
    where profile_id = caller;
  else
    insert into public.profile_background (profile_id, academy_years_enc, academy_has_pending, academy_declared_at)
    values (caller, p_years_enc, p_has_pending, now())
    on conflict (profile_id) do update
      set academy_years_enc = excluded.academy_years_enc,
          academy_has_pending = excluded.academy_has_pending,
          academy_declared_at = case when excluded.academy_has_pending then now() else public.profile_background.academy_declared_at end;
  end if;
end;
$$;

comment on function public.set_my_academy(text, boolean, text) is
  'A própria pessoa grava (lista cifrada e resumo) ou limpa (nulo) a participação anterior; só se o valor anterior ainda é o gravado (#397).';

revoke execute on function public.set_my_academy(text, boolean, text) from public, anon;
grant execute on function public.set_my_academy(text, boolean, text) to authenticated;

-- ---------------------------------------------------------------------------------------
-- A fila e a decisão por ano (coordenação nacional)
-- ---------------------------------------------------------------------------------------
create or replace function public.list_academy_pending()
returns table (profile_id uuid, display_name_enc text, years_enc text, declared_at timestamptz)
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
  if (select auth.uid()) is null or not app.manages_root() then
    raise exception 'só a coordenação nacional vê a fila' using errcode = 'insufficient_privilege';
  end if;
  return query
    select b.profile_id, p.display_name_enc, b.academy_years_enc, b.academy_declared_at
    from public.profile_background as b
    join public.profiles as p on p.id = b.profile_id
    where b.academy_has_pending and p.access_status = 'active' and p.status = 'active'
    order by b.academy_declared_at, b.profile_id
    limit 100;
end;
$$;

comment on function public.list_academy_pending() is
  'Fila da coordenação nacional: perfis ativos com ano pendente, os mais antigos primeiro; nome e lista ainda cifrados (#397).';

revoke execute on function public.list_academy_pending() from public, anon;
grant execute on function public.list_academy_pending() to authenticated;

-- Decide UM ano: o servidor lê a lista, muda a situação desse ano e manda a lista nova com o valor anterior. Se o valor anterior
-- já não é o gravado (a pessoa alterou, ou outra decisão entrou), nada muda (`P0002`). `p_approve` só nomeia o evento do audit.
create or replace function public.decide_academy(
  p_profile uuid, p_expected_enc text, p_new_enc text, p_has_pending boolean, p_approve boolean
)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  caller uuid := (select auth.uid());
begin
  if caller is null or not app.manages_root() then
    raise exception 'só a coordenação nacional decide' using errcode = 'insufficient_privilege';
  end if;
  if p_profile is null or p_expected_enc is null or p_has_pending is null or p_approve is null
     or p_new_enc is null or not app.is_encrypted_value(p_new_enc, 4096) then
    raise exception 'decisão inválida' using errcode = 'invalid_parameter_value';
  end if;

  update public.profile_background
  set academy_years_enc = p_new_enc, academy_has_pending = p_has_pending
  where profile_id = p_profile and academy_years_enc = p_expected_enc and academy_has_pending;
  if not found then
    raise exception 'declaração não encontrada, alterada ou já decidida' using errcode = 'no_data_found';
  end if;

  insert into public.audit_log (actor_id, event, target_id)
  values (caller, case when p_approve then 'academy_approved' else 'academy_refused' end, p_profile);
end;
$$;

comment on function public.decide_academy(uuid, text, text, boolean, boolean) is
  'A coordenação nacional decide um ano pendente (o servidor monta a lista nova); só se o valor anterior ainda é o gravado; audita quem, o perfil e o resultado, sem o ano (#397).';

revoke execute on function public.decide_academy(uuid, text, text, boolean, boolean) from public, anon;
grant execute on function public.decide_academy(uuid, text, text, boolean, boolean) to authenticated;

-- ---------------------------------------------------------------------------------------
-- export_own_data: a lista (ainda cifrada) e o resumo vão junto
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
        'academy_years_enc', b.academy_years_enc,
        'academy_has_pending', b.academy_has_pending,
        'updated_at', b.updated_at
      )
      from public.profile_background as b
      where b.profile_id = caller
    ),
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
    ), '[]'::jsonb)
  );
end;
$$;
