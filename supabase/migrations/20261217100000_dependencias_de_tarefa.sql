-- Dependências entre tarefas e "Começa em" (#719, ADR 0024). Uma tarefa espera outras da mesma missão terminarem
-- ("terminar → começar"). Sem ciclo, no máximo 10 anteriores, escrita só por função, leitura de quem vê a equipe.

-- 1. Regras de produto num lugar só (P1, P2) ----------------------------------------------------------------
-- P1: a anterior "terminou" quando está entregue ou aprovada. A tela usa a mesma regra (FINISHED_STATUSES).
create or replace function app.team_task_is_finished(p_status text)
returns boolean
language sql
immutable
set search_path = ''
as $$
  select p_status in ('delivered', 'approved');
$$;

-- P2: iniciar espera as anteriores. Devolver `false` aqui faz da espera só um aviso na tela.
create or replace function app.team_task_must_wait()
returns boolean
language sql
immutable
set search_path = ''
as $$
  select true;
$$;

revoke execute on function app.team_task_is_finished(text), app.team_task_must_wait() from public, anon, authenticated;

-- 2. Dados ---------------------------------------------------------------------------------------------------
-- Início opcional; vazio, a tela calcula (ADR 0024 §2). Não gera evento: é planejamento, o compromisso é o prazo.
alter table public.team_tasks add column starts_on date;
alter table public.team_tasks add constraint team_tasks_starts_before_due check (starts_on is null or starts_on <= due_on);
-- Para a chave composta das dependências: as duas pontas na mesma missão.
alter table public.team_tasks add constraint team_tasks_id_mission_key unique (id, mission_id);

create table public.team_task_dependencies (
  task_id uuid not null,
  depends_on uuid not null,
  mission_id uuid not null,
  unit_id uuid not null,
  created_by uuid references public.profiles (id) on delete set null,
  created_at timestamptz not null default now(),
  primary key (task_id, depends_on),
  constraint team_task_dependencies_not_self check (task_id <> depends_on),
  foreign key (task_id, mission_id) references public.team_tasks (id, mission_id) on delete cascade,
  foreign key (depends_on, mission_id) references public.team_tasks (id, mission_id) on delete cascade,
  foreign key (mission_id, unit_id) references public.team_missions (id, unit_id) on delete cascade
);
create index team_task_dependencies_depends_on_idx on public.team_task_dependencies (depends_on);
create index team_task_dependencies_mission_idx on public.team_task_dependencies (mission_id);

comment on table public.team_task_dependencies is
  'Tarefa que espera outra da mesma missão terminar (ADR 0024). Escrita só por add_/remove_team_task_dependency.';

-- Os eventos de dependência apontam para a outra tarefa; a lista fechada de eventos ganha os dois novos.
alter table public.team_task_events add column related_task_id uuid;
alter table public.team_task_events drop constraint team_task_events_event_check;
alter table public.team_task_events add constraint team_task_events_event_check check (event in (
  'mission_created', 'mission_owner_changed', 'mission_due_changed', 'mission_completed', 'mission_cancelled',
  'task_created', 'task_assigned', 'task_reassigned', 'task_unassigned', 'task_refused', 'task_due_changed',
  'task_started', 'task_delivered', 'task_returned', 'task_approved', 'task_cancelled',
  'task_dependency_added', 'task_dependency_removed'));
alter table public.team_task_events add constraint team_task_events_related_only_on_dependency
  check ((event in ('task_dependency_added', 'task_dependency_removed')) = (related_task_id is not null));

-- 3. Acesso --------------------------------------------------------------------------------------------------
alter table public.team_task_dependencies enable row level security;
revoke all on public.team_task_dependencies from anon, authenticated;
grant select on public.team_task_dependencies to authenticated;
create policy team_task_dependencies_select on public.team_task_dependencies for select to authenticated
  using (unit_id in (select app.my_work_teams()));

-- 4. Funções -------------------------------------------------------------------------------------------------
create or replace function app.log_dependency_event(p_task public.team_tasks, p_event text, p_related uuid)
returns void
language sql
security definer
set search_path = ''
as $$
  -- Ator só se a conta ainda existe, como em app.log_team_event.
  insert into public.team_task_events (unit_id, mission_id, task_id, event, actor_id, related_task_id)
  values ((p_task).unit_id, (p_task).mission_id, (p_task).id, p_event,
    (select u.id from auth.users as u where u.id = (select auth.uid())), p_related);
$$;

-- Trava a seguinte (e, por `lock_team_task`, a equipe e a missão: quem liga ao mesmo tempo espera, e o ciclo não
-- escapa) e a anterior, e confere que quem chama pode ajustar as duas (P5: o membro, só as que criou para si).
create or replace function app.lock_dependency_pair(p_task uuid, p_depends_on uuid)
returns public.team_tasks[]
language plpgsql
security definer
set search_path = ''
as $$
declare
  task public.team_tasks;
  before public.team_tasks;
begin
  task := app.lock_team_task(p_task);
  select * into before from public.team_tasks as k where k.id = p_depends_on for update;
  if before.id is null or before.mission_id <> task.mission_id then
    raise exception 'as duas tarefas precisam ser da mesma missão' using errcode = 'invalid_parameter_value';
  end if;
  if not (app.can_adjust_task(task) and app.can_adjust_task(before)) then
    raise exception 'sem permissão para ligar estas tarefas' using errcode = 'insufficient_privilege';
  end if;
  return array[task, before];
end;
$$;

create or replace function public.add_team_task_dependency(p_task uuid, p_depends_on uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  pair public.team_tasks[];
begin
  if p_task = p_depends_on then
    raise exception 'uma tarefa não depende de si mesma' using errcode = 'invalid_parameter_value';
  end if;
  pair := app.lock_dependency_pair(p_task, p_depends_on);
  if pair[1].status <> 'todo' then
    raise exception 'só tarefa em A fazer ganha anterior' using errcode = 'invalid_parameter_value';
  end if;
  if pair[2].status = 'cancelled' then
    raise exception 'tarefa cancelada não vira anterior' using errcode = 'invalid_parameter_value';
  end if;
  if exists (select 1 from public.team_task_dependencies as d where d.task_id = p_task and d.depends_on = p_depends_on) then
    raise exception 'as tarefas já estão ligadas' using errcode = 'invalid_parameter_value';
  end if;
  if (select count(*) from public.team_task_dependencies as d where d.task_id = p_task) >= 10 then
    raise exception 'no máximo 10 anteriores por tarefa' using errcode = 'invalid_parameter_value';
  end if;
  -- Ciclo: a anterior (ou alguma anterior dela) já espera a seguinte.
  if exists (
    with recursive upstream (id) as (
      select d.depends_on from public.team_task_dependencies as d where d.task_id = p_depends_on
      union
      select d.depends_on from public.team_task_dependencies as d join upstream as u on d.task_id = u.id
    )
    select 1 from upstream where id = p_task
  ) then
    raise exception 'a ligação criaria um ciclo' using errcode = 'invalid_parameter_value';
  end if;
  insert into public.team_task_dependencies (task_id, depends_on, mission_id, unit_id, created_by)
  values (p_task, p_depends_on, pair[1].mission_id, pair[1].unit_id,
    (select u.id from auth.users as u where u.id = (select auth.uid())));
  perform app.log_dependency_event(pair[1], 'task_dependency_added', p_depends_on);
end;
$$;

create or replace function public.remove_team_task_dependency(p_task uuid, p_depends_on uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  pair public.team_tasks[];
begin
  pair := app.lock_dependency_pair(p_task, p_depends_on);
  if pair[1].status = 'approved' then
    raise exception 'tarefa aprovada não perde anterior' using errcode = 'invalid_parameter_value';
  end if;
  delete from public.team_task_dependencies as d where d.task_id = p_task and d.depends_on = p_depends_on;
  if not found then
    raise exception 'as tarefas não estão ligadas' using errcode = 'invalid_parameter_value';
  end if;
  perform app.log_dependency_event(pair[1], 'task_dependency_removed', p_depends_on);
end;
$$;

-- "Começa em" (P3): quem pode mudar o prazo; nulo limpa.
create or replace function public.set_team_task_start(p_task uuid, p_start date)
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
    raise exception 'sem permissão para mudar o início' using errcode = 'insufficient_privilege';
  end if;
  if task.status in ('approved', 'cancelled') then
    raise exception 'a tarefa está fechada' using errcode = 'invalid_parameter_value';
  end if;
  if p_start > task.due_on then
    raise exception 'o início não passa do prazo' using errcode = 'invalid_parameter_value';
  end if;
  update public.team_tasks set starts_on = p_start where id = p_task;
end;
$$;

-- Iniciar (ADR 0019 §3) agora espera as anteriores (P2), com os títulos na mensagem.
create or replace function public.start_team_task(p_task uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  task public.team_tasks;
  waiting text;
begin
  task := app.lock_team_task(p_task);
  if task.assignee_id is distinct from (select auth.uid()) then
    raise exception 'só o responsável inicia' using errcode = 'insufficient_privilege';
  end if;
  if task.status <> 'todo' then
    raise exception 'a tarefa não está em A fazer' using errcode = 'invalid_parameter_value';
  end if;
  if app.team_task_must_wait() then
    select string_agg(b.title, ', ' order by b.title) into waiting
    from public.team_task_dependencies as d
    join public.team_tasks as b on b.id = d.depends_on
    where d.task_id = p_task and b.status <> 'cancelled' and not app.team_task_is_finished(b.status);
    if waiting is not null then
      raise exception 'a tarefa espera: %', waiting using errcode = 'invalid_parameter_value';
    end if;
  end if;
  update public.team_tasks set status = 'doing' where id = p_task;
  perform app.log_team_event(task.unit_id, task.mission_id, p_task, 'task_started', task.assignee_id);
end;
$$;

revoke execute on function app.log_dependency_event(public.team_tasks, text, uuid), app.lock_dependency_pair(uuid, uuid)
from public, anon, authenticated;
revoke execute on function
  public.add_team_task_dependency(uuid, uuid), public.remove_team_task_dependency(uuid, uuid),
  public.set_team_task_start(uuid, date)
from public, anon;
grant execute on function
  public.add_team_task_dependency(uuid, uuid), public.remove_team_task_dependency(uuid, uuid),
  public.set_team_task_start(uuid, date)
to authenticated;
