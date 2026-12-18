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
  -- Inexistente responde como o de outra equipe (42501): a resposta não revela se o uuid existe.
  if item_task is null then
    raise exception 'sem permissão para mexer nesta tarefa' using errcode = 'insufficient_privilege';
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
    raise exception 'sem permissão para mexer nesta tarefa' using errcode = 'insufficient_privilege';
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

-- 5. Linha do tempo --------------------------------------------------------------------------------------------
-- `team_timeline` devolve também o título do subitem dos eventos de subitem; nulo quando ele já foi tirado, e a tela
-- diz "Subitem removido". O tipo de retorno muda, então a função é recriada. O corpo é o da última versão, a do #717
-- (20261216710000), que esconde proposta e recusa de proposta de quem não conduz nem é o autor; só `item_title` entra.
drop function public.team_timeline(uuid, uuid, bigint, integer);
create function public.team_timeline(p_team uuid, p_mission uuid default null, p_before bigint default null, p_limit integer default 30)
returns table (
  id bigint, created_at timestamptz, mission_id uuid, task_id uuid, event text,
  actor_id uuid, actor_name_enc text, subject_id uuid, subject_name_enc text,
  old_due_on date, new_due_on date, refusal_reason text, item_title text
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
      case when p.runs or p.own then p.refusal_reason end as refusal_reason,
      p.related_item_id
    from page as p
  )
  select s.id, s.created_at, s.mission_id, s.task_id, s.event,
    s.actor_id, a.display_name_enc, s.subject_id, t.display_name_enc,
    s.old_due_on, s.new_due_on, s.refusal_reason, i.title
  from shown as s
  left join public.profiles as a on a.id = s.actor_id and app.is_active_profile(a.id)
  left join public.profiles as t on t.id = s.subject_id and app.is_active_profile(t.id)
  left join public.team_task_items as i on i.id = s.related_item_id
  order by s.id desc;
$$;
revoke execute on function public.team_timeline(uuid, uuid, bigint, integer) from public, anon;
grant execute on function public.team_timeline(uuid, uuid, bigint, integer) to authenticated;
