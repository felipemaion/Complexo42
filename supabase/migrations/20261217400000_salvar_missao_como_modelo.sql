-- "Salvar esta missão como modelo" (#719, ADR 0025 T7): o caminho inverso do `create_team_mission_from_template`.
-- Leva títulos, descrições, a marca de aprovação, as dependências, os subitens e os dias relativos ao começo da missão,
-- e nenhuma pessoa nem marca de feito. Tarefas canceladas ou propostas ficam de fora. O modelo nasce "Só eu".
--
-- Quem pode: quem conduz a equipe da missão (`app.can_run_team`) e pode criar modelo na âncora escolhida
-- (`app.can_create_template_at`), desde que a âncora contenha a equipe, para o modelo servir a ela de novo.
-- Missão inexistente recebe a mesma recusa, para não revelar o uuid.
--
-- O começo da missão é o dia em que ela nasceu (Brasília) ou a primeira data de tarefa copiada, se vier antes; os dias
-- passam de 365 ficam em 365, o limite do modelo.

create function public.create_mission_template_from_mission(p_mission uuid, p_anchor uuid, p_title text)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  caller uuid := (select auth.uid());
  m public.team_missions;
  base date;
  new_id uuid;
  ids jsonb := '{}'::jsonb;
  k record;
  new_task uuid;
  n integer := 0;
begin
  select * into m from public.team_missions where id = p_mission;
  if not found or p_anchor is null or not app.is_active_member() or not app.can_run_team(m.unit_id)
    or not app.can_create_template_at(p_anchor)
    or not exists (
      select 1 from public.units as a join public.units as t on t.id = m.unit_id
      where a.id = p_anchor and t.path operator(extensions.<@) a.path
    ) then
    raise exception 'sem permissão para criar modelo aqui' using errcode = 'insufficient_privilege';
  end if;
  perform app.check_template_text(p_title, m.description, 1000);
  -- A missão não muda no meio da cópia. A trava vem antes da contagem: o `for share` espera o `for update` de quem
  -- cria tarefa nela, e uma corrida não chega a 51.
  perform 1 from public.team_missions where id = p_mission for share;
  if (select count(*) from public.team_tasks where mission_id = p_mission and status not in ('cancelled', 'proposed')) > 50 then
    raise exception 'no máximo 50 tarefas por modelo' using errcode = 'invalid_parameter_value';
  end if;

  select least((m.created_at at time zone 'America/Sao_Paulo')::date, min(coalesce(k2.starts_on, k2.due_on)), min(k2.due_on))
  into base
  from public.team_tasks as k2
  where k2.mission_id = p_mission and k2.status not in ('cancelled', 'proposed');
  base := coalesce(base, (m.created_at at time zone 'America/Sao_Paulo')::date);

  insert into public.mission_templates (title, description, anchor_unit_id, owner_id)
  values (btrim(p_title), m.description, p_anchor, caller)
  returning id into new_id;

  for k in
    select * from public.team_tasks
    where mission_id = p_mission and status not in ('cancelled', 'proposed')
    order by created_at, id
  loop
    n := n + 1;
    insert into public.mission_template_tasks (template_id, position, title, description, requires_approval, start_offset_days, due_offset_days)
    values (
      new_id, n, k.title, k.description, k.requires_approval,
      case when k.starts_on is null then null else least(k.starts_on - base, k.due_on - base, 365) end,
      least(k.due_on - base, 365)
    )
    returning id into new_task;
    insert into public.mission_template_items (template_task_id, position, title)
    select new_task, row_number() over (order by i.position), i.title
    from public.team_task_items as i where i.task_id = k.id;
    ids := ids || jsonb_build_object(k.id::text, new_task);
  end loop;

  -- Só as ligações entre tarefas copiadas.
  insert into public.mission_template_dependencies (template_id, task_id, depends_on)
  select new_id, (ids ->> d.task_id::text)::uuid, (ids ->> d.depends_on::text)::uuid
  from public.team_task_dependencies as d
  where d.mission_id = p_mission and ids ? d.task_id::text and ids ? d.depends_on::text;

  return new_id;
end;
$$;

revoke execute on function public.create_mission_template_from_mission(uuid, uuid, text) from public, anon;
grant execute on function public.create_mission_template_from_mission(uuid, uuid, text) to authenticated;
