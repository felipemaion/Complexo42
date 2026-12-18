-- Telas dos links das redes (#742, ADR 0027 §7, parte 3).
--
-- "Minhas tarefas" precisa saber quais redes a atividade pede, para mostrar os campos no próprio cartão sem uma leitura
-- por atividade. `my_activities` parte da última versão (20261218100000) e ganha `link_networks` (nulo sem pedido). Só
-- as chaves das redes: os links continuam em `my_activity_links`.

drop function public.my_activities();
create function public.my_activities()
returns table (id uuid, title text, description text, due_on date, status text, origin text, individual boolean, response_status text,
  course boolean, required boolean, link_networks text[])
language sql
stable
security definer
set search_path = ''
as $$
  select a.id, a.title, a.description, a.due_on, a.status,
    case when a.house_key is not null then 'house' when u.parent_id is null then 'national' when exists (select 1 from public.unit_types as y where y.id = u.type_id and y.key = 'region') then 'region' else 'state' end,
    a.assignee_id is not null, r.status,
    c.activity_id is not null, app.course_required(a.house_key, c.audience, (select auth.uid())), l.networks
  from public.activities as a
  join public.units as u on u.id = a.unit_id
  left join public.activity_courses as c on c.activity_id = a.id
  left join public.activity_link_checks as l on l.activity_id = a.id
  left join public.activity_responses as r on r.activity_id = a.id and r.profile_id = (select auth.uid())
  where (select app.is_active_member())
    and a.status <> 'cancelled'
    and coalesce(r.status, '') <> 'refused'
    and (r.profile_id is not null
      or (a.status = 'open' and app.activity_reaches(a.unit_id, a.house_key, a.assignee_id, (select auth.uid()), c.audience)))
  order by coalesce(r.status, '') = 'approved', a.due_on, a.created_at
  limit 200;
$$;
revoke execute on function public.my_activities() from public, anon;
grant execute on function public.my_activities() to authenticated;
