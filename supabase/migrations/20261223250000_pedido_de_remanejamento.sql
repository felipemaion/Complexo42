-- Pedido de remanejamento pelo coordenador regional (#753, ADR 0028 §7). O remanejamento continua sendo da autoridade:
-- aprovar chama `relocate_person` (20261218500000), que confere tudo de novo.
--
-- 1. `relocation_requests`: a pessoa, a origem, o destino, o motivo (lista fechada; em `other`, um texto curto) e a situação. RLS sem
--    política e sem acesso direto: só as funções abaixo leem e gravam. Um pedido pendente por pessoa.
-- 2. Auditoria: `relocation_*` com quem agiu, a pessoa, a origem, o destino e, no pedido, o motivo (nunca o texto
--    de `other`).
-- 3. Quem pede: o manager da regional onde a pessoa atua, sem alcance sobre o estado (quem tem remaneja direto).
-- 4. Quem decide: o manager com escopo na origem e no destino, dentro do estado; entre estados, a Nacional.
-- 5. O pendente expira em 14 dias, e fecha se deixou de valer (a pessoa já atua em outro lugar, saiu ou o destino foi
--    arquivado). Sem tarefa agendada: cada função encerra os vencidos antes de agir.
-- 6. A própria pessoa não vê o pedido pendente: ele fica fora de `export_own_data` (que lista os eventos dela) até ser
--    encerrado, e depois sai sem quem pediu nem quem decidiu.
-- 7. `coordination_pending` (20261215100000) conta a fila `relocations`.

-- 1. A tabela ------------------------------------------------------------------------------------------------------------
create table public.relocation_requests (
  id uuid primary key default gen_random_uuid(),
  profile_id uuid not null references public.profiles (id) on delete cascade,
  from_unit_id uuid not null references public.units (id) on delete cascade,
  to_unit_id uuid not null references public.units (id) on delete cascade,
  reason text not null check (reason in ('house_balance', 'team_size', 'proximity', 'person_asked', 'other')),
  -- Só no motivo `other`: texto curto, sem dado pessoal (a tela avisa).
  reason_note text check (reason_note is null or reason_note ~ '^[^[:cntrl:]]{3,120}$'),
  requested_by uuid references public.profiles (id) on delete set null,
  -- pending; approved (a pessoa foi remanejada); refused; cancelled (quem pediu desistiu); expired (sem decisão no prazo);
  -- closed (deixou de valer).
  status text not null default 'pending' check (status in ('pending', 'approved', 'refused', 'cancelled', 'expired', 'closed')),
  decided_by uuid references public.profiles (id) on delete set null,
  created_at timestamptz not null default clock_timestamp(),
  closed_at timestamptz,
  constraint relocation_requests_closed_when_decided check ((status = 'pending') = (closed_at is null)),
  constraint relocation_requests_other_unit check (to_unit_id <> from_unit_id),
  constraint relocation_requests_note_only_for_other check ((reason = 'other') = (reason_note is not null))
);
comment on table public.relocation_requests is
  'Pedido de remanejamento do coordenador regional (#753, ADR 0028 §7). Só por funções; a pessoa não vê o pendente.';
create unique index relocation_requests_one_pending on public.relocation_requests (profile_id) where status = 'pending';
create index relocation_requests_profile_idx on public.relocation_requests (profile_id);
create index relocation_requests_from_idx on public.relocation_requests (from_unit_id);
create index relocation_requests_to_idx on public.relocation_requests (to_unit_id);
create index relocation_requests_requested_by_idx on public.relocation_requests (requested_by) where requested_by is not null;
create index relocation_requests_decided_by_idx on public.relocation_requests (decided_by) where decided_by is not null;
alter table public.relocation_requests enable row level security;
revoke all on public.relocation_requests from public, anon, authenticated;

-- 2. Auditoria -----------------------------------------------------------------------------------------------------------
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
  'reported_conversation_opened', 'message_report_resolved',
  -- `house_ended` é da #702 (20261216600000): repetido aqui para esta lista, posterior, não o apagar.
  'house_ended', 'badge_not_granted',
  -- #742: leitura dos links das redes de uma resposta (ADR 0027 §4).
  'activity_links_viewed', 'member_relocated',
  -- #753: o pedido de remanejamento.
  'relocation_requested', 'relocation_request_approved', 'relocation_request_refused', 'relocation_request_cancelled',
  'relocation_request_expired', 'relocation_request_closed'
));
alter table public.audit_log drop constraint audit_log_units_only_for_moves;
alter table public.audit_log add constraint audit_log_units_only_for_moves
  check ((from_unit_id is null and to_unit_id is null)
         or event in ('member_moved', 'region_coverage_changed', 'team_moved', 'member_relocated',
                      'relocation_requested', 'relocation_request_approved', 'relocation_request_refused',
                      'relocation_request_cancelled', 'relocation_request_expired', 'relocation_request_closed'));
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
    when event = 'badge_not_granted' then coalesce(reason = 'publisher_cannot_grant', false)
    when event = 'points_adjusted' then coalesce(reason in ('error', 'fraud', 'duplicate'), false)
    when event = 'relocation_requested' then
      coalesce(reason in ('house_balance', 'team_size', 'proximity', 'person_asked', 'other'), false)
    else reason is null
  end
);

