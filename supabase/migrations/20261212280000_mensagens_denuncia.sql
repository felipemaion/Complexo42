-- Mensagens diretas (ADR 0023), parte 1: denúncia de mensagem e de conversa, abertura pela coordenação (falha fechado,
-- sempre auditada) e o que o denunciado não pode ver. A denúncia entra na fila de "Reportar problema" (#604).

-- ---------------------------------------------------------------------------------------
-- 1. A fila: o relato de uma denúncia leva contra quem é, e essa pessoa não o vê (nem se for tech_admin)
-- ---------------------------------------------------------------------------------------
-- No próprio relato, e não só em `message_reports`: a denúncia expira e o relato continua.
alter table public.problem_reports add column about_id uuid references public.profiles (id) on delete set null;
create index problem_reports_about_idx on public.problem_reports (about_id) where about_id is not null;
-- Contra quem é não sai pela API, nem para quem lê a fila: a leitura passa a ser por coluna, sem esta.
revoke select on public.problem_reports from authenticated;
grant select (id, reporter_id, route, message, status, created_at, handled_at, handled_by)
  on public.problem_reports to authenticated;

drop policy problem_reports_select_triage on public.problem_reports;
drop policy problem_reports_update_triage on public.problem_reports;
create policy problem_reports_select_triage on public.problem_reports for select to authenticated
  using ((select app.can_read_problem_reports()) and about_id is distinct from (select auth.uid()));
create policy problem_reports_update_triage on public.problem_reports for update to authenticated
  using ((select app.can_read_problem_reports()) and about_id is distinct from (select auth.uid()))
  with check ((select app.can_read_problem_reports()) and about_id is distinct from (select auth.uid()));

create or replace function public.problem_report_queue(
  p_status text default null,
  p_since timestamptz default null,
  p_after_handled boolean default null,
  p_after_created timestamptz default null,
  p_after_id uuid default null,
  p_limit integer default 200
)
returns table (id uuid, reporter_id uuid, display_name_enc text, route text, message text, status text, created_at timestamptz)
language plpgsql
stable
security definer
set search_path = ''
as $$
#variable_conflict use_column
begin
  if not app.can_read_problem_reports() then
    raise exception 'sem permissão' using errcode = 'insufficient_privilege';
  end if;
  if p_status not in ('new', 'handled') then
    raise exception 'estado desconhecido' using errcode = 'invalid_parameter_value';
  end if;
  return query
    select r.id, r.reporter_id, p.display_name_enc, r.route, r.message, r.status, r.created_at
    from public.problem_reports as r
    join public.profiles as p on p.id = r.reporter_id
    where r.about_id is distinct from (select auth.uid())
      and (p_status is null or (r.status = 'handled') = (p_status = 'handled'))
      and (p_since is null or r.created_at >= p_since)
      -- Depois do último da página anterior (o cursor só vale completo).
      and (p_after_handled is null or p_after_created is null or p_after_id is null
        or (r.status = 'handled') > p_after_handled
        or ((r.status = 'handled') = p_after_handled and (r.created_at, r.id) < (p_after_created, p_after_id)))
    order by (r.status = 'handled'), r.created_at desc, r.id desc
    limit least(greatest(coalesce(p_limit, 200), 1), 200);
end;
$$;

-- ---------------------------------------------------------------------------------------
-- 2. Denunciar
-- ---------------------------------------------------------------------------------------
-- O relato leva o motivo, nunca o texto da mensagem. O limite é o dos relatos (5 por hora): estourado, nada é gravado,
-- e o bloqueio, que é outra chamada, não depende disto.
create function app.file_message_report(p_conversation uuid, p_message uuid, p_reported uuid, p_reason text)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  caller uuid := (select auth.uid());
  report uuid;
begin
  insert into public.problem_reports (reporter_id, route, message, about_id)
  values (caller, '/mensagens/[id]',
    format('Denúncia de %s. Motivo: %s.',
      case when p_message is null then 'conversa' else 'mensagem' end,
      case p_reason when 'harassment' then 'assédio' when 'threat' then 'ameaça' when 'spam' then 'spam'
                    when 'other' then 'outro' else 'não informado' end),
    p_reported)
  returning id into report;
  insert into public.message_reports (conversation_id, message_id, reporter_id, reported_id, problem_report_id, reason)
  values (p_conversation, p_message, caller, p_reported, report, p_reason);
end;
$$;

create function public.report_message(p_message uuid, p_reason text default null)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  caller uuid := (select auth.uid());
  target public.messages := app.visible_message(p_message);
begin
  if target.id is null or target.sender_id is not distinct from caller or not app.is_active_member() then
    raise exception 'message_unavailable' using errcode = 'PT422';
  end if;
  if p_reason not in ('harassment', 'threat', 'spam', 'other') then
    raise exception 'motivo desconhecido' using errcode = 'invalid_parameter_value';
  end if;
  perform pg_advisory_xact_lock(hashtextextended('message_report:' || caller::text, 0));
  if exists (select 1 from public.message_reports as r
             where r.reporter_id = caller and r.message_id = target.id and r.status = 'open') then
    return;
  end if;
  perform app.file_message_report(target.conversation_id, target.id, target.sender_id, p_reason);
end;
$$;

-- "Bloquear e denunciar": a conversa até agora. Só para quem recebeu alguma mensagem da pessoa.
create function public.report_conversation(p_conversation uuid, p_reason text default null)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  caller uuid := (select auth.uid());
  peer uuid;
  newest timestamptz;
begin
  select p.peer_id into peer from public.conversation_participants as p
  where p.conversation_id = p_conversation and p.profile_id = caller;
  if found and app.is_active_member() then
    select max(m.created_at) into newest from public.messages as m
    where m.conversation_id = p_conversation and m.sender_id is distinct from caller and m.created_at > app.message_cutoff()
      and not exists (select 1 from public.message_hidden as h
                      where h.message_id = m.id and h.profile_id = caller and h.reason = 'blocked');
  end if;
  if newest is null then
    raise exception 'message_unavailable' using errcode = 'PT422';
  end if;
  if p_reason not in ('harassment', 'threat', 'spam', 'other') then
    raise exception 'motivo desconhecido' using errcode = 'invalid_parameter_value';
  end if;
  perform pg_advisory_xact_lock(hashtextextended('message_report:' || caller::text, 0));
  if exists (select 1 from public.message_reports as r
             where r.reporter_id = caller and r.conversation_id = p_conversation and r.message_id is null
               and r.status = 'open' and r.created_at >= newest) then
    return;
  end if;
  perform app.file_message_report(p_conversation, null, peer, p_reason);
end;
$$;

-- ---------------------------------------------------------------------------------------
-- 3. Coordenação: só a conversa denunciada, falhando fechado
-- ---------------------------------------------------------------------------------------
-- Aberta e no teto de 180 dias; nunca quem participa; a nacional, ou quem gerencia quem denunciou E está acima de quem
-- foi denunciado. Sem um dos dois (conta excluída), só a nacional.
create function app.can_open_message_report(p_report uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select app.is_active_member() and exists (
    select 1 from public.message_reports as r
    where r.id = p_report and r.status = 'open' and r.created_at > now() - interval '180 days'
      and r.reporter_id is distinct from (select auth.uid())
      and r.reported_id is distinct from (select auth.uid())
      and not exists (select 1 from public.conversation_participants as p
                      where p.conversation_id = r.conversation_id and p.profile_id = (select auth.uid()))
      and (app.manages_root()
        or (r.reporter_id is not null and r.reported_id is not null
            and app.manages_member(r.reporter_id) and app.is_outranked_by_caller(r.reported_id)))
  );
$$;

create function app.message_report_about_caller(p_report uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (select 1 from public.message_reports as r where r.id = p_report and r.reported_id = (select auth.uid()));
$$;

create function public.message_reports_to_review()
returns table (
  id uuid, reason text, about_message boolean, created_at timestamptz, reporter_id uuid, reporter_name_enc text,
  reported_id uuid, reported_name_enc text
)
language sql
stable
security definer
set search_path = ''
as $$
  select r.id, r.reason, r.message_id is not null, r.created_at, r.reporter_id, a.display_name_enc, r.reported_id, b.display_name_enc
  from public.message_reports as r
  left join public.profiles as a on a.id = r.reporter_id
  left join public.profiles as b on b.id = r.reported_id
  where r.status = 'open' and app.can_open_message_report(r.id)
  order by r.created_at, r.id
  limit 200;
$$;

-- A conversa até o momento DESTA denúncia, inclusive o que cada um apagou da própria caixa, o apagado para os dois que
-- ainda está guardado e o que chegou escondido por bloqueio. Cada abertura fica auditada.
create function public.open_reported_conversation(p_report uuid, p_reason text)
returns table (message_id uuid, sender_id uuid, body_enc text, created_at timestamptz)
language plpgsql
volatile
security definer
set search_path = ''
as $$
#variable_conflict use_column
begin
  if p_reason is null or p_reason not in ('harassment', 'threat', 'spam', 'other') then
    raise exception 'motivo desconhecido' using errcode = 'invalid_parameter_value';
  end if;
  if not coalesce(app.can_open_message_report(p_report), false) then
    raise exception 'message_unavailable' using errcode = 'PT422';
  end if;
  insert into public.audit_log (actor_id, event, target_id, reason)
  values ((select auth.uid()), 'reported_conversation_opened', p_report, p_reason);
  return query
    select m.id, m.sender_id, coalesce(m.body_enc, k.body_enc), m.created_at
    from public.message_reports as r
    join public.messages as m on m.conversation_id = r.conversation_id and m.created_at <= r.created_at
      and m.created_at > r.created_at - make_interval(days => app.message_retention_days())
    left join public.message_retained as k on k.message_id = m.id
    where r.id = p_report
    order by m.created_at, m.id;
end;
$$;

create function public.resolve_message_report(p_report uuid, p_outcome text)
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  if p_outcome is null or p_outcome not in ('action_taken', 'dismissed') then
    raise exception 'desfecho desconhecido' using errcode = 'invalid_parameter_value';
  end if;
  if not coalesce(app.can_open_message_report(p_report), false) then
    raise exception 'message_unavailable' using errcode = 'PT422';
  end if;
  update public.message_reports set status = 'resolved', resolved_at = now(), resolved_by = (select auth.uid())
  where id = p_report;
  insert into public.audit_log (actor_id, event, target_id, reason)
  values ((select auth.uid()), 'message_report_resolved', p_report, p_outcome);
end;
$$;

revoke execute on function app.file_message_report(uuid, uuid, uuid, text), app.can_open_message_report(uuid),
  app.message_report_about_caller(uuid) from public, anon, authenticated;
revoke execute on function public.report_message(uuid, text), public.report_conversation(uuid, text),
  public.message_reports_to_review(), public.open_reported_conversation(uuid, text),
  public.resolve_message_report(uuid, text) from public, anon;
grant execute on function public.report_message(uuid, text), public.report_conversation(uuid, text),
  public.message_reports_to_review(), public.open_reported_conversation(uuid, text),
  public.resolve_message_report(uuid, text) to authenticated;

-- ---------------------------------------------------------------------------------------
-- 4. Auditoria: os dois eventos novos (a lista vigente mais eles) e quem os lê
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
  'badge_created', 'badge_image_changed',
  'cohort_candidates_read',
  'region_coverage_changed', 'team_moved',
  'region_created',
  'contact_requested', 'contact_granted', 'contact_refused', 'contact_revoked',
  'cycle_created', 'cycle_started', 'cycle_closed', 'cycle_reopened', 'cycle_dates_changed', 'cycle_window_set',
  'team_swap_requested', 'team_swap_cancelled', 'team_swap_approved', 'team_swap_moved', 'team_swap_refused',
  'team_swap_expired', 'team_swap_closed',
  'reported_conversation_opened', 'message_report_resolved'
));

alter table public.audit_log drop constraint audit_log_reason_by_event;
alter table public.audit_log add constraint audit_log_reason_by_event check (
  case
    when event in ('access_granted', 'access_blocked') then coalesce(reason in ('manual', 'import'), false)
    when event = 'house_accepted' then coalesce(reason in ('self', 'questionnaire'), false)
    when event = 'house_changed' then coalesce(reason in ('self', 'coordination'), false)
    when event = 'contact_viewed' then coalesce(reason in ('whatsapp', 'social', 'email'), false)
    when event = 'member_blocked' then reason is null or reason in ('impersonation', 'conduct', 'other')
    when event = 'allowlist_imported' then reason is null or reason = 'manual'
    when event = 'contact_revoked' then coalesce(reason in ('owner', 'left_team', 'team_archived'), false)
    when event = 'cycle_window_set' then coalesce(reason in ('registration:auto', 'registration:open', 'registration:closed',
                                                         'swap:auto', 'swap:open', 'swap:closed'), false)
    when event = 'cycle_dates_changed' then reason is null or reason ~ (
      '^start:(\d{4}-\d{2}-\d{2}|-)>(\d{4}-\d{2}-\d{2}|-);end:(\d{4}-\d{2}-\d{2}|-)>(\d{4}-\d{2}-\d{2}|-)$')
    when event = 'reported_conversation_opened' then coalesce(reason in ('harassment', 'threat', 'spam', 'other'), false)
    when event = 'message_report_resolved' then coalesce(reason in ('action_taken', 'dismissed'), false)
    else reason is null
  end
);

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
        -- Denúncias de mensagem (ADR 0023): só a nacional, e nunca quem foi denunciado.
        or (event in ('reported_conversation_opened', 'message_report_resolved') and app.manages_root()
            and not app.message_report_about_caller(target))
        or (event in ('cycle_created', 'cycle_started', 'cycle_closed', 'cycle_reopened', 'cycle_dates_changed',
                      'cycle_window_set') and app.manages_root())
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
                            'questionnaire_result_viewed',
                            -- Pedido de contato (#534): a coordenação não sabe quem pediu, liberou ou recusou.
                            'contact_requested', 'contact_granted', 'contact_refused', 'contact_revoked',
                            'reported_conversation_opened', 'message_report_resolved')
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

notify pgrst, 'reload schema';
