-- Subitens (checklist) das tarefas de equipe (#719, ADR 0025 §1).
-- Até 20 por tarefa, sem responsável nem prazo. Marcam o responsável, o líder e a coordenação (T2), e cada marca é um
-- evento que conta (T3). A lista é editada por quem pode ajustar a tarefa (ADR 0019 §7). Escrita só por função.

-- 1. Tabela --------------------------------------------------------------------------------------------------
create table public.team_task_items (
  id uuid primary key default gen_random_uuid(),
  task_id uuid not null,
  mission_id uuid not null,
  unit_id uuid not null,
  position integer not null check (position > 0),
  title text not null check (char_length(title) between 1 and 120 and title = btrim(title)),
  done_at timestamptz,
  done_by uuid references public.profiles (id) on delete set null,
  created_by uuid references public.profiles (id) on delete set null,
  created_at timestamptz not null default now(),
  -- Quem marcou só existe enquanto o subitem está feito (vira nulo também na exclusão da conta).
  constraint team_task_items_done_by_only_when_done check (done_at is not null or done_by is null),
  constraint team_task_items_position_key unique (task_id, position),
  foreign key (task_id, mission_id) references public.team_tasks (id, mission_id) on delete cascade,
  foreign key (mission_id, unit_id) references public.team_missions (id, unit_id) on delete cascade
);
create index team_task_items_mission_idx on public.team_task_items (mission_id);
-- A exclusão da conta põe `done_by` e `created_by` em nulo: sem índice, varreria a tabela (guarda de índices em FK).
create index team_task_items_done_by_idx on public.team_task_items (done_by);
create index team_task_items_created_by_idx on public.team_task_items (created_by);

comment on table public.team_task_items is
  'Subitens (checklist) de uma tarefa de equipe (ADR 0025). Escrita só por add_/remove_team_task_item e set_team_task_item_done.';

-- 2. Eventos -------------------------------------------------------------------------------------------------
-- Marcar e desmarcar apontam para o subitem (uuid solto: o evento fica se o subitem sair). A lista fechada parte da do
-- #723 (20261217100000), que já repete os três do #717; nenhum evento anterior sai.
alter table public.team_task_events add column related_item_id uuid;
alter table public.team_task_events drop constraint team_task_events_event_check;
alter table public.team_task_events add constraint team_task_events_event_check check (event in (
  'mission_created', 'mission_owner_changed', 'mission_due_changed', 'mission_completed', 'mission_cancelled',
  'task_created', 'task_assigned', 'task_reassigned', 'task_unassigned', 'task_refused', 'task_due_changed',
  'task_started', 'task_delivered', 'task_returned', 'task_approved', 'task_cancelled',
  'task_proposed', 'task_proposal_accepted', 'task_proposal_rejected',
  'task_dependency_added', 'task_dependency_removed', 'task_approval_required', 'task_approval_not_required',
  'task_item_done', 'task_item_undone'));
alter table public.team_task_events add constraint team_task_events_related_item_only_on_item
  check ((event in ('task_item_done', 'task_item_undone')) = (related_item_id is not null));

-- 3. Acesso --------------------------------------------------------------------------------------------------
-- Lê quem vê o trabalho da equipe, como as dependências (ADR 0024 §4).
alter table public.team_task_items enable row level security;
revoke all on public.team_task_items from anon, authenticated;
grant select on public.team_task_items to authenticated;
create policy team_task_items_select on public.team_task_items for select to authenticated
  using (unit_id in (select app.my_work_teams()));

-- 4. Funções -------------------------------------------------------------------------------------------------
-- Recusa mexer nos subitens de tarefa fechada ou só proposta (a tarefa já está travada por quem chama).
create or replace function app.check_task_open_for_items(p_task public.team_tasks)
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  if (p_task).status not in ('todo', 'doing', 'delivered') then
    raise exception 'a tarefa está fechada' using errcode = 'invalid_parameter_value';
  end if;
end;
$$;

create or replace function public.add_team_task_item(p_task uuid, p_title text)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  task public.team_tasks;
  clean text := btrim(coalesce(p_title, ''));
  item uuid;
begin
  task := app.lock_team_task(p_task);
  if not app.can_adjust_task(task) then
    raise exception 'sem permissão para mudar os subitens' using errcode = 'insufficient_privilege';
  end if;
  perform app.check_task_open_for_items(task);
  if char_length(clean) not between 1 and 120 then
    raise exception 'o subitem precisa de 1 a 120 letras' using errcode = 'invalid_parameter_value';
  end if;
  if (select count(*) from public.team_task_items where task_id = p_task) >= 20 then
    raise exception 'no máximo 20 subitens por tarefa' using errcode = 'invalid_parameter_value';
  end if;
  insert into public.team_task_items (task_id, mission_id, unit_id, position, title, created_by)
  values (p_task, task.mission_id, task.unit_id,
    coalesce((select max(position) from public.team_task_items where task_id = p_task), 0) + 1, clean,
    (select u.id from auth.users as u where u.id = (select auth.uid())))
  returning id into item;
  return item;
end;
$$;

create or replace function public.remove_team_task_item(p_item uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  task public.team_tasks;
  item_task uuid := (select i.task_id from public.team_task_items as i where i.id = p_item);
begin
  if item_task is null then
    raise exception 'subitem não encontrado' using errcode = 'invalid_parameter_value';
  end if;
  task := app.lock_team_task(item_task);
  if not app.can_adjust_task(task) then
    raise exception 'sem permissão para mudar os subitens' using errcode = 'insufficient_privilege';
  end if;
  perform app.check_task_open_for_items(task);
  delete from public.team_task_items where id = p_item;
end;
$$;

-- Marcar ou desmarcar (T2, T3): o responsável, o líder e a coordenação. Marcar de novo não faz nada nem grava evento.
create or replace function public.set_team_task_item_done(p_item uuid, p_done boolean)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  task public.team_tasks;
  item public.team_task_items;
  me uuid := (select auth.uid());
  actor uuid := (select u.id from auth.users as u where u.id = (select auth.uid()));
begin
  select * into item from public.team_task_items where id = p_item;
  if item.id is null then
    raise exception 'subitem não encontrado' using errcode = 'invalid_parameter_value';
  end if;
  task := app.lock_team_task(item.task_id);
  if task.assignee_id is distinct from me and not app.can_run_team(task.unit_id) then
    raise exception 'só o responsável, o líder e a coordenação marcam' using errcode = 'insufficient_privilege';
  end if;
  perform app.check_task_open_for_items(task);
  select * into item from public.team_task_items where id = p_item for update;
  if p_done is null or p_done = (item.done_at is not null) then
    return;
  end if;
  update public.team_task_items
  set done_at = case when p_done then now() end,
      done_by = case when p_done then actor end
  where id = p_item;
  insert into public.team_task_events (unit_id, mission_id, task_id, event, actor_id, related_item_id)
  values (task.unit_id, task.mission_id, task.id, case when p_done then 'task_item_done' else 'task_item_undone' end,
    actor, p_item);
end;
$$;

revoke execute on function app.check_task_open_for_items(public.team_tasks) from public, anon, authenticated;
revoke execute on function
  public.add_team_task_item(uuid, text), public.remove_team_task_item(uuid), public.set_team_task_item_done(uuid, boolean)
from public, anon;
grant execute on function
  public.add_team_task_item(uuid, text), public.remove_team_task_item(uuid), public.set_team_task_item_done(uuid, boolean)
to authenticated;
