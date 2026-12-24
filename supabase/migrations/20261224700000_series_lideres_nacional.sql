-- A Nacional encontra os líderes de casa que nenhum líder da mesma casa pode conferir (#823, ADR 0029 §2, resposta 6.5 A de
-- 24/12). Só leitura nova: mudar a série, ler e conferir a trilha já aceitam a Nacional (`app.can_manage_series`).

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

notify pgrst, 'reload schema';
