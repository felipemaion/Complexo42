-- Teto de membros por equipe NO BANCO (#28). O `add_team_members` já aceitava `p_max`, mas quem chamava mandava o valor:
-- com `null` (ou um número alto) não havia limite (R15: regra de negócio no banco). Agora o teto é do banco
-- (`app.team_max_members()`, provisório: 100) e `p_max` só pode APERTAR o limite, nunca afrouxar. O app repete o número
-- só para mostrar as vagas (um teste confere que os dois são iguais).

create function app.team_max_members()
returns integer
language sql
immutable
set search_path = ''
as $$ select 100 $$;

comment on function app.team_max_members() is 'Teto provisório de membros vigentes por equipe (#28).';
revoke execute on function app.team_max_members() from public, anon, authenticated;

-- Mesma função da migration de equipes, com o teto do banco.
create or replace function public.add_team_members(p_team uuid, p_profiles uuid[], p_max integer default null)
returns table (profile_id uuid, added boolean)
language plpgsql
security definer
set search_path = ''
as $$
#variable_conflict use_column
declare
  caller uuid := (select auth.uid());
  pid uuid;
  current_unit uuid;
  open_count integer;
  cap integer := app.team_max_members();
begin
  if caller is null or p_team is null or not app.is_active_member() or not app.can_manage_unit(p_team) then
    raise exception 'sem permissão para mexer nesta equipe' using errcode = 'insufficient_privilege';
  end if;
  -- Trava a equipe ANTES de conferir se está ativa: sem isso, um `archive_team` concorrente passa entre a checagem e a trava.
  perform 1 from public.units as u where u.id = p_team for update;
  if not exists (
    select 1 from public.units as u join public.unit_types as t on t.id = u.type_id
    where u.id = p_team and t.is_team and u.status = 'active'
  ) then
    raise exception 'equipe inválida' using errcode = 'invalid_parameter_value';
  end if;
  if p_profiles is null or cardinality(p_profiles) > 200 or (p_max is not null and p_max < 1) then
    raise exception 'lista de pessoas inválida' using errcode = 'invalid_parameter_value';
  end if;

  for pid in select distinct x from unnest(p_profiles) as x where x is not null order by x loop
    profile_id := pid;
    added := false;
    perform 1 from public.profiles as p where p.id = pid for update;

    if pid <> caller and app.can_view_profile(pid) then
      current_unit := null;
      select m.unit_id into current_unit
      from public.unit_members as m
      where m.profile_id = pid and m.left_at is null;

      if current_unit = p_team then
        added := true;
      elsif current_unit is null or app.can_manage_unit(current_unit) then
        select count(*) into open_count from public.unit_members as m where m.unit_id = p_team and m.left_at is null;
        if open_count < least(coalesce(p_max, cap), cap) then
          update public.unit_members as m set left_at = now() where m.profile_id = pid and m.left_at is null;
          insert into public.unit_members (unit_id, profile_id) values (p_team, pid);
          insert into public.audit_log (actor_id, event, target_id, from_unit_id, to_unit_id)
          values (caller, 'member_moved', pid, current_unit, p_team);
          added := true;
        end if;
      end if;
    end if;
    return next;
  end loop;
end;
$$;

comment on function public.add_team_members(uuid, uuid[], integer) is
  'Põe pessoas na equipe (encerra o vínculo anterior). Respeita o teto de membros do banco (app.team_max_members); p_max só o reduz. Resposta parcial por id, sem o motivo da recusa (#28).';
