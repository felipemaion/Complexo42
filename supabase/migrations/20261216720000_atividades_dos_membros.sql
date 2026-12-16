-- O coordenador da equipe vê as atividades dos membros atuais (#704; ADR 0021 §7): pessoa, título, origem, prazo e estado,
-- sem o motivo da recusa. A de casa diz de qual casa veio. Só por esta função: nenhuma política muda.
create function public.team_member_activities(p_team uuid)
returns table (profile_id uuid, activity_id uuid, title text, due_on date, origin text, house_key text, response_status text)
language sql
stable
security definer
set search_path = ''
as $$
  select m.profile_id, a.id, a.title, a.due_on,
    case when a.house_key is not null then 'house' when u.parent_id is null then 'national'
      when exists (select 1 from public.unit_types as y where y.id = u.type_id and y.key = 'region') then 'region' else 'state' end,
    a.house_key, r.status
  from public.unit_members as m
  join public.units as team on team.id = m.unit_id and team.status = 'active'
  cross join public.activities as a
  join public.units as u on u.id = a.unit_id
  left join public.activity_responses as r on r.activity_id = a.id and r.profile_id = m.profile_id
  where (select app.can_run_team(p_team))
    and m.unit_id = p_team and m.left_at is null and m.profile_id <> (select auth.uid()) and app.is_active_profile(m.profile_id)
    and a.status <> 'cancelled'
    and (r.profile_id is not null or (a.status = 'open' and app.activity_reaches(a.unit_id, a.house_key, a.assignee_id, m.profile_id)))
  order by coalesce(r.status, '') = 'approved', a.due_on, a.title
  limit 1000;
$$;

revoke execute on function public.team_member_activities(uuid) from public, anon;
grant execute on function public.team_member_activities(uuid) to authenticated;
