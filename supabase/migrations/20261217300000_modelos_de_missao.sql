-- Modelos de missão (#719, ADR 0025): tarefas, dependências e subitens reutilizáveis, sem pessoa nem data fixa,
-- compartilhados por esferas de coordenação dentro de uma âncora. Usar o modelo copia tudo para uma missão nova
-- (T6). Escrita só por função `security definer`; leitura pela mesma regra de uso (R15).

-- 1. Tabelas -------------------------------------------------------------------------------------------------
create table public.mission_templates (
  id uuid primary key default gen_random_uuid(),
  title text not null check (char_length(title) between 3 and 120 and title = btrim(title)),
  description text check (description is null or char_length(description) <= 1000),
  anchor_unit_id uuid not null references public.units (id) on delete cascade,
  -- Nulo depois da exclusão da conta: o compartilhado fica, sem o autor (T8); o "Só eu" é apagado (§6 abaixo).
  owner_id uuid references public.profiles (id) on delete set null,
  status text not null default 'active' check (status in ('active', 'archived')),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index mission_templates_anchor_idx on public.mission_templates (anchor_unit_id);
create index mission_templates_owner_idx on public.mission_templates (owner_id);

create table public.mission_template_spheres (
  template_id uuid not null references public.mission_templates (id) on delete cascade,
  sphere text not null check (sphere in ('national', 'state', 'regional', 'monitor', 'house', 'team_lead', 'team')),
  primary key (template_id, sphere)
);

create table public.mission_template_tasks (
  id uuid primary key default gen_random_uuid(),
  template_id uuid not null references public.mission_templates (id) on delete cascade,
  position integer not null check (position > 0),
  title text not null check (char_length(title) between 3 and 120 and title = btrim(title)),
  description text check (description is null or char_length(description) <= 500),
  requires_approval boolean not null default false,
  -- "Dia +N" a partir do começo da missão, em dias corridos (T9).
  start_offset_days integer check (start_offset_days between 0 and 365),
  due_offset_days integer check (due_offset_days between 0 and 365),
  constraint mission_template_tasks_start_before_due
    check (start_offset_days is null or due_offset_days is null or start_offset_days <= due_offset_days),
  constraint mission_template_tasks_id_template_key unique (id, template_id),
  constraint mission_template_tasks_position_key unique (template_id, position)
);

create table public.mission_template_dependencies (
  template_id uuid not null,
  task_id uuid not null,
  depends_on uuid not null,
  primary key (task_id, depends_on),
  constraint mission_template_dependencies_not_self check (task_id <> depends_on),
  -- As duas tarefas do mesmo modelo, como no ADR 0024 §3.
  foreign key (task_id, template_id) references public.mission_template_tasks (id, template_id) on delete cascade,
  foreign key (depends_on, template_id) references public.mission_template_tasks (id, template_id) on delete cascade
);
create index mission_template_dependencies_depends_on_idx on public.mission_template_dependencies (depends_on, template_id);
create index mission_template_dependencies_template_idx on public.mission_template_dependencies (template_id);

create table public.mission_template_items (
  id uuid primary key default gen_random_uuid(),
  template_task_id uuid not null references public.mission_template_tasks (id) on delete cascade,
  position integer not null check (position > 0),
  title text not null check (char_length(title) between 1 and 120 and title = btrim(title)),
  constraint mission_template_items_position_key unique (template_task_id, position)
);

-- De onde veio a missão, só como histórico (T6).
alter table public.team_missions add column template_id uuid references public.mission_templates (id) on delete set null;
create index team_missions_template_idx on public.team_missions (template_id);

comment on table public.mission_templates is
  'Modelo de missão (ADR 0025): sem pessoa nem data fixa. Escrita só pelas funções *mission_template*.';

-- 2. Regras de acesso (R15) ----------------------------------------------------------------------------------
-- Poder de criar na âncora: a coordenação com alcance sobre ela, ou o líder da equipe que é a âncora (T5).
create function app.can_create_template_at(p_anchor uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select coalesce((
    select app.has_scope_over(u.path, array['manager', 'monitor', 'house_coordinator'])
      or (t.is_team and app.is_team_lead(u.id))
    from public.units as u
    join public.unit_types as t on t.id = u.type_id
    where u.id = p_anchor and u.status = 'active'
  ), false);
$$;

-- As esferas que quem chama tem DA ÂNCORA PARA BAIXO: papel ativo numa unidade com `path <@` o da âncora, do tipo de
-- cada esfera (ADR 0025 §6). Não usa `has_scope_over`, que responde no sentido oposto (papel na âncora ou acima).
-- `monitor` e `house` leem `role_assignments` direto: `my_scopes` devolve o coordenador de casa da região como monitor
-- (#582), e aqui as duas esferas são separadas (decisão do gestor na revisão do #733).
create function app.my_template_spheres(p_anchor_path extensions.ltree)
returns setof text
language sql
stable
security definer
set search_path = ''
as $$
  select case t.key when 'national' then 'national' when 'state' then 'state' when 'region' then 'regional' end
  from app.my_scopes() as s
  join public.units as u on u.id = s.unit_id
  join public.unit_types as t on t.id = u.type_id
  where s.role = 'manager' and s.unit_path operator(extensions.<@) p_anchor_path
  union
  select case r.role when 'monitor' then 'monitor' else 'house' end
  from public.role_assignments as r
  join public.units as u on u.id = r.unit_id
  where app.is_active_member() and r.profile_id = (select auth.uid()) and r.revoked_at is null
    and r.role in ('monitor', 'house_coordinator') and u.path operator(extensions.<@) p_anchor_path
  union
  -- Liderar uma equipe abaixo da âncora: `team_lead` e `team` (quem conduz a equipe).
  select v.sphere from (values ('team_lead'), ('team')) as v(sphere)
  where app.is_active_member() and exists (
    select 1
    from public.unit_members as m
    join public.units as u on u.id = m.unit_id
    join public.unit_types as t on t.id = u.type_id
    where m.profile_id = (select auth.uid()) and m.left_at is null and m.member_role = 'lead'
      and t.is_team and u.status = 'active' and u.path operator(extensions.<@) p_anchor_path
  )
  union
  -- A coordenação abaixo da âncora também conduz as equipes dela (`team`).
  select 'team'
  from app.my_scopes() as s
  where s.role in ('manager', 'monitor') and s.unit_path operator(extensions.<@) p_anchor_path;
$$;

-- O dono só enquanto tem poder na âncora: quem perde o poder perde o modelo, para ler, usar e editar.
create function app.owns_mission_template(p_template public.mission_templates)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select (p_template).owner_id is not null and (p_template).owner_id = (select auth.uid())
    and app.is_active_member() and app.can_create_template_at((p_template).anchor_unit_id);
$$;

-- Ler: o dono com poder (também os arquivados dele) ou quem tem uma esfera marcada, se ativo. "Só eu" (nenhuma esfera)
-- fica só com o dono: a coordenação de cima não vê rascunho pessoal (T10).
create function app.can_read_mission_template(p_template uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select coalesce((
    select app.owns_mission_template(m)
      or (m.status = 'active' and exists (
        select 1 from public.mission_template_spheres as sp
        where sp.template_id = m.id and sp.sphere in (select app.my_template_spheres(u.path))
      ))
    from public.mission_templates as m
    join public.units as u on u.id = m.anchor_unit_id
    where m.id = p_template
  ), false);
$$;

create function app.can_use_mission_template(p_template uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select app.can_read_mission_template(p_template)
    and exists (select 1 from public.mission_templates where id = p_template and status = 'active');
$$;

-- 3. Acesso --------------------------------------------------------------------------------------------------
alter table public.mission_templates enable row level security;
alter table public.mission_template_spheres enable row level security;
alter table public.mission_template_tasks enable row level security;
alter table public.mission_template_dependencies enable row level security;
alter table public.mission_template_items enable row level security;
revoke all on public.mission_templates, public.mission_template_spheres, public.mission_template_tasks,
  public.mission_template_dependencies, public.mission_template_items from anon, authenticated;
grant select on public.mission_templates, public.mission_template_spheres, public.mission_template_tasks,
  public.mission_template_dependencies, public.mission_template_items to authenticated;
create policy mission_templates_select on public.mission_templates for select to authenticated
  using (app.can_read_mission_template(id));
create policy mission_template_spheres_select on public.mission_template_spheres for select to authenticated
  using (app.can_read_mission_template(template_id));
create policy mission_template_tasks_select on public.mission_template_tasks for select to authenticated
  using (app.can_read_mission_template(template_id));
create policy mission_template_dependencies_select on public.mission_template_dependencies for select to authenticated
  using (app.can_read_mission_template(template_id));
create policy mission_template_items_select on public.mission_template_items for select to authenticated
  using (exists (select 1 from public.mission_template_tasks as t
    where t.id = template_task_id and app.can_read_mission_template(t.template_id)));

-- 4. Escrita -------------------------------------------------------------------------------------------------
-- Esferas oferecidas pela âncora: só dela para baixo (o estadual não oferece ao nacional). O líder, só `team` (T5).
create function app.check_template_spheres(p_anchor uuid, p_spheres text[])
returns void
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  anchor_key text := (select t.key from public.units as u join public.unit_types as t on t.id = u.type_id where u.id = p_anchor);
  coordinates boolean := (select app.has_scope_over(u.path, array['manager', 'monitor', 'house_coordinator'])
    from public.units as u where u.id = p_anchor);
  allowed text[];
begin
  allowed := case anchor_key
    when 'national' then array['national', 'state', 'regional', 'monitor', 'house', 'team_lead', 'team']
    when 'state' then array['state', 'regional', 'monitor', 'house', 'team_lead', 'team']
    when 'region' then array['regional', 'monitor', 'house', 'team_lead', 'team']
    else array['team_lead', 'team']
  end;
  if not coalesce(coordinates, false) then
    allowed := array['team'];
  end if;
  if exists (select 1 from unnest(coalesce(p_spheres, array[]::text[])) as s where s is null or not s = any (allowed)) then
    raise exception 'esfera fora do alcance da âncora' using errcode = 'invalid_parameter_value';
  end if;
end;
$$;

create function app.check_template_text(p_title text, p_description text, p_max integer)
returns void
language plpgsql
immutable
set search_path = ''
as $$
begin
  if char_length(btrim(coalesce(p_title, ''))) not between 3 and 120
     or char_length(coalesce(btrim(p_description), '')) > p_max then
    raise exception 'título ou descrição do modelo inválidos' using errcode = 'invalid_parameter_value';
  end if;
end;
$$;

create function app.check_template_offsets(p_start integer, p_due integer)
returns void
language plpgsql
immutable
set search_path = ''
as $$
begin
  if p_start not between 0 and 365 or p_due not between 0 and 365 or p_start > p_due then
    raise exception 'dias do modelo inválidos' using errcode = 'invalid_parameter_value';
  end if;
end;
$$;

-- Trava o modelo e confere que quem chama é o dono com poder e que ele está ativo. Inexistente responde como o de outra
-- pessoa (42501): a resposta não revela se o uuid existe.
create function app.lock_own_template(p_template uuid)
returns public.mission_templates
language plpgsql
security definer
set search_path = ''
as $$
declare
  m public.mission_templates;
begin
  select * into m from public.mission_templates where id = p_template for update;
  if m.id is null or not app.owns_mission_template(m) then
    raise exception 'sem permissão para mexer neste modelo' using errcode = 'insufficient_privilege';
  end if;
  if m.status <> 'active' then
    raise exception 'o modelo está arquivado' using errcode = 'invalid_parameter_value';
  end if;
  return m;
end;
$$;

-- O modelo da tarefa do modelo, travado como o do dono.
create function app.lock_own_template_task(p_task uuid)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  tmpl uuid := (select template_id from public.mission_template_tasks where id = p_task);
begin
  if tmpl is null then
    raise exception 'sem permissão para mexer neste modelo' using errcode = 'insufficient_privilege';
  end if;
  perform app.lock_own_template(tmpl);
  update public.mission_templates set updated_at = now() where id = tmpl;
  return tmpl;
end;
$$;

create function public.create_mission_template(p_anchor uuid, p_title text, p_description text, p_spheres text[])
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  new_id uuid;
begin
  if p_anchor is null or not app.is_active_member() or not app.can_create_template_at(p_anchor) then
    raise exception 'sem permissão para criar modelo aqui' using errcode = 'insufficient_privilege';
  end if;
  perform app.check_template_text(p_title, p_description, 1000);
  perform app.check_template_spheres(p_anchor, p_spheres);
  insert into public.mission_templates (title, description, anchor_unit_id, owner_id)
  values (btrim(p_title), nullif(btrim(p_description), ''), p_anchor, (select auth.uid()))
  returning id into new_id;
  insert into public.mission_template_spheres (template_id, sphere)
  select distinct new_id, s from unnest(coalesce(p_spheres, array[]::text[])) as s;
  return new_id;
end;
$$;

create function public.update_mission_template(p_template uuid, p_title text, p_description text, p_spheres text[])
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  m public.mission_templates;
begin
  m := app.lock_own_template(p_template);
  perform app.check_template_text(p_title, p_description, 1000);
  perform app.check_template_spheres(m.anchor_unit_id, p_spheres);
  update public.mission_templates
  set title = btrim(p_title), description = nullif(btrim(p_description), ''), updated_at = now()
  where id = p_template;
  delete from public.mission_template_spheres where template_id = p_template;
  insert into public.mission_template_spheres (template_id, sphere)
  select distinct p_template, s from unnest(coalesce(p_spheres, array[]::text[])) as s;
end;
$$;

-- Arquivar: o dono com poder, ou um gestor com alcance sobre a âncora, se o modelo é compartilhado (cobre o dono que
-- saiu, T8). O "Só eu" de outra pessoa ele nem vê (T10).
create function public.archive_mission_template(p_template uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  m public.mission_templates;
begin
  select * into m from public.mission_templates where id = p_template for update;
  if m.id is null or not (
    app.owns_mission_template(m)
    or (exists (select 1 from public.mission_template_spheres where template_id = m.id)
        and coalesce((select app.has_scope_over(u.path, array['manager']) from public.units as u where u.id = m.anchor_unit_id), false))
  ) then
    raise exception 'sem permissão para mexer neste modelo' using errcode = 'insufficient_privilege';
  end if;
  update public.mission_templates set status = 'archived', updated_at = now() where id = p_template and status = 'active';
end;
$$;

create function public.add_mission_template_task(p_template uuid, p_title text, p_description text,
  p_requires_approval boolean, p_start_offset integer, p_due_offset integer)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  new_id uuid;
begin
  perform app.lock_own_template(p_template);
  perform app.check_template_text(p_title, p_description, 500);
  perform app.check_template_offsets(p_start_offset, p_due_offset);
  if (select count(*) from public.mission_template_tasks where template_id = p_template) >= 50 then
    raise exception 'no máximo 50 tarefas por modelo' using errcode = 'invalid_parameter_value';
  end if;
  insert into public.mission_template_tasks (template_id, position, title, description, requires_approval, start_offset_days, due_offset_days)
  values (p_template, coalesce((select max(position) from public.mission_template_tasks where template_id = p_template), 0) + 1,
    btrim(p_title), nullif(btrim(p_description), ''), coalesce(p_requires_approval, false), p_start_offset, p_due_offset)
  returning id into new_id;
  update public.mission_templates set updated_at = now() where id = p_template;
  return new_id;
end;
$$;

create function public.update_mission_template_task(p_task uuid, p_title text, p_description text,
  p_requires_approval boolean, p_start_offset integer, p_due_offset integer)
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  perform app.lock_own_template_task(p_task);
  perform app.check_template_text(p_title, p_description, 500);
  perform app.check_template_offsets(p_start_offset, p_due_offset);
  update public.mission_template_tasks
  set title = btrim(p_title), description = nullif(btrim(p_description), ''), requires_approval = coalesce(p_requires_approval, false),
      start_offset_days = p_start_offset, due_offset_days = p_due_offset
  where id = p_task;
end;
$$;

create function public.remove_mission_template_task(p_task uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  perform app.lock_own_template_task(p_task);
  delete from public.mission_template_tasks where id = p_task;
end;
$$;

-- "Depois de" no modelo, com as regras do ADR 0024 §1: mesmo modelo, sem ciclo, no máximo 10 anteriores.
create function public.add_mission_template_dependency(p_task uuid, p_depends_on uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  tmpl uuid := app.lock_own_template_task(p_task);
begin
  if p_task = p_depends_on then
    raise exception 'uma tarefa não depende de si mesma' using errcode = 'invalid_parameter_value';
  end if;
  if not exists (select 1 from public.mission_template_tasks where id = p_depends_on and template_id = tmpl) then
    raise exception 'as duas tarefas precisam ser do mesmo modelo' using errcode = 'invalid_parameter_value';
  end if;
  if exists (select 1 from public.mission_template_dependencies where task_id = p_task and depends_on = p_depends_on) then
    raise exception 'as tarefas já estão ligadas' using errcode = 'invalid_parameter_value';
  end if;
  if (select count(*) from public.mission_template_dependencies where task_id = p_task) >= 10 then
    raise exception 'no máximo 10 anteriores por tarefa' using errcode = 'invalid_parameter_value';
  end if;
  -- Ciclo: a anterior já espera, direta ou indiretamente, a seguinte.
  if exists (
    with recursive waits(id) as (
      select d.depends_on from public.mission_template_dependencies as d where d.task_id = p_depends_on
      union
      select d.depends_on from public.mission_template_dependencies as d join waits as w on d.task_id = w.id
    )
    select 1 from waits where waits.id = p_task
  ) then
    raise exception 'a ligação criaria um ciclo' using errcode = 'invalid_parameter_value';
  end if;
  insert into public.mission_template_dependencies (template_id, task_id, depends_on) values (tmpl, p_task, p_depends_on);
end;
$$;

create function public.remove_mission_template_dependency(p_task uuid, p_depends_on uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  perform app.lock_own_template_task(p_task);
  delete from public.mission_template_dependencies where task_id = p_task and depends_on = p_depends_on;
end;
$$;

create function public.add_mission_template_item(p_task uuid, p_title text)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  clean text := btrim(coalesce(p_title, ''));
  new_id uuid;
begin
  perform app.lock_own_template_task(p_task);
  if char_length(clean) not between 1 and 120 then
    raise exception 'o subitem precisa de 1 a 120 letras' using errcode = 'invalid_parameter_value';
  end if;
  if (select count(*) from public.mission_template_items where template_task_id = p_task) >= 20 then
    raise exception 'no máximo 20 subitens por tarefa' using errcode = 'invalid_parameter_value';
  end if;
  insert into public.mission_template_items (template_task_id, position, title)
  values (p_task, coalesce((select max(position) from public.mission_template_items where template_task_id = p_task), 0) + 1, clean)
  returning id into new_id;
  return new_id;
end;
$$;

create function public.remove_mission_template_item(p_item uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  task uuid := (select template_task_id from public.mission_template_items where id = p_item);
begin
  if task is null then
    raise exception 'sem permissão para mexer neste modelo' using errcode = 'insufficient_privilege';
  end if;
  perform app.lock_own_template_task(task);
  delete from public.mission_template_items where id = p_item;
end;
$$;

-- 5. Usar o modelo (ADR 0025 §4) -------------------------------------------------------------------------------
-- Copia tarefas, dependências e subitens para uma missão nova, numa transação. `p_tasks` traz, por tarefa do modelo,
-- o responsável (ou nenhum: "Para redistribuir") e as datas; o que faltar vem do "dia +N" a partir de `p_start` e,
-- sem prazo relativo ou passando dele, do prazo da missão. Formato: [{"task": uuid, "assignee": uuid|null, "start": date|null, "due": date|null}].
create function public.create_team_mission_from_template(p_template uuid, p_team uuid, p_title text,
  p_description text, p_owner uuid, p_start date, p_due date, p_tasks jsonb default '[]'::jsonb)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  caller uuid := (select auth.uid());
  mission uuid;
  tt public.mission_template_tasks;
  choice jsonb;
  assignee uuid;
  task_start date;
  task_due date;
  new_task uuid;
  ids jsonb := '{}'::jsonb;
begin
  if p_template is null or not app.can_use_mission_template(p_template) then
    raise exception 'sem permissão para usar este modelo' using errcode = 'insufficient_privilege';
  end if;
  -- A equipe precisa estar dentro da âncora: um modelo de um estado não vira missão em outro.
  if not exists (
    select 1 from public.mission_templates as m
    join public.units as a on a.id = m.anchor_unit_id
    join public.units as t on t.id = p_team
    where m.id = p_template and t.path operator(extensions.<@) a.path
  ) then
    raise exception 'sem permissão para usar este modelo' using errcode = 'insufficient_privilege';
  end if;
  if p_start is null or p_due is null or p_start > p_due then
    raise exception 'a missão precisa de começo e prazo' using errcode = 'invalid_parameter_value';
  end if;
  if jsonb_typeof(coalesce(p_tasks, '[]'::jsonb)) <> 'array' then
    raise exception 'tarefas do modelo inválidas' using errcode = 'invalid_parameter_value';
  end if;
  -- O dono não muda o modelo no meio da cópia: tarefas e dependências lidas são as mesmas.
  perform 1 from public.mission_templates where id = p_template for share;
  -- Confere quem conduz a equipe e o responsável da missão, e grava o evento da missão.
  mission := public.create_team_mission(p_team, p_title, p_description, p_owner, p_due);
  update public.team_missions set template_id = p_template where id = mission;

  for tt in select * from public.mission_template_tasks where template_id = p_template order by position loop
    choice := null;
    select e into choice from jsonb_array_elements(coalesce(p_tasks, '[]'::jsonb)) as e where e ->> 'task' = tt.id::text limit 1;
    begin
      assignee := nullif(choice ->> 'assignee', '')::uuid;
      -- O "dia +N" que passa do prazo da missão fica no prazo da missão.
      task_due := coalesce(nullif(choice ->> 'due', '')::date, least(p_start + tt.due_offset_days, p_due), p_due);
      task_start := coalesce(nullif(choice ->> 'start', '')::date, least(p_start + tt.start_offset_days, task_due));
    exception when invalid_text_representation or invalid_datetime_format or datetime_field_overflow then
      raise exception 'tarefas do modelo inválidas' using errcode = 'invalid_parameter_value';
    end;
    if task_start is not null and task_start > task_due then
      raise exception 'o início não passa do prazo' using errcode = 'invalid_parameter_value';
    end if;
    if assignee is not null then
      perform app.check_task_assignee(p_team, assignee);
    end if;
    insert into public.team_tasks (mission_id, unit_id, title, description, assignee_id, assigned_by, created_by, due_on,
      starts_on, requires_approval)
    values (mission, p_team, tt.title, tt.description, assignee, case when assignee is not null then caller end, caller,
      task_due, task_start, tt.requires_approval)
    returning id into new_task;
    perform app.log_team_event(p_team, mission, new_task, 'task_created', assignee, null, task_due);
    if assignee is not null then
      perform app.log_team_event(p_team, mission, new_task, 'task_assigned', assignee);
    end if;
    insert into public.team_task_items (task_id, mission_id, unit_id, position, title, created_by)
    select new_task, mission, p_team, row_number() over (order by i.position), i.title, caller
    from public.mission_template_items as i where i.template_task_id = tt.id;
    ids := ids || jsonb_build_object(tt.id::text, new_task);
  end loop;

  -- O modelo já não tem ciclo; a cópia mantém as ligações entre as tarefas novas.
  insert into public.team_task_dependencies (task_id, depends_on, mission_id, unit_id, created_by)
  select (ids ->> d.task_id::text)::uuid, (ids ->> d.depends_on::text)::uuid, mission, p_team, caller
  from public.mission_template_dependencies as d where d.template_id = p_template;
  return mission;
end;
$$;

-- 6. Exclusão da conta: o "Só eu" é apagado (decisão do gestor, LGPD); o compartilhado fica, sem o autor ---------
create function app.tg_profiles_drop_private_templates()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  delete from public.mission_templates as m
  where m.owner_id = old.id
    and not exists (select 1 from public.mission_template_spheres as s where s.template_id = m.id);
  return old;
end;
$$;
create trigger profiles_drop_private_templates before delete on public.profiles
  for each row execute function app.tg_profiles_drop_private_templates();

-- 7. Execução --------------------------------------------------------------------------------------------------
revoke execute on function
  app.can_create_template_at(uuid), app.my_template_spheres(extensions.ltree),
  app.owns_mission_template(public.mission_templates), app.check_template_spheres(uuid, text[]),
  app.check_template_text(text, text, integer), app.check_template_offsets(integer, integer),
  app.lock_own_template(uuid), app.lock_own_template_task(uuid), app.tg_profiles_drop_private_templates()
from public, anon, authenticated;
-- As regras de leitura entram nas políticas de quem está logado.
revoke execute on function app.can_read_mission_template(uuid), app.can_use_mission_template(uuid) from public, anon;
grant execute on function app.can_read_mission_template(uuid), app.can_use_mission_template(uuid) to authenticated;
revoke execute on function
  public.create_mission_template(uuid, text, text, text[]), public.update_mission_template(uuid, text, text, text[]),
  public.archive_mission_template(uuid),
  public.add_mission_template_task(uuid, text, text, boolean, integer, integer),
  public.update_mission_template_task(uuid, text, text, boolean, integer, integer),
  public.remove_mission_template_task(uuid),
  public.add_mission_template_dependency(uuid, uuid), public.remove_mission_template_dependency(uuid, uuid),
  public.add_mission_template_item(uuid, text), public.remove_mission_template_item(uuid),
  public.create_team_mission_from_template(uuid, uuid, text, text, uuid, date, date, jsonb)
from public, anon;
grant execute on function
  public.create_mission_template(uuid, text, text, text[]), public.update_mission_template(uuid, text, text, text[]),
  public.archive_mission_template(uuid),
  public.add_mission_template_task(uuid, text, text, boolean, integer, integer),
  public.update_mission_template_task(uuid, text, text, boolean, integer, integer),
  public.remove_mission_template_task(uuid),
  public.add_mission_template_dependency(uuid, uuid), public.remove_mission_template_dependency(uuid, uuid),
  public.add_mission_template_item(uuid, text), public.remove_mission_template_item(uuid),
  public.create_team_mission_from_template(uuid, uuid, text, text, uuid, date, date, jsonb)
to authenticated;
