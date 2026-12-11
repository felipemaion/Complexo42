-- Membros da casa (#540, PR 7b): a lista que a tela do coordenador de casa mostra, recortada pelo papel daquela tela
-- (casa e território). A RLS de `house_members` não basta: ela soma o escopo de monitor e gestor (outras casas) e não
-- separa um território do outro, e o vínculo de território (`unit_members`) só abre a quem gere a unidade.
-- A regra é a de `app.coordinates_house_by_link`, só que presa a um papel: perfil ativo, vínculo de casa aberto e
-- aceito naquela casa e vínculo de território aberto na unidade do papel ou abaixo dela.

create function public.house_members_in(p_house text, p_unit uuid)
returns table (profile_id uuid, unit_name text, accepted_at timestamptz)
language sql
stable
security definer
set search_path = ''
as $$
  select hm.profile_id, mu.name, hm.accepted_at
  from public.role_assignments as r
  join public.units as ru on ru.id = r.unit_id
  join public.house_members as hm
    on hm.house_key = r.house_key
   and hm.left_at is null
   and hm.accepted_at is not null
  join public.unit_members as m
    on m.profile_id = hm.profile_id
   and m.left_at is null
  join public.units as mu on mu.id = m.unit_id
  where app.is_active_member()
    and r.profile_id = (select auth.uid())
    and r.role = 'house_coordinator'
    and r.revoked_at is null
    and r.house_key = p_house
    and r.unit_id = p_unit
    and ru.status = 'active'
    and mu.path operator(extensions.<@) ru.path
    and app.is_active_profile(hm.profile_id)
  order by hm.accepted_at, hm.profile_id;
$$;

comment on function public.house_members_in(text, uuid) is
  'Membros ativos da casa p_house com vínculo de território em p_unit ou abaixo, para quem coordena essa casa nesse território (#540).';

revoke execute on function public.house_members_in(text, uuid) from public, anon;
grant execute on function public.house_members_in(text, uuid) to authenticated;
