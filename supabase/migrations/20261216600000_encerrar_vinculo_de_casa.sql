-- Encerrar o vínculo de casa (#702, decisão da #588, ADR 0017).
-- 1. `end_house_membership(pessoa)`: encerra o vínculo aberto e aceito de quem a coordenação alcança (o coordenador da
--    casa só na casa e no território dele; monitor e gestor por um papel deles sobre o território da pessoa),
--    nunca o próprio, e grava `house_ended` (alvo = a pessoa, casa = a encerrada). Recusa tudo o mais com 42501, sem
--    dizer se a pessoa existe.
-- 2. O UPDATE direto em `house_members` (política `house_members_update` e o grant de `left_at`) sai: ninguém o usava
--    fora dos testes (app, seeds e scripts não gravam `left_at`; as funções que encerram ou trocam a casa são security
--    definer), e por ele o encerramento não ia para o audit_log.
-- 3. `accept_house`: quem teve o vínculo encerrado pela coordenação escolhe OUTRA casa na hora, sozinha, mesmo fora da
--    janela de troca (sem casa aberta, a janela não entra); voltar para a MESMA casa continua só com a coordenação
--    (C7602). Resto como em 20261212150000.
-- 4. `house_members_in` diz quem tem papel ativo, para a confirmação avisar "esta pessoa perde a coordenação até ter
--    casa" (ADR 0017), sem bloquear.
-- 5. Auditoria: o evento novo, a casa obrigatória nele, e a própria pessoa o lê (como `house_changed`).

-- ---------------------------------------------------------------------------------------
-- 5. Auditoria (antes da função que grava o evento)
-- ---------------------------------------------------------------------------------------
alter table public.audit_log drop constraint audit_log_event_check;
alter table public.audit_log add constraint audit_log_event_check check (event in (
  'contact_viewed', 'role_granted', 'role_revoked', 'member_moved', 'logo_approved',
  'export', 'badge_granted', 'badge_revoked', 'submission_approved',
  'submission_rejected', 'points_adjusted', 'account_deleted',
  'allowlist_imported', 'access_granted', 'access_blocked', 'data_exported',
  'house_accepted', 'questionnaire_consented', 'consent_accepted',
  'member_blocked', 'member_unblocked',
  'house_analysis_requested', 'house_analysis_resolved',
  'questionnaire_access_granted', 'questionnaire_access_revoked',
  'questionnaire_result_viewed', 'house_changed',
  'house_window_opened', 'house_window_closed',
  'skill_suggestion_decided', 'skill_reactivated',
  'skills_searched',
  'skill_created', 'skill_renamed', 'skill_moved', 'skill_deactivated', 'skill_merged', 'skill_group_renamed',
  'members_attached_to_state',
  'news_published', 'news_archived',
  'academy_approved', 'academy_refused',
  'people_searched_by_name', 'people_searched_by_email',
  'badge_created', 'badge_image_changed',
  'cohort_candidates_read',
  'region_coverage_changed', 'team_moved',
  'region_created',
  'contact_requested', 'contact_granted', 'contact_refused', 'contact_revoked',
  'cycle_created', 'cycle_started', 'cycle_closed', 'cycle_reopened', 'cycle_dates_changed', 'cycle_window_set',
  'team_swap_requested', 'team_swap_cancelled', 'team_swap_approved', 'team_swap_moved', 'team_swap_refused',
  'team_swap_expired', 'team_swap_closed',
  'reported_conversation_opened', 'message_report_resolved',
  'house_ended'
));

alter table public.audit_log drop constraint audit_log_reason_by_event;
alter table public.audit_log add constraint audit_log_reason_by_event check (
  case
    when event in ('access_granted', 'access_blocked') then coalesce(reason in ('manual', 'import'), false)
    when event = 'house_accepted' then coalesce(reason in ('self', 'questionnaire'), false)
    when event = 'house_changed' then coalesce(reason in ('self', 'coordination'), false)
    when event = 'contact_viewed' then coalesce(reason in ('whatsapp', 'social', 'email'), false)
    when event = 'member_blocked' then reason is null or reason in ('impersonation', 'conduct', 'other')
    when event = 'allowlist_imported' then reason is null or reason = 'manual'
    when event = 'contact_revoked' then coalesce(reason in ('owner', 'left_team', 'team_archived'), false)
    when event = 'cycle_window_set' then coalesce(reason in ('registration:auto', 'registration:open', 'registration:closed',
                                                         'swap:auto', 'swap:open', 'swap:closed'), false)
    when event = 'cycle_dates_changed' then reason is null or reason ~ (
      '^start:(\d{4}-\d{2}-\d{2}|-)>(\d{4}-\d{2}-\d{2}|-);end:(\d{4}-\d{2}-\d{2}|-)>(\d{4}-\d{2}-\d{2}|-)$')
    when event = 'reported_conversation_opened' then coalesce(reason in ('harassment', 'threat', 'spam', 'other'), false)
    when event = 'message_report_resolved' then coalesce(reason in ('action_taken', 'dismissed'), false)
    else reason is null
  end
);

alter table public.audit_log
  drop constraint audit_log_house_key_by_event,
  add constraint audit_log_house_key_by_event check (
    case
      when event = 'house_accepted' then house_key is not null and target_id = actor_id
      when event in ('house_changed', 'house_ended') then house_key is not null and target_id is not null and actor_id is not null
      else house_key is null
    end
  ) not valid;

create or replace function app.can_read_audit(event text, target uuid, actor uuid default null, house text default null)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select (
      app.is_onboarding_member()
      and (
        (event in ('house_accepted', 'questionnaire_consented') and actor is not null and actor = (select auth.uid()))
        or (event in ('house_changed', 'house_ended') and target = (select auth.uid()))
      )
    )
    or (
      app.is_active_member()
      and (
        (event = 'allowlist_imported' and app.manages_root())
        or (event in ('house_window_opened', 'house_window_closed') and app.manages_root())
        -- Denúncias de mensagem (ADR 0023): só a nacional, e nunca quem foi denunciado.
        or (event in ('reported_conversation_opened', 'message_report_resolved') and app.manages_root()
            and not app.message_report_about_caller(target))
        or (event in ('cycle_created', 'cycle_started', 'cycle_closed', 'cycle_reopened', 'cycle_dates_changed',
                      'cycle_window_set') and app.manages_root())
        or (event in ('house_analysis_requested', 'house_analysis_resolved') and app.manages_root())
        or (
          event in ('house_analysis_requested', 'house_analysis_resolved')
          and target is not null
          and app.has_questionnaire_delegation_over(target)
        )
        or (event in ('questionnaire_access_granted', 'questionnaire_access_revoked', 'questionnaire_result_viewed') and app.manages_root())
        or (
          target is not null
          and event not in ('house_analysis_requested', 'house_analysis_resolved',
                            'questionnaire_access_granted', 'questionnaire_access_revoked',
                            'questionnaire_result_viewed',
                            -- Pedido de contato (#534): a coordenação não sabe quem pediu, liberou ou recusou.
                            'contact_requested', 'contact_granted', 'contact_refused', 'contact_revoked',
                            'reported_conversation_opened', 'message_report_resolved')
          and app.follows_member(target)
        )
        or (
          event = 'house_accepted'
          and target is not null
          and house is not null
          and house = app.open_house_of(target)
          and app.is_house_coordinator_of((select auth.uid()), target)
        )
      )
    );
$$;

-- ---------------------------------------------------------------------------------------
-- 1. end_house_membership
-- ---------------------------------------------------------------------------------------
-- Alcance sobre os papéis (revisão do #718, regra decidida em 16/12; ADR 0017): encerrar o vínculo tira a coordenação
-- da pessoa até ela ter casa, então quem encerra precisa alcançar TODOS os papéis ativos dela. Um papel da pessoa
-- (`tr` na unidade `tu`) é alcançado por um papel de quem chama (`cr` na unidade `cu`, não revogado, em unidade ativa;
-- monitor, gestor ou coordenador da casa do vínculo) quando `tu` está em `cu` ou abaixo e:
--   - `cr` é o gestor da Nacional (raiz): alcança tudo, inclusive outro gestor nacional; com papel nacional, só a Nacional;
--   - `tu` está ABAIXO de `cu`: o nível de `cr` é pelo menos o de `tr`;
--   - `tu` é a MESMA unidade: o nível de `cr` é maior que o de `tr` (par não encerra par).
-- Níveis: gestor e administrador técnico 3, monitor 2, coordenador de casa e porta-voz 1; papel desconhecido não é
-- alcançado. Papel em unidade arquivada continua contando para a pessoa (protege mais).
create function app.reaches_all_roles(p_caller uuid, p_target uuid, p_house text)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  with rank (role, n) as (
    values ('manager', 3), ('tech_admin', 3), ('monitor', 2), ('house_coordinator', 1), ('spokesperson', 1)
  ),
  caller_roles as (
    select r.role, cu.path, coalesce((select k.n from rank as k where k.role = r.role), 0) as n
    from public.role_assignments as r
    join public.units as cu on cu.id = r.unit_id
    where r.profile_id = p_caller
      and r.revoked_at is null
      and cu.status = 'active'
      and (r.role in ('monitor', 'manager') or (r.role = 'house_coordinator' and r.house_key = p_house))
  )
  select not exists (
    select 1
    from public.role_assignments as t
    join public.units as tu on tu.id = t.unit_id
    where t.profile_id = p_target
      and t.revoked_at is null
      and not exists (
        select 1
        from caller_roles as c
        where tu.path operator(extensions.<@) c.path
          and (
            (c.role = 'manager' and extensions.nlevel(c.path) = 1)
            or (extensions.nlevel(tu.path) > extensions.nlevel(c.path) and c.n >= coalesce((select k.n from rank as k where k.role = t.role), 99))
            or (extensions.nlevel(tu.path) = extensions.nlevel(c.path) and c.n > coalesce((select k.n from rank as k where k.role = t.role), 99))
          )
      )
  );
$$;

comment on function app.reaches_all_roles(uuid, uuid, text) is
  'Quem chama alcança todos os papéis ativos da pessoa (encerrar o vínculo de casa tira a coordenação dela; #702, ADR 0017).';

revoke execute on function app.reaches_all_roles(uuid, uuid, text) from public, anon, authenticated;

create function public.end_house_membership(p_profile uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  caller uuid := (select auth.uid());
  link_id uuid;
  link_house text;
begin
  if caller is null or p_profile is null or p_profile = caller or not app.is_active_member() then
    raise exception 'sem permissão para encerrar este vínculo' using errcode = 'insufficient_privilege';
  end if;

  select h.id, h.house_key into link_id, link_house
  from public.house_members as h
  where h.profile_id = p_profile and h.left_at is null and h.accepted_at is not null
  for update;

  -- O coordenador da casa, só na casa e no território dele (`coordinates_house_by_link`); monitor e gestor, por um papel
  -- deles de verdade sobre o vínculo de território da pessoa. O monitor derivado do coordenador de casa da região (#582)
  -- não entra: por ele o coordenador da casa P encerraria quem é da casa Q.
  if link_id is null
    or not app.is_active_profile(p_profile)
    or not (
      app.coordinates_house_by_link(caller, p_profile, link_house)
      or exists (
        select 1
        from public.role_assignments as r
        join public.units as ru on ru.id = r.unit_id
        join public.unit_members as m on m.profile_id = p_profile and m.left_at is null
        join public.units as mu on mu.id = m.unit_id
        where r.profile_id = caller
          and r.revoked_at is null
          and r.role in ('monitor', 'manager')
          and ru.status = 'active'
          and mu.path operator(extensions.<@) ru.path
      )
    )
    -- Quem tem papel perde a coordenação até ter casa: só encerra quem alcança todos os papéis dela.
    or not app.reaches_all_roles(caller, p_profile, link_house)
  then
    raise exception 'sem permissão para encerrar este vínculo' using errcode = 'insufficient_privilege';
  end if;

  -- O trigger `house_members_set_ended_by` grava quem encerrou (quem está no JWT).
  update public.house_members set left_at = now() where id = link_id;

  insert into public.audit_log (actor_id, event, target_id, house_key)
  values (caller, 'house_ended', p_profile, link_house);
end;
$$;

comment on function public.end_house_membership(uuid) is
  'A coordenação encerra o vínculo de casa aberto e aceito de quem alcança (nunca o próprio) e audita house_ended (#702, ADR 0017).';

revoke execute on function public.end_house_membership(uuid) from public, anon;
grant execute on function public.end_house_membership(uuid) to authenticated;

-- ---------------------------------------------------------------------------------------
-- 2. Sem UPDATE direto
-- ---------------------------------------------------------------------------------------
drop policy house_members_update on public.house_members;
revoke update (left_at) on public.house_members from authenticated;
revoke update on public.house_members from authenticated;

-- ---------------------------------------------------------------------------------------
-- 3. accept_house: outra casa na hora; a mesma, só com a coordenação
-- ---------------------------------------------------------------------------------------
create or replace function public.accept_house(p_house_key text, p_join_method text, p_term_version text)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  caller uuid := (select auth.uid());
  consent_ver text;
  open_id uuid;
  open_house text;
  open_accepted timestamptz;
  new_id uuid;
begin
  if caller is null then
    raise exception 'sessão obrigatória' using errcode = 'insufficient_privilege';
  end if;

  perform 1 from public.profiles as p where p.id = caller for update;
  if not app.is_onboarding_member() then
    raise exception 'só quem está ativo escolhe a casa' using errcode = 'insufficient_privilege';
  end if;

  if p_join_method is null or p_join_method not in ('self', 'questionnaire') then
    raise exception 'forma de entrada inválida' using errcode = 'invalid_parameter_value';
  end if;
  if p_join_method = 'questionnaire' then
    if not exists (
      select 1 from public.questionnaire_consents as c
      where c.profile_id = caller and c.term_version = p_term_version
    ) then
      raise exception 'o questionário exige o termo desta versão aceito'
        using errcode = 'invalid_parameter_value';
    end if;
    consent_ver := p_term_version;
  end if;

  select h.id, h.house_key, h.accepted_at
  into open_id, open_house, open_accepted
  from public.house_members as h
  where h.profile_id = caller and h.left_at is null
  for update;

  if open_accepted is not null then
    if open_house is not distinct from p_house_key then
      return open_id;
    end if;
    -- Outra casa: só com a janela de troca aberta (#607). FOR SHARE: uma mudança concorrente da janela
    -- (`set_cycle_window` trava a linha com FOR UPDATE) espera esta troca terminar ou a precede.
    perform 1 from public.cycle_windows as w where w.singleton for share;
    if not app.swap_window_open() then
      raise exception 'a janela de troca está fechada' using errcode = 'C7605';
    end if;
  end if;

  if p_house_key is null or not app.is_open_house(p_house_key) then
    raise exception 'casa indisponível' using errcode = 'no_data_found';
  end if;

  if exists (
    select 1 from public.house_members as h
    where h.profile_id = caller
      and h.house_key = p_house_key
      and h.left_at is not null
      and not h.moved
      and h.ended_by is distinct from caller
  ) then
    raise exception 'a coordenação encerrou o seu vínculo com esta casa; a volta para ela é com a coordenação'
      using errcode = 'C7602';
  end if;

  begin
    if open_id is not null then
      update public.house_members set left_at = now(), moved = (open_accepted is not null) where id = open_id;
    end if;

    insert into public.house_members (profile_id, house_key, join_method, accepted_at, consent_version)
    values (caller, p_house_key, p_join_method, now(), consent_ver)
    returning id into new_id;
  exception when unique_violation then
    raise exception 'a casa mudou enquanto a troca era feita; tente de novo' using errcode = 'C7604';
  end;

  if open_accepted is not null then
    insert into public.audit_log (actor_id, event, target_id, reason, house_key)
    values (caller, 'house_changed', caller, 'self', p_house_key);
  else
    insert into public.audit_log (actor_id, event, target_id, reason, term_version, house_key)
    values (caller, 'house_accepted', caller, p_join_method, consent_ver, p_house_key);
  end if;
  return new_id;
end;
$$;

comment on function public.accept_house(text, text, text) is
  'Quem chama define a casa nacional `house_key`; trocar de casa só com a janela de troca do ciclo aberta (C7605, #607); a casa que a coordenação encerrou não volta sozinha (C7602, #702). Guarda a forma e a versão do termo (ADR 0011, ADR 0016).';

-- ---------------------------------------------------------------------------------------
-- 4. house_members_in com o papel ativo
-- ---------------------------------------------------------------------------------------
drop function public.house_members_in(text, uuid);

create function public.house_members_in(p_house text, p_unit uuid)
returns table (profile_id uuid, unit_name text, accepted_at timestamptz, has_role boolean)
language sql
stable
security definer
set search_path = ''
as $$
  select hm.profile_id, mu.name, hm.accepted_at,
    exists (
      select 1 from public.role_assignments as a
      where a.profile_id = hm.profile_id and a.revoked_at is null
    )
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
  'Membros ativos da casa p_house com vínculo de território em p_unit ou abaixo, para quem coordena essa casa nesse território (#540); has_role diz se a pessoa tem papel ativo (#702).';

revoke execute on function public.house_members_in(text, uuid) from public, anon;
grant execute on function public.house_members_in(text, uuid) to authenticated;

notify pgrst, 'reload schema';
