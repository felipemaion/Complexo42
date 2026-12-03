-- Linha do tempo da equipe e da missão (#433, ADR 0019 §4 e §7). Quem conduz a equipe vê o detalhe. O membro comum não
-- vê quem foi responsável: recusa e saída viram o mesmo "voltou para redistribuir", sem ator, alvo nem motivo; o alvo de
-- terceiros não volta, nem o ator quando é o próprio alvo. O que a pessoa fez ou foi sobre ela, ela vê. Sem permissão a
-- lista vem vazia. Paginada por id, do mais novo para o mais antigo.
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

revoke execute on function public.team_timeline(uuid, uuid, bigint, integer) from public, anon;
grant execute on function public.team_timeline(uuid, uuid, bigint, integer) to authenticated;
