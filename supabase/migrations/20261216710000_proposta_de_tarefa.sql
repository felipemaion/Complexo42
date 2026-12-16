-- Proposta de tarefa na equipe (#704; ADR 0021 §4). O membro que não conduz a equipe propõe numa missão aberta; quem conduz
-- aceita, com responsável e prazo, ou recusa. Proposta (e a recusada) é a tarefa sem prazo: só quem conduz e o autor a veem.

alter table public.team_tasks alter column due_on drop not null;
alter table public.team_tasks drop constraint team_tasks_status_check;
alter table public.team_tasks add constraint team_tasks_status_check
  check (status in ('proposed', 'todo', 'doing', 'delivered', 'approved', 'cancelled'));
-- Sem prazo só a proposta, pendente ou recusada; a proposta não tem responsável.
alter table public.team_tasks add constraint team_tasks_due_unless_proposal
  check (case status when 'proposed' then due_on is null and assignee_id is null else due_on is not null or status = 'cancelled' end);

alter table public.team_task_events drop constraint team_task_events_event_check;
alter table public.team_task_events add constraint team_task_events_event_check check (event in (
  'mission_created', 'mission_owner_changed', 'mission_due_changed', 'mission_completed', 'mission_cancelled',
  'task_created', 'task_assigned', 'task_reassigned', 'task_unassigned', 'task_refused', 'task_due_changed',
  'task_started', 'task_delivered', 'task_returned', 'task_approved', 'task_cancelled',
  'task_proposed', 'task_proposal_accepted', 'task_proposal_rejected'));

drop policy team_tasks_select on public.team_tasks;
create policy team_tasks_select on public.team_tasks for select to authenticated
  using (
    (unit_id in (select app.my_work_teams())
      and (due_on is not null or unit_id in (select app.my_run_teams()) or created_by = (select auth.uid())))
    or (assignee_id = (select auth.uid()) and status in ('delivered', 'approved') and (select app.is_active_member()))
  );

create function public.propose_team_task(p_mission uuid, p_title text, p_description text)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  mission public.team_missions;
  new_id uuid;
begin
  select * into mission from public.team_missions as t where t.id = p_mission;
  if mission.id is null or not app.can_see_team_work(mission.unit_id) then
    raise exception 'sem permissão para propor nesta missão' using errcode = 'insufficient_privilege';
  end if;
  perform app.lock_active_team(mission.unit_id);
  -- Propor é de quem está na equipe, mesmo que leia o trabalho dela por outro papel.
  if not app.lock_open_member(mission.unit_id, (select auth.uid())) then
    raise exception 'sem permissão para propor nesta missão' using errcode = 'insufficient_privilege';
  end if;
  if app.can_run_team(mission.unit_id) then
    raise exception 'quem conduz a equipe cria a tarefa direto' using errcode = 'invalid_parameter_value';
  end if;
  perform app.check_team_text(p_title, p_description, 500);
  perform 1 from public.team_missions as t where t.id = p_mission and t.status = 'open' for update;
  if not found then
    raise exception 'a missão está fechada' using errcode = 'invalid_parameter_value';
  end if;
  -- Teto de propostas abertas por pessoa na equipe; a trava serializa envios simultâneos da mesma pessoa.
  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended(mission.unit_id::text || (select auth.uid())::text, 704));
  if (select count(*) from public.team_tasks as k
      where k.unit_id = mission.unit_id and k.created_by = (select auth.uid()) and k.status = 'proposed') >= 5 then
    raise exception 'limite de propostas abertas' using errcode = 'invalid_parameter_value';
  end if;
  insert into public.team_tasks (mission_id, unit_id, title, description, created_by, status)
  values (p_mission, mission.unit_id, btrim(p_title), nullif(btrim(p_description), ''), (select auth.uid()), 'proposed')
  returning id into new_id;
  perform app.log_team_event(mission.unit_id, p_mission, new_id, 'task_proposed');
  return new_id;
end;
$$;

create function public.accept_team_task_proposal(p_task uuid, p_assignee uuid, p_due date)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  task public.team_tasks;
begin
  task := app.lock_team_task(p_task, p_assignee);
  if not app.can_run_team(task.unit_id) then
    raise exception 'sem permissão para aceitar' using errcode = 'insufficient_privilege';
  end if;
  if task.status <> 'proposed' then
    raise exception 'não há proposta a aceitar' using errcode = 'invalid_parameter_value';
  end if;
  if p_due is null then
    raise exception 'a tarefa precisa de prazo' using errcode = 'invalid_parameter_value';
  end if;
  perform app.check_task_assignee(task.unit_id, p_assignee);
  update public.team_tasks set status = 'todo', assignee_id = p_assignee, assigned_by = (select auth.uid()), due_on = p_due where id = p_task;
  perform app.log_team_event(task.unit_id, task.mission_id, p_task, 'task_proposal_accepted', task.created_by, null, p_due);
  perform app.log_team_event(task.unit_id, task.mission_id, p_task, 'task_assigned', p_assignee);
end;
$$;