-- 3. Os helpers ----------------------------------------------------------------------------------------------------------
create function app.relocation_request_window()
returns interval
language sql
immutable
set search_path = ''
as $$ select interval '14 days' $$;

-- O pedido ainda vale: no prazo, a pessoa ativa e ainda na origem, o destino ativo.
create function app.relocation_request_is_live(p_request public.relocation_requests)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select p_request.status = 'pending'
    and p_request.created_at > now() - app.relocation_request_window()
    and app.is_active_profile(p_request.profile_id)
    and app.home_unit(p_request.profile_id) is not distinct from p_request.from_unit_id
    and exists (select 1 from public.units as u where u.id = p_request.to_unit_id and u.status = 'active');
$$;

-- Encerra os pendentes que não valem mais. Sem autor: foi o prazo ou a mudança, não quem chamou. `skip locked`: quem está
-- sendo decidido agora fica para a próxima chamada.
create function app.settle_relocation_requests()
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  with stale as (
    select r.id, r.created_at <= now() - app.relocation_request_window() as is_expired
    from public.relocation_requests as r
    where r.status = 'pending' and not app.relocation_request_is_live(r)
    for update of r skip locked
  ), gone as (
    update public.relocation_requests as r
    set status = case when s.is_expired then 'expired' else 'closed' end, closed_at = now()
    from stale as s
    where r.id = s.id
    returning r.profile_id, r.from_unit_id, r.to_unit_id, s.is_expired
  )
  insert into public.audit_log (actor_id, event, target_id, from_unit_id, to_unit_id)
  select null, case when g.is_expired then 'relocation_request_expired' else 'relocation_request_closed' end,
         g.profile_id, g.from_unit_id, g.to_unit_id
  from gone as g;
end;
$$;

