-- Nomes do quadro da equipe (#431, ADR 0019 §7): a quem vê o trabalho, o id, o nome cifrado e a marca de líder dos
-- membros vigentes e de quem aparece nas missões e tarefas. Nada de contato, habilidades ou região. Quem não está
-- ativo não aparece. Sem permissão a lista vem vazia (não confirma que a equipe existe).
create or replace function public.team_roster(p_team uuid)
returns table (profile_id uuid, display_name_enc text, is_lead boolean, is_member boolean)
language sql
stable
security definer
set search_path = ''
as $$
  with members as (
    select m.profile_id, m.member_role = 'lead' as is_lead
    from public.unit_members as m
    where m.unit_id = p_team and m.left_at is null
  ),
  cited as (
    select unnest(array[k.assignee_id, k.assigned_by, k.created_by, k.approved_by]) as profile_id
    from public.team_tasks as k where k.unit_id = p_team
    union
    select unnest(array[t.owner_id, t.created_by]) from public.team_missions as t where t.unit_id = p_team
  )
  select p.id, p.display_name_enc, coalesce(m.is_lead, false), m.profile_id is not null
  from (select profile_id from members union select profile_id from cited) as who
  join public.profiles as p on p.id = who.profile_id
  left join members as m on m.profile_id = p.id
  where app.can_see_team_work(p_team) and app.is_active_profile(p.id);
$$;

revoke execute on function public.team_roster(uuid) from public, anon;
grant execute on function public.team_roster(uuid) to authenticated;
