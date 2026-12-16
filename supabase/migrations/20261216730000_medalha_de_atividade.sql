-- Medalha automática da atividade (#704; ADR 0021 §9): quem publica escolhe uma que já pode conceder, e o sistema a concede
-- a quem tiver a resposta aprovada. Nunca a quem publicou a atividade nem a quem criou a medalha.

alter table public.activities add column badge_id uuid references public.badges (id) on delete set null;
create index activities_badge_idx on public.activities (badge_id) where badge_id is not null;

drop function public.create_activity(uuid, text, uuid, text, text, date);
create function public.create_activity(p_unit uuid, p_house text, p_assignee uuid, p_title text, p_description text, p_due date, p_badge uuid default null)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  new_id uuid;
begin
  if not coalesce(app.can_publish_activity(p_unit, p_house), false) then
    raise exception 'sem permissão para publicar aqui' using errcode = 'insufficient_privilege';
  end if;
  perform app.check_team_text(p_title, p_description, 500);
  if p_due is null then
    raise exception 'a atividade precisa de prazo' using errcode = 'invalid_parameter_value';
  end if;
  perform 1 from public.units as u where u.id = p_unit and u.status = 'active' for share;
  if not found then
    raise exception 'unidade inválida' using errcode = 'invalid_parameter_value';
  end if;
  -- O papel fica travado até o fim: uma revogação concorrente espera.
  perform 1 from public.role_assignments as r
  where r.profile_id = (select auth.uid()) and r.unit_id = p_unit and r.revoked_at is null for share;
  if not app.can_publish_activity(p_unit, p_house) then
    raise exception 'sem permissão para publicar aqui' using errcode = 'insufficient_privilege';
  end if;
  if p_assignee is not null then
    if p_house is null then
      raise exception 'só a atividade de casa vai para uma pessoa' using errcode = 'invalid_parameter_value';
    end if;
    -- Resposta única para "não é da casa", "não é daqui" e "não existe".
    if not app.activity_reaches(p_unit, p_house, null, p_assignee) then
      raise exception 'sem permissão para atribuir a esta pessoa' using errcode = 'insufficient_privilege';
    end if;
  end if;
  -- A medalha é das que quem publica já pode conceder, manual, e vale para quem recebe (a unidade dela contém o alvo).
  if p_badge is not null then
    if not exists (select 1 from public.badges as b where b.id = p_badge and app.can_manage_badges(b.scope_unit_id)) then
      raise exception 'sem permissão para conceder esta medalha' using errcode = 'insufficient_privilege';
    end if;
    if not exists (select 1 from public.badges as b
        join public.units as su on su.id = b.scope_unit_id and su.status = 'active'
        join public.units as target on target.id = p_unit
        where b.id = p_badge and b.rule_type = 'manual' and (su.parent_id is null or target.path operator(extensions.<@) su.path)) then
      raise exception 'esta medalha não serve para esta atividade' using errcode = 'invalid_parameter_value';
    end if;
  end if;
  insert into public.activities (unit_id, house_key, assignee_id, title, description, due_on, created_by, badge_id)
  values (p_unit, p_house, p_assignee, btrim(p_title), nullif(btrim(p_description), ''), p_due, (select auth.uid()), p_badge)
  returning id into new_id;
  perform app.log_activity_event(new_id, p_unit, 'activity_created', p_assignee, null, p_due);
  return new_id;
end;
$$;
revoke execute on function public.create_activity(uuid, text, uuid, text, text, date, uuid) from public, anon;
grant execute on function public.create_activity(uuid, text, uuid, text, text, date, uuid) to authenticated;

create function public.activity_badge_options()
returns table (id uuid, name text)
language sql
stable
security definer
set search_path = ''
as $$
  select b.id, b.name
  from public.badges as b
  join public.units as u on u.id = b.scope_unit_id and u.status = 'active'
  where (select app.is_active_member()) and b.rule_type = 'manual' and app.can_manage_badges(b.scope_unit_id)
  order by b.name, b.id
  limit 200;
$$;
revoke execute on function public.activity_badge_options() from public, anon;
grant execute on function public.activity_badge_options() to authenticated;

-- Quem não pode receber (fora da unidade da medalha, ainda na espera, já a teve) fica de fora sem barrar a aprovação.
create function app.tg_activity_responses_award_badge()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  activity public.activities;
  badge public.badges;
  next_seq integer;
begin
  select * into activity from public.activities as a where a.id = new.activity_id;
  if activity.badge_id is null or new.profile_id is not distinct from activity.created_by then
    return new;
  end if;
  -- A trava na linha da medalha serializa o número de ordem e a conferência de quem já a tem.
  select * into badge from public.badges as b where b.id = activity.badge_id and b.rule_type = 'manual' for update;
  if badge.id is null or new.profile_id is not distinct from badge.created_by or not app.is_member_profile(new.profile_id) then
    return new;
  end if;
  if not exists (select 1 from public.units as su where su.id = badge.scope_unit_id and su.status = 'active' and (su.parent_id is null or exists (
      select 1 from public.unit_members as m join public.units as u on u.id = m.unit_id
      where m.profile_id = new.profile_id and m.left_at is null and u.path operator(extensions.<@) su.path))) then
    return new;
  end if;
  -- Qualquer concessão anterior conta, inclusive a revogada: o sistema não refaz o que a coordenação desfez.
  if exists (select 1 from public.profile_badges as a where a.profile_id = new.profile_id and a.badge_id = badge.id) then
    return new;
  end if;
  update public.badges set last_seq = last_seq + 1 where id = badge.id returning last_seq into next_seq;
  insert into public.profile_badges (profile_id, badge_id, seq, awarded_by, reason)
  values (new.profile_id, badge.id, next_seq, activity.created_by, 'Cumpriu uma atividade que vale esta medalha.');
  insert into public.audit_log (actor_id, event, target_id) values (null, 'badge_granted', new.profile_id);
  return new;
end;
$$;
revoke execute on function app.tg_activity_responses_award_badge() from public;
create trigger activity_responses_award_badge after update of status on public.activity_responses for each row
  when (old.status <> 'approved' and new.status = 'approved')
  execute function app.tg_activity_responses_award_badge();
