-- Quem não tem nenhum líder da casa acima é conferido pela Nacional, líder ou não, e nada é apagado sem alguém ter podido
-- conferir (#828, ADR 0029 §2 e §5, decisões de 24/12).
--
-- 1. Guarda: o envio não conferido sai 30 dias depois do prazo final ou do envio, o que vier por último. Se ninguém podia
--    conferir em algum momento desse período, os 30 dias recomeçam quando alguém puder, com limite de 90 dias depois
--    daquela mesma data.
-- 2. Lista da Nacional: líderes e membros. 3. "Para fazer agora" conta os dois. 4. Aviso a quem ninguém pode conferir.

alter table public.series_trail_items add column unreviewable_at timestamptz;
comment on column public.series_trail_items.unreviewable_at is
  'Última vez que a limpeza viu este envio, da véspera do prazo em diante, sem ninguém que pudesse conferi-lo (#828). Nulo: sempre houve.';

-- Se outra pessoa pode conferir p_person hoje: um líder da casa dela, acima, ou um gestor da Nacional que não seja ela. É a
-- regra de `app.can_manage_series` vista de fora: as duas mudam juntas (o pgTAP compara).
create function app.series_reviewable(p_person uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  -- Sem o aceite da versão vigente do termo, ninguém lê a trilha da pessoa.
  select app.is_member_profile(p_person) and (
    exists (
      select 1
      from public.role_assignments as r
      join public.units as u on u.id = r.unit_id
      where r.role = 'manager' and r.revoked_at is null and u.parent_id is null and r.profile_id <> p_person
        and app.is_member_profile(r.profile_id))
    or app.has_series_reviewer(p_person));
$$;

-- O dia de que se contam os 30 e os 90 dias de um envio: o prazo final ou o envio, o que vier por último.
create function app.series_item_due(p_item public.series_trail_items)
returns timestamptz
language sql
stable
security definer
set search_path = ''
as $$
  select greatest(app.series_trail_start(p_item.house_member_id) + interval '4 months', p_item.delivered_at);
$$;

-- Versão anterior: 20261224400000. Muda só o envio (`delivered`) que já passou daquele dia.
create or replace function app.series_item_keep_until(p_item public.series_trail_items)
returns timestamptz
language sql
stable
security definer
set search_path = ''
as $$
  select case
    when p_item.status = 'approved' or p_item.item = 'columns' then null
    when p_item.status = 'delivered' then case
      when d.due_at > now() then d.due_at + interval '30 days'
      -- Ninguém pode conferir hoje: vale o limite.
      when not app.series_reviewable((select h.profile_id from public.house_members as h where h.id = p_item.house_member_id))
        then d.due_at + interval '90 days'
      -- A limpeza é diária: quem passou a poder logo depois da anotação ainda tem 30 dias inteiros. A hora a mais cobre o
      -- intervalo mínimo entre duas anotações.
      else least(greatest(d.due_at, p_item.unreviewable_at + interval '25 hours') + interval '30 days', d.due_at + interval '90 days')
    end
    when p_item.updated_at < d.final_at then d.final_at
    else p_item.updated_at + interval '30 days'
  end
  from (
    select app.series_item_due(p_item) as due_at, app.series_trail_start(p_item.house_member_id) + interval '4 months' as final_at
  ) as d;
$$;

-- Versão anterior: 20261224400000. Antes de apagar, anota os envios que ninguém pode conferir, já na véspera do dia de que
-- se contam os 30 (a próxima limpeza pode vir depois de alguém passar a poder). A limpeza também roda ao abrir uma trilha:
-- uma anotação por hora basta.
create or replace function app.purge_series_trail()
returns void
language sql
volatile
security definer
set search_path = ''
as $$
  update public.series_trail_items as i
  set unreviewable_at = now()
  from public.house_members as h
  where h.id = i.house_member_id and i.status = 'delivered' and i.item <> 'columns'
    and (i.unreviewable_at is null or i.unreviewable_at < now() - interval '1 hour')
    and app.series_item_due(i) <= now() + interval '1 day' and not app.series_reviewable(h.profile_id);

  with expired as (
    delete from public.series_trail_items as i
    where app.series_item_keep_until(i) <= now()
    returning i.house_member_id, i.item
  )
  delete from public.series_trail_links as l
  using expired as e
  where e.item = 'networks' and l.house_member_id = e.house_member_id;
$$;

revoke execute on function app.series_reviewable(uuid), app.series_item_due(public.series_trail_items) from public, anon, authenticated;

-- ---------------------------------------------------------------------------------------
-- A lista da Nacional
-- ---------------------------------------------------------------------------------------
drop function public.series_leaders_without_above();

-- Só para o gestor da Nacional (os outros recebem vazio), sem ele mesmo. Não devolve link nem análise, por isso não registra
-- leitura. Primeiro quem espera conferência; depois os líderes.
create function public.series_without_house_leader()
returns table (profile_id uuid, house_key text, unit_name text, leads boolean, level text, in_trail boolean, delivered integer,
  overdue boolean, has_video boolean, erase_at timestamptz)
language sql
stable
security definer
set search_path = ''
as $$
  with members as (
    select h.id, h.profile_id, h.house_key, app.series_of(h.id) as level,
      (select string_agg(distinct u.name, ', ' order by u.name)
       from public.role_assignments as r join public.units as u on u.id = r.unit_id
       where r.profile_id = h.profile_id and r.role = 'house_coordinator' and r.house_key = h.house_key and r.revoked_at is null) as led,
      (select min(u.name) from public.unit_members as m join public.units as u on u.id = m.unit_id
       where m.profile_id = h.profile_id and m.left_at is null) as unit_name
    from public.house_members as h
    where (select app.manages_root()) and h.left_at is null and h.accepted_at is not null and h.house_key = any (app.series_houses())
      and not app.has_series_reviewer(h.profile_id) and app.can_manage_series(h.profile_id)
  ), listed as (
    select m.*, m.level = (app.series_levels())[1] and exists (select 1 from public.series_trail_houses as t where t.house_key = m.house_key) as in_trail
    from members as m
  )
  select l.profile_id, l.house_key, coalesce(l.led, l.unit_name, ''), l.led is not null, l.level, l.in_trail, coalesce(i.delivered, 0),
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
  order by coalesce(i.delivered, 0) = 0, i.erase_at nulls last, l.led is null, coalesce(l.led, l.unit_name), l.profile_id;
$$;

comment on function public.series_without_house_leader() is
  'Pessoas de casas com séries que nenhum líder da casa pode conferir, para a Nacional (#823, #828, ADR 0029 §2).';

-- Se ninguém pode conferir quem chama: o gestor nacional único que está numa casa com séries. Ninguém confere a própria
-- trilha; a tela diz como resolver: um líder da casa acima ou, só pelo operador, outro gestor na raiz.
create function public.my_series_without_reviewer()
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select app.is_active_member()
    and coalesce(app.open_house_of((select auth.uid())) = any (app.series_houses()), false)
    and not app.series_reviewable((select auth.uid()));
$$;

revoke execute on function public.series_without_house_leader(), public.my_series_without_reviewer() from public, anon;
grant execute on function public.series_without_house_leader(), public.my_series_without_reviewer() to authenticated;

-- "Para fazer agora" (#678). Versão anterior: 20261224700000.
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
    -- As mesmas pessoas da lista, a partir dos envios: a conta não percorre a casa inteira.
    select 'series', count(*)
    from (
      select distinct h.profile_id, h.id
      from public.series_trail_items as i
      join public.house_members as h on h.id = i.house_member_id and h.left_at is null and h.accepted_at is not null
      where is_root and i.status = 'delivered' and h.house_key = any (app.series_houses())
        and coalesce(app.series_item_keep_until(i) > now(), true)
    ) as d
    where app.series_of(d.id) = (app.series_levels())[1] and app.can_manage_series(d.profile_id) and not app.has_series_reviewer(d.profile_id)
  ) as q
  where q.total > 0;
end;
$$;

notify pgrst, 'reload schema';
