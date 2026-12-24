-- A Nacional encontra os líderes de casa que nenhum líder da mesma casa pode conferir (#823, ADR 0029 §2, resposta 6.5 A de
-- 24/12), e vê quantas trilhas esperam por ela. Só leitura: mudar a série, ler e conferir a trilha já aceitam a Nacional (`app.can_manage_series`).

-- Se algum líder da casa de p_person, com acesso, pode mudar a série dela. É a regra de `app.can_manage_series` vista de
-- fora, para qualquer líder em vez de quem está logado: as duas mudam juntas (o pgTAP compara).
create function app.has_series_reviewer(p_person uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (
    select 1
    from public.role_assignments as r
    where r.revoked_at is null and r.role = 'house_coordinator' and r.profile_id <> p_person
      and r.house_key = app.open_house_of(p_person)
      and app.is_member_profile(r.profile_id)
      and app.person_under(p_person, r.unit_id)
      and not exists (
        select 1
        from public.role_assignments as t
        join public.units as tu on tu.id = t.unit_id
        where t.profile_id = p_person and t.revoked_at is null and t.role = 'house_coordinator'
          and t.house_key = r.house_key
          and not exists (
            select 1
            from public.role_assignments as c
            join public.units as cu on cu.id = c.unit_id
            where c.profile_id = r.profile_id and c.revoked_at is null and c.role = 'house_coordinator'
              and c.house_key = t.house_key and tu.path operator(extensions.<@) cu.path and tu.path operator(extensions.<>) cu.path)));
$$;

revoke execute on function app.has_series_reviewer(uuid) from public, anon, authenticated;

-- A lista, só para o gestor da Nacional (os outros recebem vazio). Não devolve link nem análise, por isso não registra
-- leitura: abrir a trilha de alguém continua em `series_trail_for`, que registra. Primeiro quem espera conferência.
create function public.series_leaders_without_above()
returns table (profile_id uuid, house_key text, unit_name text, level text, in_trail boolean, delivered integer, overdue boolean,
  has_video boolean, erase_at timestamptz)
language sql
stable
security definer
set search_path = ''
as $$
  with leaders as (
    select h.id, h.profile_id, h.house_key, string_agg(distinct u.name, ', ' order by u.name) as unit_name, app.series_of(h.id) as level
    from public.role_assignments as r
    join public.units as u on u.id = r.unit_id
    join public.house_members as h
      on h.profile_id = r.profile_id and h.house_key = r.house_key and h.left_at is null and h.accepted_at is not null
    where (select app.manages_root())
      and r.role = 'house_coordinator' and r.revoked_at is null and r.house_key = any (app.series_houses())
    group by h.id, h.profile_id, h.house_key
  ), listed as (
    select l.*, l.level = (app.series_levels())[1] and exists (select 1 from public.series_trail_houses as t where t.house_key = l.house_key) as in_trail
    from leaders as l
    where app.can_manage_series(l.profile_id) and not app.has_series_reviewer(l.profile_id)
  )
  select l.profile_id, l.house_key, l.unit_name, l.level, l.in_trail, coalesce(i.delivered, 0),
    l.in_trail and app.series_trail_start(l.id) + interval '4 months' <= now(),
    exists (select 1 from public.series_trail_videos as v where v.house_member_id = l.id),
    i.erase_at
  from listed as l
  left join lateral (
    -- O que já venceu e a limpeza ainda não apagou não conta (como em `series_trail_pending_in`).
    select (count(*) filter (where coalesce(app.series_item_keep_until(s) > now(), true)))::integer as delivered,
      min(app.series_item_keep_until(s)) filter (where app.series_item_keep_until(s) > now()) as erase_at
    from public.series_trail_items as s
    where l.in_trail and s.house_member_id = l.id and s.status = 'delivered'
  ) as i on true
  order by coalesce(i.delivered, 0) = 0, i.erase_at nulls last, l.unit_name, l.profile_id;
$$;

comment on function public.series_leaders_without_above() is
  'Líderes de casa com séries que nenhum líder da mesma casa pode conferir, para a Nacional (#823, ADR 0029 §2).';

revoke execute on function public.series_leaders_without_above() from public, anon;
grant execute on function public.series_leaders_without_above() to authenticated;

-- "Para fazer agora" (#678) ganha as trilhas que esperam a Nacional. Versão anterior: 20261223260000.
create or replace function public.coordination_pending()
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
      and p.id not in (select app.registration_waiters())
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
    union all
    select 'relocations', count(*)
    from public.relocation_requests as r
    where cardinality(manager_paths) > 0 and r.status = 'pending' and r.profile_id <> caller
      and app.can_decide_relocation(r.from_unit_id, r.to_unit_id) and app.relocation_request_is_live(r)
    union all
    select 'series', count(*)
    from public.series_leaders_without_above() as l
    where is_root and l.delivered > 0
  ) as q
  where q.total > 0;
end;
$$;

notify pgrst, 'reload schema';
