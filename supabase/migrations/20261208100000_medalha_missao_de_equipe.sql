-- Medalha automática por missão de equipe concluída (#434, ADR 0019 §8 e ADR 0007 §3).
--
-- UMA medalha nacional (na raiz), para não revelar no perfil em que equipe a pessoa esteve; cada pessoa a recebe uma
-- vez, na primeira missão concluída em que teve tarefa aprovada. A prova é a aprovação, que é sempre de outra pessoa
-- (`approve_team_task` recusa a própria): por isso quem conclui também recebe, se teve a sua aprovada. Quem concede é o
-- sistema (`awarded_by` e `created_by` nulos; audit sem ator). Nome, descrição e justificativa são fixos: nada da
-- missão, que é interna da equipe, vai para o texto público. Não vale para missões concluídas antes desta migration.

create unique index badges_one_team_mission on public.badges (rule_type) where rule_type = 'team_mission_completed';

create function app.award_team_mission_badge(p_mission uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  recipients uuid[];
  root uuid;
  badge uuid;
  badge_name constant text := 'Missão de equipe concluída';
  person uuid;
  next_seq integer;
begin
  -- Só quem é membro de verdade (como em `grant_badge`); quem não é fica de fora sem barrar a conclusão.
  select array_agg(distinct k.assignee_id order by k.assignee_id) into recipients
  from public.team_tasks as k
  where k.mission_id = p_mission
    and k.status = 'approved'
    and k.assignee_id is not null
    and k.approved_by is distinct from k.assignee_id
    and app.is_member_profile(k.assignee_id);
  if recipients is null then
    return;
  end if;

  if not exists (select 1 from public.badges as b where b.rule_type = 'team_mission_completed') then
    -- Sem unidade nacional não há onde criar: a medalha fica de fora, e a conclusão da missão segue.
    select u.id into root from public.units as u where u.parent_id is null order by u.path limit 1;
    if root is null then
      return;
    end if;
    -- Se já houver uma medalha manual com o mesmo nome na raiz, a automática ganha o sufixo.
    insert into public.badges (scope_unit_id, name, description, rule_type)
    select root,
      case when exists (select 1 from public.badges as b where b.scope_unit_id = root and lower(b.name) = lower(badge_name))
        then badge_name || ' (automática)' else badge_name end,
      'Teve uma tarefa aprovada numa missão de equipe que foi concluída.',
      'team_mission_completed'
    on conflict do nothing;
  end if;
  -- A trava na linha da medalha serializa o número de ordem e a conferência de quem já a tem.
  select b.id into badge from public.badges as b where b.rule_type = 'team_mission_completed' for update;
  if badge is null then
    return;
  end if;

  foreach person in array recipients loop
    -- Qualquer concessão anterior conta, inclusive a revogada: o sistema não refaz o que a coordenação desfez.
    continue when exists (select 1 from public.profile_badges as a where a.profile_id = person and a.badge_id = badge);
    update public.badges set last_seq = last_seq + 1 where id = badge returning last_seq into next_seq;
    insert into public.profile_badges (profile_id, badge_id, seq, reason)
    values (person, badge, next_seq, 'Teve tarefa aprovada numa missão de equipe concluída.');
    insert into public.audit_log (actor_id, event, target_id) values (null, 'badge_granted', person);
  end loop;
end;
$$;

comment on function app.award_team_mission_badge(uuid) is
  'Concede a medalha automática a quem teve tarefa aprovada na missão concluída; uma vez por pessoa (#434). Só complete_team_mission chama.';

revoke execute on function app.award_team_mission_badge(uuid) from public, anon, authenticated;

create or replace function public.complete_team_mission(p_mission uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  mission public.team_missions;
begin
  mission := app.lock_mission_to_run(p_mission);
  if exists (select 1 from public.team_tasks as k where k.mission_id = p_mission and k.status in ('todo', 'doing', 'delivered')) then
    raise exception 'a missão ainda tem tarefas em aberto' using errcode = 'invalid_parameter_value';
  end if;
  update public.team_missions set status = 'completed', closed_at = now() where id = p_mission;
  perform app.log_team_event(mission.unit_id, p_mission, null, 'mission_completed', mission.owner_id);
  perform app.award_team_mission_badge(p_mission);
end;
$$;

-- `grant_badge` como na #34, mais uma recusa: medalha que não é manual não se concede na mão.
create or replace function public.grant_badge(p_badge uuid, p_profile uuid, p_reason text)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  caller uuid := (select auth.uid());
  badge public.badges%rowtype;
  scope_path extensions.ltree;
  scope_is_root boolean;
  scope_active boolean;
  reason_clean text := btrim(p_reason);
  new_id uuid;
begin
  -- A trava na linha da medalha serializa o número de ordem.
  select b.* into badge from public.badges as b where b.id = p_badge for update;
  if caller is null or badge.id is null or not app.can_manage_badges(badge.scope_unit_id) then
    raise exception 'sem permissão para conceder esta medalha' using errcode = 'insufficient_privilege';
  end if;
  if badge.rule_type <> 'manual' then
    raise exception 'esta medalha é concedida pelo sistema' using errcode = 'invalid_parameter_value';
  end if;
  -- Ninguém concede a si, e quem criou não recebe a própria medalha (ADR 0007 §3).
  if p_profile = caller or p_profile is not distinct from badge.created_by then
    raise exception 'ninguém cria nem concede medalha para si' using errcode = 'insufficient_privilege';
  end if;
  if reason_clean is null or char_length(reason_clean) not between 3 and 300 or reason_clean ~ '[<>]' then
    raise exception 'justificativa inválida: de 3 a 300 caracteres, sem HTML' using errcode = 'invalid_parameter_value';
  end if;
  select u.path, u.parent_id is null, u.status = 'active' into scope_path, scope_is_root, scope_active
  from public.units as u where u.id = badge.scope_unit_id;
  if not scope_active then
    raise exception 'a unidade desta medalha está arquivada' using errcode = 'invalid_parameter_value';
  end if;
  -- Quem recebe é membro de verdade (não está na /espera) e, se a medalha não é nacional, tem vínculo aberto na
  -- unidade dela ou abaixo.
  if not app.is_member_profile(p_profile) or not (
    scope_is_root or exists (
      select 1 from public.unit_members as m join public.units as u on u.id = m.unit_id
      where m.profile_id = p_profile and m.left_at is null and u.path operator(extensions.<@) scope_path
    )
  ) then
    raise exception 'esta pessoa não pode receber esta medalha' using errcode = 'invalid_parameter_value';
  end if;
  if exists (select 1 from public.profile_badges as a where a.profile_id = p_profile and a.badge_id = p_badge and a.revoked_at is null) then
    raise exception 'a pessoa já tem esta medalha' using errcode = 'unique_violation';
  end if;
  update public.badges set last_seq = last_seq + 1 where id = p_badge returning last_seq into badge.last_seq;
  insert into public.profile_badges (profile_id, badge_id, seq, awarded_by, reason)
  values (p_profile, p_badge, badge.last_seq, caller, reason_clean)
  returning id into new_id;
  insert into public.audit_log (actor_id, event, target_id) values (caller, 'badge_granted', p_profile);
  return new_id;
end;
$$;