-- Quem chama pede por esta pessoa: é manager da regional onde ela atua, sem alcance sobre o estado. Nunca por si mesmo.
create function app.can_request_relocation(p_person uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select p_person is not null
    and p_person is distinct from (select auth.uid())
    and app.is_active_profile(p_person)
    and exists (select 1 from public.unit_members as m where m.profile_id = p_person and m.left_at is null)
    and exists (
      select 1
      from public.units as u
      join public.units as s on s.id = u.parent_id
      where u.id = app.home_unit(p_person) and u.status = 'active' and u.state_code is null
        and app.has_scope_over(u.path, array['manager'])
        and not app.has_scope_over(s.path, array['manager'])
    );
$$;

-- Quem chama decide entre estas unidades: a mesma autoridade de `relocate_person`.
create function app.can_decide_relocation(p_from uuid, p_to uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select app.manages_root() or exists (
    select 1
    from public.units as f
    join public.units as t on t.id = p_to
    where f.id = p_from
      and app.unit_state_code(f.id) = app.unit_state_code(t.id)
      and app.has_scope_over(f.path, array['manager'])
      and app.has_scope_over(t.path, array['manager'])
  );
$$;

-- As regionais que podem ser pedidas: ativas, de qualquer estado, menos a atual.
create function app.relocation_request_targets(p_from uuid)
returns table (id uuid, name text, uf char(2))
language sql
stable
security definer
set search_path = ''
as $$
  select u.id, u.name, app.unit_state_code(u.id)
  from public.units as u
  join public.unit_types as t on t.id = u.type_id
  where u.status = 'active' and not t.is_team and u.state_code is null and u.id <> p_from
    and app.unit_state_code(u.id) is not null;
$$;

-- O papel ativo da pessoa na origem, que impediria a aprovação (a mesma regra de `relocate_person`).
create function app.relocation_blocking_role(p_person uuid, p_from uuid)
returns text
language sql
stable
security definer
set search_path = ''
as $$
  select r.role
  from public.role_assignments as r
  join public.units as u on u.id = r.unit_id
  where r.profile_id = p_person and r.revoked_at is null
    and u.path operator(extensions.<@) (select o.path from public.units as o where o.id = p_from)
  order by r.role
  limit 1;
$$;
revoke execute on function app.relocation_request_window(), app.relocation_request_is_live(public.relocation_requests),
  app.settle_relocation_requests(), app.can_request_relocation(uuid), app.can_decide_relocation(uuid, uuid),
  app.relocation_request_targets(uuid), app.relocation_blocking_role(uuid, uuid) from public, anon, authenticated;

-- 4. Quem pede -----------------------------------------------------------------------------------------------------------
-- O que a tela do pedido mostra; nulo para quem não pode pedir por esta pessoa.
create function public.relocation_request_options(p_person uuid)
returns jsonb
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  origin public.units%rowtype;
begin
  if (select auth.uid()) is null or not app.can_request_relocation(p_person) then
    return null;
  end if;
  perform app.settle_relocation_requests();
  select u.* into origin from public.units as u where u.id = app.home_unit(p_person);
  return jsonb_build_object(
    'name_enc', (select p.display_name_enc from public.profiles as p where p.id = p_person),
    'current', origin.name,
    'blocking_role', app.relocation_blocking_role(p_person, origin.id),
    'has_pending', exists (select 1 from public.relocation_requests as r where r.profile_id = p_person and r.status = 'pending'),
    'targets', (
      select coalesce(jsonb_agg(jsonb_build_object('id', d.id, 'name', d.name, 'state', d.uf, 'is_state', false)
                                order by d.uf <> app.unit_state_code(origin.id), d.uf, d.name), '[]'::jsonb)
      from app.relocation_request_targets(origin.id) as d
    )
  );
end;
$$;

-- Das pessoas do resultado da busca, as que quem chama pode pedir.
create function public.relocation_requestable_people(p_ids uuid[])
returns setof uuid
language sql
stable
security definer
set search_path = ''
as $$
  select i.id from unnest(p_ids[1:100]) as i (id)
  where (select auth.uid()) is not null and app.can_request_relocation(i.id);
$$;

-- Pede. 42501: não pode pedir por esta pessoa. 22023: motivo, destino ou papel na origem. PT409: já há um pendente.
create function public.request_relocation(p_person uuid, p_to uuid, p_reason text, p_note text default null)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  caller uuid := (select auth.uid());
  origin uuid;
  blocking text;
  request_id uuid;
  note text := nullif(btrim(p_note), '');
begin
  -- A mesma ordem de `decide_relocation_request`: primeiro a pessoa, depois o pedido.
  perform 1 from public.profiles as p where p.id = p_person for update;
  if caller is null or not app.can_request_relocation(p_person) then
    raise exception 'sem permissão' using errcode = 'insufficient_privilege';
  end if;
  if p_reason is null or p_reason not in ('house_balance', 'team_size', 'proximity', 'person_asked', 'other') then
    raise exception 'invalid_reason' using errcode = 'invalid_parameter_value';
  end if;
  if p_reason <> 'other' then
    note := null;
  elsif note is null or note !~ '^[^[:cntrl:]]{3,120}$' then
    raise exception 'invalid_note' using errcode = 'invalid_parameter_value';
  end if;
  origin := app.home_unit(p_person);
  if not exists (select 1 from app.relocation_request_targets(origin) as t where t.id = p_to) then
    raise exception 'invalid_destination' using errcode = 'invalid_parameter_value';
  end if;
  blocking := app.relocation_blocking_role(p_person, origin);
  if blocking is not null then
    raise exception 'role_at_origin:%', blocking using errcode = 'invalid_parameter_value';
  end if;
  perform app.settle_relocation_requests();
  if exists (select 1 from public.relocation_requests as r where r.profile_id = p_person and r.status = 'pending') then
    raise exception 'relocation_request_exists' using errcode = 'PT409';
  end if;
  insert into public.relocation_requests (profile_id, from_unit_id, to_unit_id, reason, reason_note, requested_by)
  values (p_person, origin, p_to, p_reason, note, caller)
  returning id into request_id;
  insert into public.audit_log (actor_id, event, target_id, from_unit_id, to_unit_id, reason)
  values (caller, 'relocation_requested', p_person, origin, p_to, p_reason);
  return request_id;
end;
$$;

-- Os pedidos de quem chama: os pendentes e os encerrados nos últimos 14 dias. O nome só vem se quem pediu ainda vê a pessoa
-- (depois de aprovado, ela atua em outra regional).
create function public.my_relocation_requests()
returns table (id uuid, profile_id uuid, name_enc text, from_name text, to_name text, reason text, reason_note text, status text,
               created_at timestamptz, closed_at timestamptz)
language plpgsql
volatile
security definer
set search_path = ''
as $$
#variable_conflict use_column
begin
  if (select auth.uid()) is null or not app.is_active_member() then
    return;
  end if;
  perform app.settle_relocation_requests();
  return query
    select r.id, r.profile_id, case when app.can_view_profile(r.profile_id) then p.display_name_enc end,
           f.name, t.name, r.reason, r.reason_note, r.status, r.created_at, r.closed_at
    from public.relocation_requests as r
    join public.profiles as p on p.id = r.profile_id
    join public.units as f on f.id = r.from_unit_id
    join public.units as t on t.id = r.to_unit_id
    where r.requested_by = (select auth.uid()) and r.profile_id <> (select auth.uid())
      and (r.status = 'pending' or r.closed_at > now() - interval '14 days')
    order by (r.status = 'pending') desc, coalesce(r.closed_at, r.created_at) desc, r.id;
end;
$$;

-- Desiste do próprio pedido. 42501: não é de quem chama. PT409: já foi encerrado.
create function public.cancel_relocation_request(p_request uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  caller uuid := (select auth.uid());
  req public.relocation_requests;
begin
  select * into req from public.relocation_requests as r where r.id = p_request for update;
  if caller is null or not app.is_active_member() or req.id is null or req.requested_by is distinct from caller then
    raise exception 'sem permissão' using errcode = 'insufficient_privilege';
  end if;
  if not app.relocation_request_is_live(req) then
    raise exception 'relocation_request_closed' using errcode = 'PT409';
  end if;
  update public.relocation_requests as r set status = 'cancelled', closed_at = now() where r.id = req.id;
  insert into public.audit_log (actor_id, event, target_id, from_unit_id, to_unit_id)
  values (caller, 'relocation_request_cancelled', req.profile_id, req.from_unit_id, req.to_unit_id);
end;
$$;

-- 5. Quem decide ---------------------------------------------------------------------------------------------------------
-- A fila de quem chama, do mais antigo. Os nomes vão cifrados (R13).
create function public.relocation_requests_to_decide()
returns table (id uuid, profile_id uuid, name_enc text, from_name text, to_id uuid, to_name text, reason text, reason_note text,
               requester_id uuid, requester_name_enc text, created_at timestamptz, expires_at timestamptz)
language plpgsql
volatile
security definer
set search_path = ''
as $$
#variable_conflict use_column
begin
  if (select auth.uid()) is null or not app.is_active_member() then
    return;
  end if;
  perform app.settle_relocation_requests();
  return query
    select r.id, r.profile_id, p.display_name_enc, f.name, r.to_unit_id, t.name, r.reason, r.reason_note,
           q.id, q.display_name_enc, r.created_at, r.created_at + app.relocation_request_window()
    from public.relocation_requests as r
    join public.profiles as p on p.id = r.profile_id
    join public.units as f on f.id = r.from_unit_id
    join public.units as t on t.id = r.to_unit_id
    left join public.profiles as q on q.id = r.requested_by
    where app.relocation_request_is_live(r) and r.profile_id <> (select auth.uid())
      and app.can_decide_relocation(r.from_unit_id, r.to_unit_id)
    order by r.created_at, r.id;
end;
$$;

-- Aprova (remaneja por `relocate_person`, com a sessão de quem decide) ou recusa.
--   42501: o pedido não existe, é sobre quem chama ou está fora da autoridade dele; PT409: já foi encerrado;
--   22023: o que `relocate_person` recusa (papel na origem); o pedido continua pendente.
create function public.decide_relocation_request(p_request uuid, p_approve boolean)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  caller uuid := (select auth.uid());
  req public.relocation_requests;
begin
  if p_approve is null then
    raise exception 'decisão inválida' using errcode = 'invalid_parameter_value';
  end if;
  -- Primeiro a pessoa, como em `request_relocation` e `relocate_person`; depois o pedido.
  perform 1 from public.profiles as p
  where p.id = (select r.profile_id from public.relocation_requests as r where r.id = p_request) for update;
  select * into req from public.relocation_requests as r where r.id = p_request for update;
  if caller is null or req.id is null or req.profile_id = caller or not app.is_active_member()
     or not app.can_decide_relocation(req.from_unit_id, req.to_unit_id) then
    raise exception 'sem permissão' using errcode = 'insufficient_privilege';
  end if;
  if not app.relocation_request_is_live(req) then
    raise exception 'relocation_request_closed' using errcode = 'PT409';
  end if;
  update public.relocation_requests as r
  set status = case when p_approve then 'approved' else 'refused' end, decided_by = caller, closed_at = now()
  where r.id = req.id;
  insert into public.audit_log (actor_id, event, target_id, from_unit_id, to_unit_id)
  values (caller, case when p_approve then 'relocation_request_approved' else 'relocation_request_refused' end,
          req.profile_id, req.from_unit_id, req.to_unit_id);
  if p_approve then
    perform public.relocate_person(req.profile_id, req.to_unit_id);
  end if;
end;
$$;

revoke execute on function public.relocation_request_options(uuid), public.relocation_requestable_people(uuid[]),
  public.request_relocation(uuid, uuid, text, text), public.my_relocation_requests(), public.cancel_relocation_request(uuid),
  public.relocation_requests_to_decide(), public.decide_relocation_request(uuid, boolean) from public, anon;
grant execute on function public.relocation_request_options(uuid), public.relocation_requestable_people(uuid[]),
  public.request_relocation(uuid, uuid, text, text), public.my_relocation_requests(), public.cancel_relocation_request(uuid),
  public.relocation_requests_to_decide(), public.decide_relocation_request(uuid, boolean) to authenticated;

-- 6. "Para fazer agora": a fila nova, a partir de 20261215100000 ---------------------------------------------------------
create or replace function public.coordination_pending()
returns table (queue text, total integer)
language plpgsql
stable
security definer
set search_path = ''
as $$
#variable_conflict use_column
declare
  caller uuid := (select auth.uid());
  manager_paths extensions.ltree[];
  is_root boolean;
  swap_open boolean;
  swap_opened timestamptz;
begin
  if caller is null or not app.is_active_member() then
    return;
  end if;
  select coalesce(array_agg(s.unit_path), '{}') into manager_paths from app.my_scopes() as s where s.role = 'manager';
  is_root := app.manages_root();
  -- O pedido que a fila expiraria ao abrir (janela fechada, ou feito antes da abertura atual) não conta.
  swap_open := app.swap_window_open();
  if swap_open then
    swap_opened := app.swap_window_opened_at();
  end if;

  return query
  select q.queue, q.total::integer
  from (
    select 'waitlist' as queue, count(*) as total
    from public.profiles as p
    where cardinality(manager_paths) > 0 and p.access_status = 'waitlisted' and p.id <> caller
      and (
        exists (
          select 1 from public.unit_members as m join public.units as u on u.id = m.unit_id
          where m.profile_id = p.id and m.left_at is null and u.path operator(extensions.<@) any (manager_paths)
        )
        or (is_root and not exists (select 1 from public.unit_members as m where m.profile_id = p.id and m.left_at is null))
      )
    union all
    select 'reports', count(*)
    from public.message_reports as r
    where r.status = 'open' and app.can_open_message_report(r.id)
    union all
    select 'deliveries', count(*)
    from public.team_tasks as k
    join public.units as u on u.id = k.unit_id and u.status = 'active'
    where k.status = 'delivered' and k.assignee_id is distinct from caller and k.unit_id in (select app.my_run_teams())
    union all
    select 'academy', count(*)
    from public.profile_academy_years as y
    join public.profiles as p on p.id = y.profile_id
    where is_root and y.state = 'pending' and p.access_status = 'active' and p.status = 'active'
    union all
    select 'swaps', count(*)
    from public.team_swap_requests as s
    where cardinality(manager_paths) > 0 and s.status = 'pending' and s.profile_id <> caller
      and swap_open and (swap_opened is null or s.created_at >= swap_opened)
      and app.manages_team_swap(s.from_team_id)
    union all
    select 'skills', count(*)
    from public.skill_suggestions as g
    where is_root and g.status = 'open'
    union all
    select 'relocations', count(*)
    from public.relocation_requests as r
    where cardinality(manager_paths) > 0 and r.status = 'pending' and r.profile_id <> caller
      and app.can_decide_relocation(r.from_unit_id, r.to_unit_id) and app.relocation_request_is_live(r)
  ) as q
  where q.total > 0;
end;
$$;

-- 7. A exportação, a partir de 20261222100000: os pedidos encerrados, sem quem pediu nem quem decidiu; o pendente e os
--    eventos dele ficam de fora ------------------------------------------------------------------------------------------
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

  -- O pedido de remanejamento vencido entra como expirado.
  perform app.settle_relocation_requests();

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
    -- Remanejamentos (ADR 0028 §5): origem, destino e data, sem quem autorizou.
    'relocations', coalesce((
      select jsonb_agg(jsonb_build_object('from_unit', fu.name, 'to_unit', tu.name, 'relocated_at', a.created_at)
                       order by a.created_at, a.id)
      from public.audit_log as a
      left join public.units as fu on fu.id = a.from_unit_id
      left join public.units as tu on tu.id = a.to_unit_id
      where a.target_id = caller and a.event = 'member_relocated'
    ), '[]'::jsonb),
    -- Pedidos de remanejamento (#753) já encerrados: origem, destino, motivo, situação e datas.
    'relocation_requests', coalesce((
      select jsonb_agg(jsonb_build_object('from_unit', fu.name, 'to_unit', tu.name, 'reason', r.reason, 'reason_note', r.reason_note, 'status', r.status,
                                          'created_at', r.created_at, 'closed_at', r.closed_at) order by r.created_at, r.id)
      from public.relocation_requests as r
      join public.units as fu on fu.id = r.from_unit_id
      join public.units as tu on tu.id = r.to_unit_id
      where r.profile_id = caller and r.status <> 'pending'
    ), '[]'::jsonb),
    -- Pontos (#32): os próprios lançamentos, sem quem aprovou nem quem corrigiu.
    'points', coalesce((
      select jsonb_agg(jsonb_build_object('points', l.points, 'reason', l.reason, 'elective', l.elective, 'house_key', l.house_key,
        'title', a.title, 'adjustment_reason', l.adjustment_reason, 'created_at', l.created_at) order by l.id)
      from public.points_ledger as l
      left join public.activities as a on a.id = l.activity_id
      where l.profile_id = caller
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
      where (a.target_id = caller
             or (a.actor_id = caller and a.event in ('house_accepted', 'questionnaire_consented', 'consent_accepted')))
        -- Os pedidos de contato vão em `contact_requests`, do lado de cada um: aqui a recusa e a data dela
        -- chegariam a quem pediu (#534).
        and a.event not in ('contact_requested', 'contact_granted', 'contact_refused', 'contact_revoked')
        -- Os do pedido de remanejamento vão em `relocation_requests`, só depois de encerrado (#753).
        and a.event not like 'relocation\_request%'
    ), '[]'::jsonb),
    'contact_views', coalesce((
      select jsonb_agg(jsonb_build_object(
        'viewer_id', a.actor_id,
        'viewer_name_enc', p.display_name_enc,
        'kind', case when a.event = 'activity_links_viewed' then 'activity_links' else a.reason end,
        'viewed_at', a.created_at
      ) order by a.created_at, a.id)
      from public.audit_log as a
      left join public.profiles as p on p.id = a.actor_id
      where a.target_id = caller
        and a.event in ('contact_viewed', 'activity_links_viewed')
    ), '[]'::jsonb),
    -- Pedidos de contato (#534): do lado de quem baixa. A outra ponta não vai (nem id nem nome). Quem pediu vê o
    -- mesmo da tela (recusa silenciosa): pendente (no prazo, pendente ou recusado), liberado (com os tipos) ou não
    -- liberado, e só a data do pedido. O dono vê a situação (o pendente fora do prazo como expirado) e as duas datas.
    'contact_requests', coalesce((
      select jsonb_agg(x.item order by x.created_at, x.id)
      from (
        select r.id, r.created_at, jsonb_build_object(
          'side', 'owner',
          'status', case when r.status = 'pending' and r.created_at <= now() - app.contact_request_window()
                         then 'expired' else r.status end,
          'kinds', to_jsonb(r.kinds),
          'created_at', r.created_at,
          'decided_at', r.decided_at
        ) as item
        from public.contact_requests as r
        where r.owner_id = caller
        union all
        select r.id, r.created_at, jsonb_build_object(
          'side', 'requester',
          'status', case when r.status = 'granted' then 'granted'
                         when r.status in ('pending', 'refused') and r.created_at > now() - app.contact_request_window()
                           then 'pending'
                         else 'not_granted' end,
          'kinds', to_jsonb(case when r.status = 'granted' then r.kinds else '{}'::text[] end),
          'created_at', r.created_at,
          'decided_at', null
        )
        from public.contact_requests as r
        where r.requester_id = caller
      ) as x
    ), '[]'::jsonb),
    'problem_reports', coalesce((
      select jsonb_agg(jsonb_build_object(
        'route', pr.route, 'message', pr.message, 'status', pr.status, 'created_at', pr.created_at
      ) order by pr.created_at, pr.id)
      from public.problem_reports as pr
      where pr.reporter_id = caller
    ), '[]'::jsonb),
    -- Portfólio (#70): o `id` vai para o app decifrar o link (AAD).
    'portfolio_items', coalesce((
      select jsonb_agg(jsonb_build_object(
        'id', pi.id, 'url_enc', pi.url_enc, 'kind', pi.kind, 'title', pi.title, 'created_at', pi.created_at
      ) order by pi.position)
      from public.portfolio_items as pi
      where pi.profile_id = caller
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
    -- Pedidos de troca de equipe (#607): de onde, para onde (nulo = qualquer outra), situação e datas.
    'team_swap_requests', coalesce((
      select jsonb_agg(jsonb_build_object(
        'from_team', f.name, 'to_team', t.name, 'status', r.status, 'created_at', r.created_at, 'closed_at', r.closed_at
      ) order by r.created_at, r.id)
      from public.team_swap_requests as r
      join public.units as f on f.id = r.from_team_id
      left join public.units as t on t.id = r.to_team_id
      where r.profile_id = caller
    ), '[]'::jsonb),
    -- Novidades marcadas como lidas (#307): o título e quando.
    'news_reads', coalesce((
      select jsonb_agg(jsonb_build_object('title', n.title, 'read_at', r.read_at) order by r.read_at, n.id)
      from public.news_reads as r
      join public.news as n on n.id = r.news_id
      where r.profile_id = caller
    ), '[]'::jsonb),
    -- Mensagens diretas (ADR 0023): as visíveis na caixa, cifradas; o app decifra o texto e o nome do outro.
    'messages', coalesce((
      select jsonb_agg(jsonb_build_object(
        'id', m.id, 'from_me', m.sender_id is not distinct from caller, 'other_id', cp.peer_id,
        'other_name_enc', o.display_name_enc, 'body_enc', m.body_enc, 'created_at', m.created_at, 'read_at', m.read_at,
        'erased', m.erased_at is not null
      ) order by m.created_at, m.id)
      from public.conversation_participants as cp
      join public.messages as m on m.conversation_id = cp.conversation_id and m.created_at > app.message_cutoff()
      left join public.profiles as o on o.id = cp.peer_id
      where cp.profile_id = caller
        and not exists (select 1 from public.message_hidden as h where h.message_id = m.id and h.profile_id = caller)
    ), '[]'::jsonb),
    -- Quem a pessoa bloqueou. Quem a bloqueou não aparece em lugar nenhum.
    'blocked_members', coalesce((
      select jsonb_agg(jsonb_build_object('id', b.blocked_id, 'name_enc', o.display_name_enc, 'created_at', b.created_at)
        order by b.created_at, b.blocked_id)
      from public.message_blocks as b
      join public.profiles as o on o.id = b.blocked_id
      where b.blocker_id = caller
    ), '[]'::jsonb),
    'message_reports', coalesce((
      select jsonb_agg(jsonb_build_object(
        'about', case when r.message_id is null then 'conversation' else 'message' end,
        'reason', r.reason, 'status', r.status, 'created_at', r.created_at
      ) order by r.created_at, r.id)
      from public.message_reports as r
      where r.reporter_id = caller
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
    ), '[]'::jsonb),
    -- Atividades (#527): as que respondeu ou recebeu sozinha. A origem sai do alvo; sem ids de terceiros.
    'activities', coalesce((
      select jsonb_agg(jsonb_build_object(
        'title', a.title, 'origin', case when a.house_key is not null then 'house' when u.parent_id is null then 'national' when exists (select 1 from public.unit_types as y where y.id = u.type_id and y.key = 'region') then 'region' else 'state' end,
        'due_on', a.due_on, 'status', coalesce(r.status, 'todo'), 'refusal_reason', r.refusal_reason,
        'delivered_at', r.delivered_at, 'approved_at', r.approved_at, 'course', c.activity_id is not null,
        'return_reason', r.return_reason
      ) order by a.created_at, a.id)
      from public.activities as a
      join public.units as u on u.id = a.unit_id
      left join public.activity_courses as c on c.activity_id = a.id
      left join public.activity_responses as r on r.activity_id = a.id and r.profile_id = caller
      where a.assignee_id = caller or r.profile_id = caller
    ), '[]'::jsonb),
    'activities_created', coalesce((
      select jsonb_agg(jsonb_build_object('title', a.title, 'due_on', a.due_on, 'status', a.status, 'created_at', a.created_at,
          'course', case when c.activity_id is not null then jsonb_build_object('format', c.format, 'audience', c.audience,
            'url', c.url, 'place', c.place, 'starts_at', c.starts_at, 'ends_at', c.ends_at) end)
        order by a.created_at, a.id)
      from public.activities as a
      left join public.activity_courses as c on c.activity_id = a.id
      where a.created_by = caller
    ), '[]'::jsonb),
    'activity_events', coalesce((
      select jsonb_agg(jsonb_build_object(
        'event', e.event, 'actor', coalesce(e.actor_id = caller, false), 'subject', coalesce(e.subject_id = caller, false),
        'old_due_on', e.old_due_on, 'new_due_on', e.new_due_on, 'reason', e.reason, 'created_at', e.created_at
      ) order by e.id)
      from public.activity_events as e
      where e.actor_id = caller or e.subject_id = caller
    ), '[]'::jsonb),
    -- Links das redes (#742): os que a pessoa mandou e ainda não foram apagados; o servidor decifra.
    'activity_links', coalesce((
      select jsonb_agg(jsonb_build_object('activity_id', l.activity_id, 'network', l.network, 'url_enc', l.url_enc,
          'updated_at', l.updated_at) order by l.activity_id, l.network)
      from public.activity_response_links as l
      where l.profile_id = caller
    ), '[]'::jsonb)
  );
end;
$$;
