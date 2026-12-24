-- Pontos da tarefa de equipe (decisão 6.3 do gestor, 24/12/2026; ADR 0006 e 0019).
--
-- Ganha quem é o responsável pela tarefa no momento da aprovação, e só ele: a equipe não. Quem criou a tarefa não ganha os
-- próprios pontos, como na atividade. O que foi aprovado antes não gera pontos.

-- 1. O valor, de quem cria -------------------------------------------------------------------------------------------------

alter table public.team_tasks add column points integer not null default 0 check (points between 0 and 1000);
comment on column public.team_tasks.points is 'Pontos do responsável quando a tarefa é aprovada. Escolhido na criação, não muda depois.';

-- Parte da última versão (20261217100000) e ganha `p_points`, da mesma lista fechada da atividade.
drop function public.create_team_task(uuid, text, text, uuid, date, boolean);
create function public.create_team_task(p_mission uuid, p_title text, p_description text, p_assignee uuid, p_due date,
  p_requires_approval boolean default false, p_points integer default 0)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  caller uuid := (select auth.uid());
  mission public.team_missions;
  new_id uuid;
begin
  select * into mission from public.team_missions as t where t.id = p_mission;
  -- Para outra pessoa, só quem conduz a equipe; para si, qualquer membro.
  if mission.id is null or not app.can_see_team_work(mission.unit_id)
     or not (app.can_run_team(mission.unit_id) or p_assignee is not distinct from caller) then
    raise exception 'sem permissão para criar esta tarefa' using errcode = 'insufficient_privilege';
  end if;
  perform app.check_team_text(p_title, p_description, 500);
  if p_due is null then
    raise exception 'a tarefa precisa de prazo' using errcode = 'invalid_parameter_value';
  end if;
  perform app.check_activity_points(p_points);
  -- Quem cria só para si não escolhe valor: a tarefa pode passar depois a um colega.
  if p_points > 0 and not app.can_run_team(mission.unit_id) then
    raise exception 'sem permissão para dar pontos' using errcode = 'insufficient_privilege';
  end if;
  perform app.lock_active_team(mission.unit_id);
  if not app.can_see_team_work(mission.unit_id) or not (app.can_run_team(mission.unit_id) or p_assignee is not distinct from caller) then
    raise exception 'sem permissão para criar esta tarefa' using errcode = 'insufficient_privilege';
  end if;
  perform app.check_task_assignee(mission.unit_id, p_assignee);
  perform 1 from public.team_missions as t where t.id = p_mission and t.status = 'open' for update;
  if not found then
    raise exception 'a missão está fechada' using errcode = 'invalid_parameter_value';
  end if;
  insert into public.team_tasks (mission_id, unit_id, title, description, assignee_id, assigned_by, created_by, due_on, requires_approval, points)
  values (p_mission, mission.unit_id, btrim(p_title), nullif(btrim(p_description), ''), p_assignee, caller, caller, p_due,
    coalesce(p_requires_approval, false), p_points)
  returning id into new_id;
  perform app.log_team_event(mission.unit_id, p_mission, new_id, 'task_created', p_assignee, null, p_due);
  perform app.log_team_event(mission.unit_id, p_mission, new_id, 'task_assigned', p_assignee);
  return new_id;
end;
$$;
revoke execute on function public.create_team_task(uuid, text, text, uuid, date, boolean, integer) from public, anon;
grant execute on function public.create_team_task(uuid, text, text, uuid, date, boolean, integer) to authenticated;

-- 2. O livro aceita a tarefa -----------------------------------------------------------------------------------------------

-- `team_task_id` é solto, como `activity_id`: o lançamento sobrevive ao que o gerou.
alter table public.points_ledger add column team_task_id uuid;
alter table public.points_ledger drop constraint points_ledger_reason_check;
alter table public.points_ledger add constraint points_ledger_reason_check
  check (reason in ('activity', 'course', 'team_task', 'adjustment'));
alter table public.points_ledger add constraint points_ledger_team_task
  check ((reason <> 'team_task' or team_task_id is not null) and (team_task_id is null or activity_id is null));