create function public.reject_team_task_proposal(p_task uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  task public.team_tasks;
begin
  task := app.lock_team_task(p_task);
  if not app.can_run_team(task.unit_id) then
    raise exception 'sem permissão para recusar' using errcode = 'insufficient_privilege';
  end if;
  if task.status <> 'proposed' then
    raise exception 'não há proposta a recusar' using errcode = 'invalid_parameter_value';
  end if;
  update public.team_tasks set status = 'cancelled' where id = p_task;
  perform app.log_team_event(task.unit_id, task.mission_id, p_task, 'task_proposal_rejected', task.created_by);
end;
$$;

revoke execute on function public.propose_team_task(uuid, text, text), public.accept_team_task_proposal(uuid, uuid, date),
  public.reject_team_task_proposal(uuid) from public, anon;
grant execute on function public.propose_team_task(uuid, text, text), public.accept_team_task_proposal(uuid, uuid, date),
  public.reject_team_task_proposal(uuid) to authenticated;

-- Prazo e cancelamento de tarefa não valem para proposta: ela só se aceita ou recusa.
create or replace function public.set_team_task_due(p_task uuid, p_due date)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  task public.team_tasks;
begin
  task := app.lock_team_task(p_task);
  if not app.can_adjust_task(task) then
    raise exception 'sem permissão para mudar o prazo' using errcode = 'insufficient_privilege';
  end if;
  if p_due is null or task.status in ('proposed', 'approved', 'cancelled') then
    raise exception 'prazo inválido' using errcode = 'invalid_parameter_value';
  end if;
  if p_due <> task.due_on then
    update public.team_tasks set due_on = p_due where id = p_task;
    perform app.log_team_event(task.unit_id, task.mission_id, p_task, 'task_due_changed', task.assignee_id, task.due_on, p_due);
  end if;
end;
$$;

create or replace function public.cancel_team_task(p_task uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  task public.team_tasks;
begin
  task := app.lock_team_task(p_task);
  if not app.can_adjust_task(task) then
    raise exception 'sem permissão para cancelar' using errcode = 'insufficient_privilege';
  end if;
  if task.status in ('proposed', 'approved', 'cancelled') then
    raise exception 'a tarefa não pode mais ser cancelada' using errcode = 'invalid_parameter_value';
  end if;
  update public.team_tasks set status = 'cancelled' where id = p_task;
  perform app.log_team_event(task.unit_id, task.mission_id, p_task, 'task_cancelled', task.assignee_id);
end;
$$;

-- Missão encerrada (concluída ou cancelada) recusa as propostas que ficaram.
create function app.tg_team_missions_close_proposals()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  item record;
begin
  for item in
    update public.team_tasks as k set status = 'cancelled' where k.mission_id = new.id and k.status = 'proposed' returning k.id, k.created_by
  loop
    perform app.log_team_event(new.unit_id, new.id, item.id, 'task_proposal_rejected', item.created_by);
  end loop;
  return new;
end;
$$;
revoke execute on function app.tg_team_missions_close_proposals() from public;
create trigger team_missions_close_proposals after update of status on public.team_missions for each row
  when (old.status = 'open' and new.status <> 'open')
  execute function app.tg_team_missions_close_proposals();

-- A linha do tempo não conta a quem não conduz quem propôs nem quem teve a proposta recusada.
create or replace function public.team_timeline(p_team uuid, p_mission uuid default null, p_before bigint default null, p_limit integer default 30)
returns table (
  id bigint, created_at timestamptz, mission_id uuid, task_id uuid, event text,
  actor_id uuid, actor_name_enc text, subject_id uuid, subject_name_enc text,
  old_due_on date, new_due_on date, refusal_reason text
)
language sql
stable
security definer
set search_path = ''
as $$
  with viewer as (
    select (select auth.uid()) as me, app.can_run_team(p_team) as runs
    where app.can_see_team_work(p_team)
  ),
  page as (
    select e.*, v.me, v.runs, coalesce(e.actor_id = v.me or e.subject_id = v.me, false) as own
    from public.team_task_events as e
    cross join viewer as v
    where e.unit_id = p_team
      and (p_mission is null or e.mission_id = p_mission)
      and (p_before is null or e.id < p_before)
      -- Proposta e recusa só para quem conduz e para o autor; antes do limite, para a página continuar cheia.
      and (v.runs or coalesce(e.actor_id = v.me or e.subject_id = v.me, false) or e.event not in ('task_proposed', 'task_proposal_rejected'))
    order by e.id desc
    limit least(greatest(coalesce(p_limit, 30), 1), 101)
  ),
  shown as (
    select p.id, p.created_at, p.mission_id, p.task_id,
      case when not (p.runs or p.own) and p.event in ('task_refused', 'task_unassigned') then 'task_released' else p.event end as event,
      case
        when p.runs or p.own then p.actor_id
        when p.event in ('task_refused', 'task_unassigned') or p.actor_id = p.subject_id then null
        else p.actor_id
      end as actor_id,
      case when p.runs or p.subject_id = p.me then p.subject_id end as subject_id,
      p.old_due_on, p.new_due_on,
      case when p.runs or p.own then p.refusal_reason end as refusal_reason
    from page as p
  )
  select s.id, s.created_at, s.mission_id, s.task_id, s.event,
    s.actor_id, a.display_name_enc, s.subject_id, t.display_name_enc,
    s.old_due_on, s.new_due_on, s.refusal_reason
  from shown as s
  left join public.profiles as a on a.id = s.actor_id and app.is_active_profile(a.id)
  left join public.profiles as t on t.id = s.subject_id and app.is_active_profile(t.id)
  order by s.id desc;
$$;
