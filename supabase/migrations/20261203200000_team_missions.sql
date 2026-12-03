-- Missões e tarefas de equipe (#430, ADR 0019): trabalho interno de uma equipe, sem catálogo e sem pontos.
-- A API não grava direto: só as funções daqui (security definer, search_path vazio), que travam, conferem a regra e
-- gravam o evento na mesma transação. `team_task_events` é a trilha só-inserção e a evidência de medalha.

-- 1. Tabelas ---------------------------------------------------------------------------------------
create table public.team_missions (
  id uuid primary key default gen_random_uuid(),
  unit_id uuid not null references public.units (id) on delete restrict,
  title text not null check (char_length(title) between 3 and 120),
  description text check (char_length(description) <= 1000),
  owner_id uuid references public.profiles (id) on delete set null,
  due_on date not null,
  status text not null default 'open' check (status in ('open', 'completed', 'cancelled')),
  created_by uuid references public.profiles (id) on delete set null,
  created_at timestamptz not null default now(),
  closed_at timestamptz,
  constraint team_missions_closed_when_not_open check ((status = 'open') = (closed_at is null)),
  unique (id, unit_id)
);

comment on table public.team_missions is 'Missão de uma equipe (ADR 0019). Título e descrição em texto puro: sem dados pessoais.';

create table public.team_tasks (
  id uuid primary key default gen_random_uuid(),
  mission_id uuid not null,
  unit_id uuid not null,
  title text not null check (char_length(title) between 3 and 120),
  description text check (char_length(description) <= 500),
  assignee_id uuid references public.profiles (id) on delete set null,
  assigned_by uuid references public.profiles (id) on delete set null,
  created_by uuid references public.profiles (id) on delete set null,
  due_on date not null,
  status text not null default 'todo' check (status in ('todo', 'doing', 'delivered', 'approved', 'cancelled')),
  delivered_at timestamptz,
  approved_by uuid references public.profiles (id) on delete set null,
  approved_at timestamptz,
  created_at timestamptz not null default now(),
  -- A equipe da tarefa é a da missão (repetida aqui para a RLS não depender de junção).
  foreign key (mission_id, unit_id) references public.team_missions (id, unit_id) on delete restrict,
  constraint team_tasks_approved_has_date check ((status = 'approved') = (approved_at is not null))
);

comment on table public.team_tasks is 'Tarefa de uma missão de equipe (ADR 0019). O quadro é a visão por `status`.';

create table public.team_task_events (
  id bigint generated always as identity primary key,
  unit_id uuid not null,
  mission_id uuid not null,
  task_id uuid,
  event text not null check (event in (
    'mission_created', 'mission_owner_changed', 'mission_due_changed', 'mission_completed', 'mission_cancelled',
    'task_created', 'task_assigned', 'task_reassigned', 'task_unassigned', 'task_refused', 'task_due_changed',
    'task_started', 'task_delivered', 'task_returned', 'task_approved', 'task_cancelled')),
  actor_id uuid,
  subject_id uuid,
  old_due_on date,
  new_due_on date,
  refusal_reason text check (refusal_reason in ('no_time', 'not_my_skill', 'conflict', 'other')),
  created_at timestamptz not null default now(),
  constraint team_task_events_reason_only_on_refusal check ((event = 'task_refused') = (refusal_reason is not null)),
  constraint team_task_events_task_events_have_task check ((event like 'task\_%') = (task_id is not null))
);

comment on table public.team_task_events is
  'Trilha só-inserção das missões (ADR 0019 §6). Sem texto livre; ator e alvo são uuid soltos, como no audit_log.';

create index team_missions_unit_idx on public.team_missions (unit_id);
create index team_missions_owner_idx on public.team_missions (owner_id);
create index team_tasks_mission_idx on public.team_tasks (mission_id);
create index team_tasks_unit_idx on public.team_tasks (unit_id);
create index team_tasks_assignee_idx on public.team_tasks (assignee_id);
create index team_tasks_assigned_by_idx on public.team_tasks (assigned_by);
create index team_tasks_created_by_idx on public.team_tasks (created_by);
create index team_tasks_approved_by_idx on public.team_tasks (approved_by);
create index team_task_events_unit_idx on public.team_task_events (unit_id, id);
create index team_task_events_actor_idx on public.team_task_events (actor_id);
create index team_task_events_subject_idx on public.team_task_events (subject_id);

create or replace function app.tg_team_task_events_append_only()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  raise exception 'team_task_events só aceita inserções' using errcode = 'insufficient_privilege';
end;
$$;
revoke execute on function app.tg_team_task_events_append_only() from public;

create trigger team_task_events_append_only
  before update or delete on public.team_task_events
  for each row execute function app.tg_team_task_events_append_only();
create trigger team_task_events_no_truncate
  before truncate on public.team_task_events
  for each statement execute function app.tg_team_task_events_append_only();

-- 2. Quem pode (única fonte da regra, ADR 0019 §1) -----------------------------------------------------
-- Em conjunto: a RLS avalia uma vez por consulta, não uma vez por linha.
create or replace function app.my_work_teams()
returns setof uuid
language sql
stable
security definer
set search_path = ''
as $$
  select u.id
  from public.units as u
  join public.unit_types as t on t.id = u.type_id
  where t.is_team
    and (select app.is_active_member())
    and (
      exists (select 1 from app.my_scopes() as s where s.role in ('monitor', 'manager') and u.path operator(extensions.<@) s.unit_path)
      or exists (select 1 from public.unit_members as m where m.unit_id = u.id and m.profile_id = (select auth.uid()) and m.left_at is null)
    );
$$;

create or replace function app.is_team_lead(p_team uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select (select app.is_active_member()) and exists (
    select 1
    from public.unit_members as m
    join public.units as u on u.id = m.unit_id
    join public.unit_types as t on t.id = u.type_id
    where m.unit_id = p_team and m.profile_id = (select auth.uid()) and m.left_at is null and m.member_role = 'lead'
      and t.is_team and u.status = 'active'
  );
$$;

create or replace function app.my_run_teams()
returns setof uuid
language sql
stable
security definer
set search_path = ''
as $$
  select u.id
  from public.units as u
  join public.unit_types as t on t.id = u.type_id
  where t.is_team
    and (select app.is_active_member())
    and (
      exists (select 1 from app.my_scopes() as s where s.role in ('monitor', 'manager') and u.path operator(extensions.<@) s.unit_path)
      or app.is_team_lead(u.id)
    );
$$;

create or replace function app.can_see_team_work(p_team uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (select 1 from app.my_work_teams() as t(id) where t.id = p_team);
$$;

create or replace function app.can_run_team(p_team uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (select 1 from app.my_run_teams() as t(id) where t.id = p_team);
$$;

-- Missões que o ex-membro continua vendo: as das tarefas em que segue como responsável.
create or replace function app.my_kept_missions()
returns setof uuid
language sql
stable
security definer
set search_path = ''
as $$
  select k.mission_id from public.team_tasks as k
  where k.assignee_id = (select auth.uid()) and k.status in ('delivered', 'approved') and (select app.is_active_member());
$$;

revoke execute on function app.my_work_teams(), app.is_team_lead(uuid), app.my_run_teams(), app.can_see_team_work(uuid),
  app.can_run_team(uuid), app.my_kept_missions() from public, anon;
grant execute on function app.my_work_teams(), app.is_team_lead(uuid), app.my_run_teams(), app.can_see_team_work(uuid),
  app.can_run_team(uuid), app.my_kept_missions() to authenticated;

-- 3. RLS: só leitura -----------------------------------------------------------------------------------
alter table public.team_missions enable row level security;
alter table public.team_tasks enable row level security;
alter table public.team_task_events enable row level security;

revoke all on public.team_missions, public.team_tasks, public.team_task_events from anon, authenticated;
grant select on public.team_missions, public.team_tasks, public.team_task_events to authenticated;

create policy team_missions_select on public.team_missions for select to authenticated
  using (unit_id in (select app.my_work_teams()) or id in (select app.my_kept_missions()));

create policy team_tasks_select on public.team_tasks for select to authenticated
  using (
    unit_id in (select app.my_work_teams())
    or (assignee_id = (select auth.uid()) and status in ('delivered', 'approved') and (select app.is_active_member()))
  );

-- A trilha inteira é da coordenação e do líder; cada pessoa lê o que fez ou foi sobre ela. O membro comum vê a linha do
-- tempo por função própria (#433), que não expõe recusas.
create policy team_task_events_select on public.team_task_events for select to authenticated
  using (
    (select app.is_active_member())
    and (unit_id in (select app.my_run_teams()) or actor_id = (select auth.uid()) or subject_id = (select auth.uid()))
  );

-- 4. Auxiliares das funções (fora da API) -----------------------------------------------------------------
create or replace function app.log_team_event(
  p_unit uuid, p_mission uuid, p_task uuid, p_event text, p_subject uuid default null,
  p_old_due date default null, p_new_due date default null, p_reason text default null
)
returns void
language sql
security definer
set search_path = ''
as $$
  -- Ator só se a conta ainda existe: a saída por exclusão de conta não grava o uuid como ator de nada novo.
  insert into public.team_task_events (unit_id, mission_id, task_id, event, actor_id, subject_id, old_due_on, new_due_on, refusal_reason)
  values (p_unit, p_mission, p_task, p_event,
    (select u.id from auth.users as u where u.id = (select auth.uid())),
    p_subject, p_old_due, p_new_due, p_reason);
$$;

create or replace function app.check_team_text(p_title text, p_description text, p_max integer)
returns void
language plpgsql
immutable
set search_path = ''
as $$
begin
  if p_title is null or char_length(btrim(p_title)) not between 3 and 120
     or btrim(p_title) ~ '[[:cntrl:]­​-‏‪-‮⁠-⁤⁦-⁩﻿]'
     or char_length(p_description) > p_max
     or regexp_replace(coalesce(p_description, ''), '[\n\r\t]', '', 'g') ~ '[[:cntrl:]‪-‮⁦-⁩]' then
    raise exception 'título ou descrição inválidos' using errcode = 'invalid_parameter_value';
  end if;
end;
$$;

-- Trava a equipe (em modo compartilhado: `add_team_members`, `remove_team_member` e `archive_team` a travam para
-- escrita) e exige que esteja ativa.
create or replace function app.lock_active_team(p_team uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  perform 1 from public.units as u where u.id = p_team and u.status = 'active' for share;
  if not found then
    raise exception 'equipe inválida' using errcode = 'invalid_parameter_value';
  end if;
end;
$$;

-- Vínculo aberto da pessoa na equipe, travado até o fim: uma saída concorrente espera e solta o que se gravar aqui.
-- Sempre ANTES de travar missão ou tarefa (a ordem de quem encerra o vínculo).
create or replace function app.lock_open_member(p_team uuid, p_person uuid)
returns boolean
language plpgsql
security definer
set search_path = ''
as $$
begin
  perform 1 from public.unit_members as m where m.unit_id = p_team and m.profile_id = p_person and m.left_at is null for share;
  return found;
end;
$$;

-- Papel de monitor ou gestor da pessoa que cobre a equipe, travado até o fim: uma revogação concorrente espera.
create or replace function app.lock_coordination(p_team uuid, p_person uuid)
returns boolean
language plpgsql
security definer
set search_path = ''
as $$
begin
  perform 1
  from public.role_assignments as r
  join public.units as scope on scope.id = r.unit_id
  join public.units as team on team.id = p_team
  where r.profile_id = p_person and r.revoked_at is null and r.role in ('monitor', 'manager')
    and team.path operator(extensions.<@) scope.path
  for share of r;
  return found;
end;
$$;

-- Responsável de missão: membro da equipe ou quem a coordena, com a conta ativa.
create or replace function app.check_mission_owner(p_team uuid, p_person uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  if p_person is null or not app.is_active_profile(p_person)
     or not (app.lock_open_member(p_team, p_person) or app.lock_coordination(p_team, p_person)) then
    raise exception 'responsável inválido' using errcode = 'invalid_parameter_value';
  end if;
end;
$$;

create or replace function app.check_task_assignee(p_team uuid, p_person uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  if p_person is null or not app.is_active_profile(p_person) or not app.lock_open_member(p_team, p_person) then
    raise exception 'a tarefa é de quem está na equipe' using errcode = 'invalid_parameter_value';
  end if;
end;
$$;

-- Missão para quem a conduz: confere a permissão, trava equipe, responsável novo e missão aberta.
create or replace function app.lock_mission_to_run(p_mission uuid, p_new_owner uuid default null)
returns public.team_missions
language plpgsql
security definer
set search_path = ''
as $$
declare
  found_mission public.team_missions;
begin
  select * into found_mission from public.team_missions as t where t.id = p_mission;
  if found_mission.id is null or not app.can_run_team(found_mission.unit_id) then
    raise exception 'sem permissão para mexer nesta missão' using errcode = 'insufficient_privilege';
  end if;
  perform app.lock_active_team(found_mission.unit_id);
  -- De novo, já com a equipe travada: líder trocado ou membro removido enquanto se esperava perde o direito.
  if not app.can_run_team(found_mission.unit_id) then
    raise exception 'sem permissão para mexer nesta missão' using errcode = 'insufficient_privilege';
  end if;
  if p_new_owner is not null then
    perform app.check_mission_owner(found_mission.unit_id, p_new_owner);
  end if;
  select * into found_mission from public.team_missions as t where t.id = p_mission for update;
  if found_mission.status <> 'open' then
    raise exception 'a missão está fechada' using errcode = 'invalid_parameter_value';
  end if;
  return found_mission;
end;
$$;

-- Tarefa para escrever: só quem vê o trabalho da equipe (ex-membro não escreve). Trava na ordem equipe, vínculos
-- (o de quem chama e o de `p_person`), missão, tarefa. Quem pode o quê é de cada função.
create or replace function app.lock_team_task(p_task uuid, p_person uuid default null)
returns public.team_tasks
language plpgsql
security definer
set search_path = ''
as $$
declare
  found_task public.team_tasks;
begin
  select * into found_task from public.team_tasks as k where k.id = p_task;
  if found_task.id is null or not app.can_see_team_work(found_task.unit_id) then
    raise exception 'sem permissão para mexer nesta tarefa' using errcode = 'insufficient_privilege';
  end if;
  perform app.lock_active_team(found_task.unit_id);
  perform app.lock_open_member(found_task.unit_id, (select auth.uid()));
  -- De novo, já com a equipe travada; o que exige conduzir a equipe é conferido por quem chama, também depois daqui.
  if not app.can_see_team_work(found_task.unit_id) then
    raise exception 'sem permissão para mexer nesta tarefa' using errcode = 'insufficient_privilege';
  end if;
  if p_person is not null then
    perform app.lock_open_member(found_task.unit_id, p_person);
  end if;
  perform 1 from public.team_missions as t where t.id = found_task.mission_id and t.status = 'open' for update;
  if not found then
    raise exception 'a missão está fechada' using errcode = 'invalid_parameter_value';
  end if;
  select * into found_task from public.team_tasks as k where k.id = p_task for update;
  return found_task;
end;
$$;

-- Prazo e cancelamento: quem conduz a equipe, ou o membro na tarefa que criou para si.
create or replace function app.can_adjust_task(p_task public.team_tasks)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select app.can_run_team((p_task).unit_id) or coalesce(
    (p_task).created_by = (select auth.uid()) and (p_task).assignee_id = (select auth.uid())
    and exists (select 1 from public.unit_members as m
      where m.unit_id = (p_task).unit_id and m.profile_id = (select auth.uid()) and m.left_at is null),
    false);
$$;

revoke execute on function
  app.log_team_event(uuid, uuid, uuid, text, uuid, date, date, text), app.check_team_text(text, text, integer),
  app.lock_active_team(uuid), app.lock_open_member(uuid, uuid), app.lock_coordination(uuid, uuid), app.check_mission_owner(uuid, uuid),
  app.check_task_assignee(uuid, uuid), app.lock_mission_to_run(uuid, uuid), app.lock_team_task(uuid, uuid),
  app.can_adjust_task(public.team_tasks)
from public, anon, authenticated;

-- 5. Missões -------------------------------------------------------------------------------------------
create or replace function public.create_team_mission(p_team uuid, p_title text, p_description text, p_owner uuid, p_due date)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  new_id uuid;
begin
  if p_team is null or not app.can_run_team(p_team) then
    raise exception 'sem permissão para criar missão nesta equipe' using errcode = 'insufficient_privilege';
  end if;
  perform app.check_team_text(p_title, p_description, 1000);
  if p_due is null then
    raise exception 'a missão precisa de prazo' using errcode = 'invalid_parameter_value';
  end if;
  perform app.lock_active_team(p_team);
  if not app.can_run_team(p_team) then
    raise exception 'sem permissão para criar missão nesta equipe' using errcode = 'insufficient_privilege';
  end if;
  perform app.check_mission_owner(p_team, p_owner);
  insert into public.team_missions (unit_id, title, description, owner_id, due_on, created_by)
  values (p_team, btrim(p_title), nullif(btrim(p_description), ''), p_owner, p_due, (select auth.uid()))
  returning id into new_id;
  perform app.log_team_event(p_team, new_id, null, 'mission_created', p_owner, null, p_due);
  return new_id;
end;
$$;

-- `p_owner` nulo mantém o responsável como está.
create or replace function public.update_team_mission(p_mission uuid, p_title text, p_description text, p_owner uuid, p_due date)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  mission public.team_missions;
begin
  mission := app.lock_mission_to_run(p_mission, p_owner);
  perform app.check_team_text(p_title, p_description, 1000);
  if p_due is null then
    raise exception 'a missão precisa de prazo' using errcode = 'invalid_parameter_value';
  end if;
  update public.team_missions as t
  set title = btrim(p_title), description = nullif(btrim(p_description), ''), owner_id = coalesce(p_owner, t.owner_id), due_on = p_due
  where t.id = p_mission;
  if p_owner is not null and p_owner is distinct from mission.owner_id then
    perform app.log_team_event(mission.unit_id, p_mission, null, 'mission_owner_changed', p_owner);
  end if;
  if p_due <> mission.due_on then
    perform app.log_team_event(mission.unit_id, p_mission, null, 'mission_due_changed', coalesce(p_owner, mission.owner_id), mission.due_on, p_due);
  end if;
end;
$$;

create or replace function public.complete_team_mission(p_mission uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  mission public.team_missions;
begin
  mission := app.lock_mission_to_run(p_mission);
  if exists (select 1 from public.team_tasks as k where k.mission_id = p_mission and k.status in ('todo', 'doing', 'delivered')) then
    raise exception 'a missão ainda tem tarefas em aberto' using errcode = 'invalid_parameter_value';
  end if;
  update public.team_missions set status = 'completed', closed_at = now() where id = p_mission;
  perform app.log_team_event(mission.unit_id, p_mission, null, 'mission_completed', mission.owner_id);
end;
$$;

create or replace function public.cancel_team_mission(p_mission uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  mission public.team_missions;
  task record;
begin
  mission := app.lock_mission_to_run(p_mission);
  for task in
    update public.team_tasks as k set status = 'cancelled'
    where k.mission_id = p_mission and k.status in ('todo', 'doing', 'delivered')
    returning k.id, k.assignee_id
  loop
    perform app.log_team_event(mission.unit_id, p_mission, task.id, 'task_cancelled', task.assignee_id);
  end loop;
  update public.team_missions set status = 'cancelled', closed_at = now() where id = p_mission;
  perform app.log_team_event(mission.unit_id, p_mission, null, 'mission_cancelled', mission.owner_id);
end;
$$;

-- 6. Tarefas -------------------------------------------------------------------------------------------
create or replace function public.create_team_task(p_mission uuid, p_title text, p_description text, p_assignee uuid, p_due date)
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
  perform app.lock_active_team(mission.unit_id);
  if not app.can_see_team_work(mission.unit_id) or not (app.can_run_team(mission.unit_id) or p_assignee is not distinct from caller) then
    raise exception 'sem permissão para criar esta tarefa' using errcode = 'insufficient_privilege';
  end if;
  perform app.check_task_assignee(mission.unit_id, p_assignee);
  perform 1 from public.team_missions as t where t.id = p_mission and t.status = 'open' for update;
  if not found then
    raise exception 'a missão está fechada' using errcode = 'invalid_parameter_value';
  end if;
  insert into public.team_tasks (mission_id, unit_id, title, description, assignee_id, assigned_by, created_by, due_on)
  values (p_mission, mission.unit_id, btrim(p_title), nullif(btrim(p_description), ''), p_assignee, caller, caller, p_due)
  returning id into new_id;
  perform app.log_team_event(mission.unit_id, p_mission, new_id, 'task_created', p_assignee, null, p_due);
  perform app.log_team_event(mission.unit_id, p_mission, new_id, 'task_assigned', p_assignee);
  return new_id;
end;
$$;

create or replace function public.reassign_team_task(p_task uuid, p_assignee uuid)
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
    raise exception 'sem permissão para reatribuir' using errcode = 'insufficient_privilege';
  end if;
  if task.status not in ('todo', 'doing') or p_assignee is not distinct from task.assignee_id then
    raise exception 'não há o que reatribuir' using errcode = 'invalid_parameter_value';
  end if;
  perform app.check_task_assignee(task.unit_id, p_assignee);
  update public.team_tasks set assignee_id = p_assignee, assigned_by = (select auth.uid()), status = 'todo' where id = p_task;
  perform app.log_team_event(task.unit_id, task.mission_id, p_task, 'task_reassigned', p_assignee);
end;
$$;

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
  if p_due is null or task.status in ('approved', 'cancelled') then
    raise exception 'prazo inválido' using errcode = 'invalid_parameter_value';
  end if;
  if p_due <> task.due_on then
    update public.team_tasks set due_on = p_due where id = p_task;
    perform app.log_team_event(task.unit_id, task.mission_id, p_task, 'task_due_changed', task.assignee_id, task.due_on, p_due);
  end if;
end;
$$;

create or replace function public.start_team_task(p_task uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  task public.team_tasks;
begin
  task := app.lock_team_task(p_task);
  if task.assignee_id is distinct from (select auth.uid()) then
    raise exception 'só o responsável inicia' using errcode = 'insufficient_privilege';
  end if;
  if task.status <> 'todo' then
    raise exception 'a tarefa não está em A fazer' using errcode = 'invalid_parameter_value';
  end if;
  update public.team_tasks set status = 'doing' where id = p_task;
  perform app.log_team_event(task.unit_id, task.mission_id, p_task, 'task_started', task.assignee_id);
end;
$$;

create or replace function public.deliver_team_task(p_task uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  task public.team_tasks;
begin
  task := app.lock_team_task(p_task);
  if task.assignee_id is distinct from (select auth.uid()) then
    raise exception 'só o responsável entrega' using errcode = 'insufficient_privilege';
  end if;
  if task.status <> 'doing' then
    raise exception 'a tarefa não está em Fazendo' using errcode = 'invalid_parameter_value';
  end if;
  update public.team_tasks set status = 'delivered', delivered_at = now() where id = p_task;
  perform app.log_team_event(task.unit_id, task.mission_id, p_task, 'task_delivered', task.assignee_id);
end;
$$;

create or replace function public.approve_team_task(p_task uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  task public.team_tasks;
begin
  task := app.lock_team_task(p_task);
  -- Ninguém aprova a própria.
  if not app.can_run_team(task.unit_id) or task.assignee_id is not distinct from (select auth.uid()) then
    raise exception 'sem permissão para aprovar' using errcode = 'insufficient_privilege';
  end if;
  if task.status <> 'delivered' then
    raise exception 'a tarefa não está entregue' using errcode = 'invalid_parameter_value';
  end if;
  update public.team_tasks set status = 'approved', approved_by = (select auth.uid()), approved_at = now() where id = p_task;
  perform app.log_team_event(task.unit_id, task.mission_id, p_task, 'task_approved', task.assignee_id);
end;
$$;

create or replace function public.return_team_task(p_task uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  task public.team_tasks;
  still_member boolean;
begin
  task := app.lock_team_task(p_task, (select k.assignee_id from public.team_tasks as k where k.id = p_task));
  if not app.can_run_team(task.unit_id) or task.assignee_id is not distinct from (select auth.uid()) then
    raise exception 'sem permissão para devolver' using errcode = 'insufficient_privilege';
  end if;
  if task.status <> 'delivered' then
    raise exception 'a tarefa não está entregue' using errcode = 'invalid_parameter_value';
  end if;
  -- Quem já saiu da equipe não recebe de volta: a tarefa vai para redistribuir.
  still_member := task.assignee_id is not null and app.lock_open_member(task.unit_id, task.assignee_id);
  update public.team_tasks
  set status = case when still_member then 'doing' else 'todo' end,
      assignee_id = case when still_member then assignee_id end,
      delivered_at = null
  where id = p_task;
  perform app.log_team_event(task.unit_id, task.mission_id, p_task, 'task_returned', task.assignee_id);
  if not still_member then
    perform app.log_team_event(task.unit_id, task.mission_id, p_task, 'task_unassigned', task.assignee_id);
  end if;
end;
$$;

create or replace function public.refuse_team_task(p_task uuid, p_reason text)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  caller uuid := (select auth.uid());
  task public.team_tasks;
begin
  task := app.lock_team_task(p_task);
  if task.assignee_id is distinct from caller or task.assigned_by is not distinct from caller then
    raise exception 'só se recusa a tarefa recebida de outra pessoa' using errcode = 'insufficient_privilege';
  end if;
  if p_reason is null or p_reason not in ('no_time', 'not_my_skill', 'conflict', 'other') or task.status not in ('todo', 'doing') then
    raise exception 'recusa inválida' using errcode = 'invalid_parameter_value';
  end if;
  -- `assigned_by` fica: é para quem distribuiu que a tarefa volta.
  update public.team_tasks set status = 'todo', assignee_id = null where id = p_task;
  perform app.log_team_event(task.unit_id, task.mission_id, p_task, 'task_refused', caller, null, null, p_reason);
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
  if task.status in ('approved', 'cancelled') then
    raise exception 'a tarefa não pode mais ser cancelada' using errcode = 'invalid_parameter_value';
  end if;
  update public.team_tasks set status = 'cancelled' where id = p_task;
  perform app.log_team_event(task.unit_id, task.mission_id, p_task, 'task_cancelled', task.assignee_id);
end;
$$;

revoke execute on function
  public.create_team_mission(uuid, text, text, uuid, date), public.update_team_mission(uuid, text, text, uuid, date),
  public.complete_team_mission(uuid), public.cancel_team_mission(uuid),
  public.create_team_task(uuid, text, text, uuid, date), public.reassign_team_task(uuid, uuid),
  public.set_team_task_due(uuid, date), public.start_team_task(uuid), public.deliver_team_task(uuid),
  public.approve_team_task(uuid), public.return_team_task(uuid), public.refuse_team_task(uuid, text),
  public.cancel_team_task(uuid)
from public, anon;
grant execute on function
  public.create_team_mission(uuid, text, text, uuid, date), public.update_team_mission(uuid, text, text, uuid, date),
  public.complete_team_mission(uuid), public.cancel_team_mission(uuid),
  public.create_team_task(uuid, text, text, uuid, date), public.reassign_team_task(uuid, uuid),
  public.set_team_task_due(uuid, date), public.start_team_task(uuid), public.deliver_team_task(uuid),
  public.approve_team_task(uuid), public.return_team_task(uuid), public.refuse_team_task(uuid, text),
  public.cancel_team_task(uuid)
to authenticated;

-- 7. Saída da equipe e exclusão da conta (ADR 0019 §5 e §6) ------------------------------------------------
create or replace function app.release_team_work(p_team uuid, p_person uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  item record;
begin
  for item in
    update public.team_tasks as k set status = 'todo', assignee_id = null
    where k.unit_id = p_team and k.assignee_id = p_person and k.status in ('todo', 'doing')
    returning k.id, k.mission_id
  loop
    perform app.log_team_event(p_team, item.mission_id, item.id, 'task_unassigned', p_person);
  end loop;
  for item in
    update public.team_missions as t set owner_id = null
    where t.unit_id = p_team and t.owner_id = p_person and t.status = 'open'
    returning t.id
  loop
    perform app.log_team_event(p_team, item.id, null, 'mission_owner_changed');
  end loop;
end;
$$;

create or replace function app.tg_unit_members_release_team_work()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  perform app.release_team_work(old.unit_id, old.profile_id);
  return null;
end;
$$;

create trigger unit_members_release_team_work
  after update of left_at on public.unit_members
  for each row when (old.left_at is null and new.left_at is not null)
  execute function app.tg_unit_members_release_team_work();
create trigger unit_members_release_team_work_on_delete
  after delete on public.unit_members
  for each row when (old.left_at is null)
  execute function app.tg_unit_members_release_team_work();

-- Papel de coordenação revogado: as missões abertas de quem deixou de coordenar a equipe e não é membro ficam sem
-- responsável.
create or replace function app.tg_role_assignments_release_missions()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  item record;
begin
  for item in
    update public.team_missions as t set owner_id = null
    from public.units as team, public.units as scope
    where t.owner_id = old.profile_id and t.status = 'open' and team.id = t.unit_id and scope.id = old.unit_id
      and team.path operator(extensions.<@) scope.path
      and not exists (select 1 from public.unit_members as m
        where m.unit_id = t.unit_id and m.profile_id = old.profile_id and m.left_at is null)
      and not exists (select 1 from public.role_assignments as r join public.units as other on other.id = r.unit_id
        where r.profile_id = old.profile_id and r.revoked_at is null and r.role in ('monitor', 'manager')
          and team.path operator(extensions.<@) other.path)
    returning t.id, t.unit_id
  loop
    perform app.log_team_event(item.unit_id, item.id, null, 'mission_owner_changed');
  end loop;
  return null;
end;
$$;

create trigger role_assignments_release_missions
  after update of revoked_at on public.role_assignments
  for each row when (old.revoked_at is null and new.revoked_at is not null and old.role in ('monitor', 'manager'))
  execute function app.tg_role_assignments_release_missions();

-- Antes de o perfil sumir: solta o que está em aberto e tira TODAS as referências de uma vez. Deixar para as FKs
-- (`set null`, uma coluna por vez) quebra quando a mesma linha cita a pessoa em mais de uma.
create or replace function app.tg_profiles_forget_team_work()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  team uuid;
begin
  -- Mesma ordem de travas das funções de tarefa: primeiro os vínculos, depois missões e tarefas.
  perform 1 from public.unit_members as m where m.profile_id = old.id for update;
  for team in
    select k.unit_id from public.team_tasks as k where k.assignee_id = old.id
    union
    select t.unit_id from public.team_missions as t where t.owner_id = old.id
  loop
    perform app.release_team_work(team, old.id);
  end loop;
  update public.team_tasks as k
  set assignee_id = nullif(k.assignee_id, old.id), assigned_by = nullif(k.assigned_by, old.id),
      created_by = nullif(k.created_by, old.id), approved_by = nullif(k.approved_by, old.id)
  where old.id in (k.assignee_id, k.assigned_by, k.created_by, k.approved_by);
  update public.team_missions as t
  set owner_id = nullif(t.owner_id, old.id), created_by = nullif(t.created_by, old.id)
  where old.id in (t.owner_id, t.created_by);
  return old;
end;
$$;

create trigger profiles_forget_team_work
  before delete on public.profiles
  for each row execute function app.tg_profiles_forget_team_work();

revoke execute on function app.release_team_work(uuid, uuid), app.tg_unit_members_release_team_work(),
  app.tg_role_assignments_release_missions(), app.tg_profiles_forget_team_work() from public, anon, authenticated;

-- 8. "Baixar meus dados" -----------------------------------------------------------------------------------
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
    ), '[]'::jsonb)
  );
end;
$$;
