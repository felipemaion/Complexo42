-- Leituras das telas de atividades (#527, parte 2; ADR 0021). Só leitura: cada função aplica a mesma regra das
-- políticas e das escritas (`app.*` de 20261212180000) e devolve apenas o que a tela mostra.

-- O que a pessoa tem a fazer ou já respondeu. Canceladas e recusadas saem; encerrada sem resposta também.
create function public.my_activities()
returns table (id uuid, title text, description text, due_on date, status text, origin text, individual boolean, response_status text)
language sql
stable
security definer
set search_path = ''
as $$
  select a.id, a.title, a.description, a.due_on, a.status,
    case when a.house_key is not null then 'house' when u.parent_id is null then 'national' else 'state' end,
    a.assignee_id is not null, r.status
  from public.activities as a
  join public.units as u on u.id = a.unit_id
  left join public.activity_responses as r on r.activity_id = a.id and r.profile_id = (select auth.uid())
  where (select app.is_active_member())
    and a.status <> 'cancelled'
    and coalesce(r.status, '') <> 'refused'
    and (r.profile_id is not null
      or (a.status = 'open' and app.activity_reaches(a.unit_id, a.house_key, a.assignee_id, (select auth.uid()))))
  order by coalesce(r.status, '') = 'approved', a.due_on, a.created_at
  limit 200;
$$;

-- Onde a pessoa pode publicar.
create function public.activity_targets()
returns table (unit_id uuid, unit_name text, house_key text, origin text)
language sql
stable
security definer
set search_path = ''
as $$
  select u.id, u.name, t.house_key, case when t.house_key is not null then 'house' when u.parent_id is null then 'national' else 'state' end
  from (
    select s.unit_id, null::text as house_key from app.my_scopes() as s where s.role = 'manager'
    union
    select r.unit_id, r.house_key from public.role_assignments as r
    where r.profile_id = (select auth.uid()) and r.revoked_at is null and r.role = 'house_coordinator'
  ) as t
  join public.units as u on u.id = t.unit_id and u.status = 'active'
  where app.can_publish_activity(t.unit_id, t.house_key)
  order by t.house_key nulls first, u.name;
$$;

-- Para a atividade de uma pessoa só: quem é daquela casa e daquele território. Só para quem publica ali.
create function public.activity_house_people(p_unit uuid, p_house text)
returns table (profile_id uuid, display_name_enc text)
language sql
stable
security definer
set search_path = ''
as $$
  select p.id, p.display_name_enc
  from public.house_members as h
  join public.profiles as p on p.id = h.profile_id
  where p_house is not null and app.can_publish_activity(p_unit, p_house)
    and h.house_key = p_house and h.left_at is null and h.accepted_at is not null
    and app.activity_reaches(p_unit, p_house, null, p.id)
  limit 500;
$$;

-- As atividades que a pessoa cuida ou em que há resposta de quem ela aprova (a tela não some depois de aprovar ou devolver).
-- "Para aprovar" conta só o que ela pode aprovar; as aprovadas, as dos outros que ela vê. As contagens só incluem respostas que ela vê.
create function public.managed_activities(p_activity uuid default null)
returns table (id uuid, title text, description text, due_on date, status text, origin text, house_key text, unit_name text,
  delivered integer, approved integer, can_manage boolean)
language sql
stable
security definer
set search_path = ''
as $$
  select a.id, a.title, a.description, a.due_on, a.status,
    case when a.house_key is not null then 'house' when u.parent_id is null then 'national' else 'state' end,
    a.house_key, u.name, c.delivered, c.approved, app.can_manage_activity(a.unit_id, a.house_key)
  from public.activities as a
  join public.units as u on u.id = a.unit_id
  cross join lateral (
    select (count(*) filter (where r.status = 'delivered' and app.can_approve_response(a.unit_id, a.house_key, r.profile_id)))::integer as delivered,
      (count(*) filter (where r.status = 'approved'))::integer as approved
    from public.activity_responses as r
    where r.activity_id = a.id and r.profile_id <> (select auth.uid()) and app.can_see_response(a.id, r.profile_id)
  ) as c
  where (select app.is_active_member())
    and (p_activity is null or a.id = p_activity)
    and (app.can_manage_activity(a.unit_id, a.house_key)
      or (a.status <> 'cancelled' and exists (
        select 1 from public.activity_responses as r
        where r.activity_id = a.id and app.can_approve_response(a.unit_id, a.house_key, r.profile_id))))
  order by a.status <> 'open', c.delivered = 0, a.due_on, a.created_at
  limit 200;
$$;

-- A fila de respostas de uma atividade: só as que a pessoa vê, nunca a própria.
create function public.activity_queue(p_activity uuid)
returns table (profile_id uuid, display_name_enc text, status text, refusal_reason text, delivered_at timestamptz,
  approved_at timestamptz, can_approve boolean, can_return boolean)
language sql
stable
security definer
set search_path = ''
as $$
  select r.profile_id, p.display_name_enc, r.status, r.refusal_reason, r.delivered_at, r.approved_at,
    k.ok and a.status <> 'cancelled', k.ok and a.status = 'open'
  from public.activities as a
  join public.activity_responses as r on r.activity_id = a.id
  join public.profiles as p on p.id = r.profile_id
  cross join lateral (
    select r.status = 'delivered' and app.can_approve_response(a.unit_id, a.house_key, r.profile_id) as ok
  ) as k
  where a.id = p_activity and r.profile_id <> (select auth.uid()) and app.can_see_response(a.id, r.profile_id)
  order by r.status <> 'delivered', r.updated_at
  limit 500;
$$;

revoke execute on function public.my_activities(), public.activity_targets(), public.activity_house_people(uuid, text),
  public.managed_activities(uuid), public.activity_queue(uuid) from public, anon;
grant execute on function public.my_activities(), public.activity_targets(), public.activity_house_people(uuid, text),
  public.managed_activities(uuid), public.activity_queue(uuid) to authenticated;
