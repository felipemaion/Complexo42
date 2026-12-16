-- "Para fazer agora" (#678): quantos itens de cada fila esperam por quem chama. Cada contagem repete o recorte da própria
-- fila (list_waitlist, message_reports_to_review, approve_team_task, list_academy_pending, team_swaps_to_decide,
-- decide_skill_suggestion): security definer porque as filas também são, e a função só devolve números, nunca linhas.
-- Fila sem nada para quem chama não aparece; quem não é membro ativo não recebe linha nenhuma.
--
-- Para desfazer: drop function public.coordination_pending(); drop index public.team_tasks_delivered_idx;

create index team_tasks_delivered_idx on public.team_tasks (unit_id) where status = 'delivered';

create function public.coordination_pending()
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
  ) as q
  where q.total > 0;
end;
$$;

revoke execute on function public.coordination_pending() from public, anon;
grant execute on function public.coordination_pending() to authenticated;

comment on function public.coordination_pending() is
  'Quantos itens de cada fila da coordenação esperam por quem chama (#678). Só números.';