create unique index points_ledger_once_per_team_task on public.points_ledger (team_task_id) where reason = 'team_task';

-- 3. O lançamento, na aprovação --------------------------------------------------------------------------------------------

-- Na mesma transação de `approve_team_task`, que já confere quem aprova (nunca o próprio responsável). `house_key` fica
-- nulo: a equipe é da unidade, não de uma casa.
create function app.tg_team_tasks_points()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if new.points = 0 or new.assignee_id is null or new.assignee_id is not distinct from new.created_by then
    return new;
  end if;
  insert into public.points_ledger (profile_id, unit_id, team_task_id, points, reason, created_by)
  values (new.assignee_id, new.unit_id, new.id, new.points, 'team_task', new.approved_by);
  return new;
end;
$$;
revoke execute on function app.tg_team_tasks_points() from public, anon, authenticated;
create trigger team_tasks_points after update of status on public.team_tasks for each row
  when (old.status <> 'approved' and new.status = 'approved')
  execute function app.tg_team_tasks_points();

-- 4. O extrato e a correção ------------------------------------------------------------------------------------------------

-- A última versão (20261223200000), com o título da tarefa.
create or replace function public.person_points(p_person uuid, p_before bigint default null, p_limit integer default 50)
returns table (id bigint, points integer, reason text, elective boolean, house_key text, title text, adjusts_id bigint,
  adjustment_reason text, can_adjust boolean, created_at timestamptz, remaining integer)
language sql
stable
security definer
set search_path = ''
as $$
  select l.id, l.points, l.reason, l.elective, l.house_key, coalesce(a.title, t.title), l.adjusts_id, l.adjustment_reason,
    l.reason <> 'adjustment' and x.adjustable, l.created_at,
    case when l.reason <> 'adjustment' then
      (l.points + coalesce((select sum(j.points) from public.points_ledger as j where j.adjusts_id = l.id), 0))::integer end
  from public.points_ledger as l
  cross join lateral (select app.can_adjust_points(l.profile_id, l.unit_id) as adjustable) as x
  left join public.activities as a on a.id = l.activity_id
  left join public.team_tasks as t on t.id = l.team_task_id
  where l.profile_id = p_person
    and (p_before is null or l.id < p_before)
    and ((select app.can_see_points(p_person)) or x.adjustable or app.leads_points(l.house_key, l.unit_id))
  order by l.id desc
  limit least(greatest(coalesce(p_limit, 50), 1), 200);
$$;

-- A última versão (20261222100000): a correção aponta para a mesma tarefa.
create or replace function public.adjust_points(p_entry bigint, p_points integer, p_reason text)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  entry public.points_ledger;
  remaining integer;
begin
  select * into entry from public.points_ledger as l where l.id = p_entry for update;
  -- Resposta única para "não existe" e "não pode".
  if entry.id is null or not coalesce(app.can_adjust_points(entry.profile_id, entry.unit_id), false) then
    raise exception 'sem permissão para corrigir' using errcode = 'insufficient_privilege';
  end if;
  if entry.reason = 'adjustment' then
    raise exception 'não se corrige uma correção' using errcode = 'invalid_parameter_value';
  end if;
  if p_reason is null or p_reason not in ('error', 'fraud', 'duplicate') then
    raise exception 'motivo inválido' using errcode = 'invalid_parameter_value';
  end if;
  select entry.points + coalesce(sum(l.points), 0) into remaining from public.points_ledger as l where l.adjusts_id = entry.id;
  if p_points is null or p_points < 1 or p_points > remaining then
    raise exception 'a correção vai de 1 ao que resta do lançamento' using errcode = 'invalid_parameter_value';
  end if;
  insert into public.points_ledger (profile_id, unit_id, house_key, activity_id, team_task_id, points, reason, elective, adjusts_id, adjustment_reason, created_by)
  values (entry.profile_id, entry.unit_id, entry.house_key, entry.activity_id, entry.team_task_id, -p_points, 'adjustment', entry.elective, entry.id, p_reason,
    (select auth.uid()));
  insert into public.audit_log (actor_id, event, target_id, reason) values ((select auth.uid()), 'points_adjusted', entry.profile_id, p_reason);
end;
$$;
