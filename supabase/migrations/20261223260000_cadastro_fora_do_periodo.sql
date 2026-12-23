-- Cadastro fora do período (#701, decisão da #612 de 16/12; ADR 0016 item 11 e ADR 0008 §1).
--
-- 1. `app.registration_open()`: aberto com um ciclo em andamento, mesmo sem datas, ou de 1 mês antes até o início previsto
--    do próximo ciclo; a nacional ainda força aberto ou fechado.
-- 2. O primeiro acesso com o cadastro fechado vai para a espera, mesmo na lista de autorizados: a linha do perfil nasce
--    `waitlisted`, com o HMAC guardado em `access_waitlist_hmac`, como já era com quem está fora da lista. Quem já é
--    membro não passa por aqui. Sem gestor na raiz ninguém poderia abrir o cadastro: a trava só vale depois do primeiro.
-- 3. Quem espera só por isso (HMAC guardado e na lista; conta não suspensa) entra quando o cadastro abre: na hora, se foi
--    a nacional (janela, ciclo ou data: gatilhos); se foi o calendário, na próxima visita de quem espera, que libera todos
--    (não há agendador no banco). Auditoria: um `registration_released` por liberação, só com a quantidade.
-- 4. Importar a lista com o cadastro fechado não libera quem espera: senão, reenviar a mesma lista furaria o período. Quem
--    foi importado passa a esperar só a abertura. `decide_access` (a coordenação libera uma pessoa à mão) não muda.
-- 5. Quem só espera a abertura sai da fila de liberação e da contagem dela; a nacional lê quantos são em
--    `cycle_admin_state()`.
--
-- Para desfazer: recriar `registration_open` e `cycle_admin_state` de 20261212150000, `resolve_access` de 20261127210000,
-- `import_allowlist` de 20261128320000, `list_waitlist` de 20261216100000, `coordination_pending` de 20261223250000 e
-- `can_read_audit` de 20261216600000; dropar os dois gatilhos e as funções novas. O evento de auditoria pode ficar.

-- ---------------------------------------------------------------------------------------
-- 1. A regra do período
-- ---------------------------------------------------------------------------------------
create or replace function app.registration_open()
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select coalesce((
    select case w.registration_mode
      when 'open' then true
      when 'closed' then false
      else exists (
        select 1 from public.cycles as c
        where c.status = 'running'
          or (c.status = 'planned' and c.planned_start is not null
              and app.local_today() between (c.planned_start - interval '1 month')::date and c.planned_start)
      )
    end
    from public.cycle_windows as w where w.singleton
  ), false);
$$;

-- O primeiro acesso entra agora? Com o cadastro aberto, ou enquanto a raiz não tem gestor (o primeiro gestor não trava).
create function app.first_access_open()
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select app.registration_open() or not exists (
    select 1 from public.role_assignments as r
    join public.units as u on u.id = r.unit_id
    where u.parent_id is null and r.role = 'manager' and r.revoked_at is null
  );
$$;

-- Quem espera só o cadastro abrir. Desbloqueado não tem HMAC guardado e suspenso não é liberado sozinho: ficam na fila.
create function app.registration_waiters()
returns setof uuid
language sql
stable
security definer
set search_path = ''
as $$
  select p.id
  from public.profiles as p
  join public.access_waitlist_hmac as w on w.profile_id = p.id
  join public.access_allowlist as a on a.email_hmac = w.email_hmac
  where p.access_status = 'waitlisted' and p.status <> 'suspended';
$$;

-- ---------------------------------------------------------------------------------------
-- 2. Auditoria: `registration_released`, só com a quantidade; só a nacional lê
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
  -- `house_ended` é da #702 (20261216600000): repetido aqui para esta lista, posterior, não o apagar.
  'house_ended', 'badge_not_granted',
  -- #742: leitura dos links das redes de uma resposta (ADR 0027 §4).
  'activity_links_viewed', 'member_relocated',
  -- #753: o pedido de remanejamento.
  'relocation_requested', 'relocation_request_approved', 'relocation_request_refused', 'relocation_request_cancelled',
  'relocation_request_expired', 'relocation_request_closed',
  -- #701: quem esperava só o cadastro abrir entrou (só a quantidade).
  'registration_released'
));

alter table public.audit_log drop constraint audit_log_item_count_only_for_batches;
alter table public.audit_log add constraint audit_log_item_count_only_for_batches
  check ((event in ('allowlist_imported', 'members_attached_to_state', 'region_coverage_changed', 'registration_released'))
         = (item_count is not null));

-- Como em 20261216600000_encerrar_vinculo_de_casa.sql, com `registration_released` entre os eventos da nacional.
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
                      'cycle_window_set', 'registration_released') and app.manages_root())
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
-- 3. A liberação
-- ---------------------------------------------------------------------------------------
-- `p_actor`: a nacional, quando foi ela que abriu; nulo quando foi o calendário (quem voltou não é o autor).
create function app.release_registration_waiters(p_actor uuid)
returns integer
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  released integer;
begin
  if not app.first_access_open() then
    return 0;
  end if;
  -- Uma liberação por vez (a importação usa a mesma trava): duas não travam as mesmas linhas em ordens diferentes.
  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('access_release', 0));
  with entered as (
    update public.profiles as p
    set access_status = 'active', status = 'active'
    where p.id in (select app.registration_waiters()) and p.access_status = 'waitlisted'
    returning p.id
  ),
  forgotten as (
    delete from public.access_waitlist_hmac as w using entered as e where w.profile_id = e.id
  )
  select count(*)::integer into released from entered;
  if released > 0 then
    insert into public.audit_log (actor_id, event, item_count) values (p_actor, 'registration_released', released);
  end if;
  return released;
end;
$$;

create function app.tg_registration_opened()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  perform app.release_registration_waiters((select auth.uid()));
  return null;
end;
$$;

create trigger cycle_windows_registration_opened
  after update of registration_mode on public.cycle_windows
  for each statement execute function app.tg_registration_opened();
create trigger cycles_registration_opened
  after insert or update of status, planned_start on public.cycles
  for each statement execute function app.tg_registration_opened();

-- ---------------------------------------------------------------------------------------
-- 4. O primeiro acesso
-- ---------------------------------------------------------------------------------------
-- Como em 20261127210000_profile_incomplete.sql, com o período. O app chama também a cada visita de quem está na espera.
create or replace function public.resolve_access(p_email_hmac text)
returns text
language plpgsql
security definer
set search_path = ''
as $$
declare
  caller uuid := (select auth.uid());
  current_status text;
  listed boolean;
  decided text;
begin
  if caller is null then
    raise exception 'sessão obrigatória' using errcode = 'insufficient_privilege';
  end if;
  if p_email_hmac is null or p_email_hmac !~ '^[0-9a-f]{64}$' then
    raise exception 'HMAC em formato inválido' using errcode = 'invalid_parameter_value';
  end if;

  -- O calendário pode ter aberto o cadastro desde a última visita. Antes de travar a própria linha (ordem das travas), e
  -- pelo HMAC guardado no primeiro login: o apresentado agora não serve para testar a lista.
  if caller in (select app.registration_waiters()) then
    perform app.release_registration_waiters(null);
  end if;

  -- Trava a linha: duas chamadas simultâneas não decidem duas vezes.
  select p.access_status into current_status
  from public.profiles as p
  where p.id = caller
  for update;

  if current_status is not null and current_status <> 'pending' then
    return current_status;
  end if;

  listed := exists (select 1 from public.access_allowlist as a where a.email_hmac = p_email_hmac);

  if current_status is null then
    -- Sem perfil e fora da lista: segue sem linha (preenche o perfil e então vai para a espera).
    if not listed then
      return null;
    end if;
    -- Na lista: a linha nasce incompleta (ADR 0017), liberada ou, com o cadastro fechado, na espera.
    if app.first_access_open() then
      insert into public.profiles (id, status, access_status) values (caller, 'active', 'active')
      on conflict (id) do nothing;
      return 'active';
    end if;
    insert into public.profiles (id, access_status) values (caller, 'waitlisted') on conflict (id) do nothing;
    decided := 'waitlisted';
  else
    decided := case when listed and app.first_access_open() then 'active' else 'waitlisted' end;
    update public.profiles
    set access_status = decided,
        status = case when decided = 'active' and status = 'pending' then 'active' else status end
    where id = caller;
  end if;

  -- Na espera: guarda o HMAC, para a abertura do cadastro ou a importação que o trouxer liberar a pessoa.
  if decided = 'waitlisted' then
    insert into public.access_waitlist_hmac (profile_id, email_hmac)
    values (caller, p_email_hmac)
    on conflict (profile_id) do update set email_hmac = excluded.email_hmac, created_at = now();
  end if;

  return decided;
end;
$$;

comment on function public.resolve_access(text) is
  'Primeiro acesso: active se o HMAC está na lista e o cadastro está aberto (#701); senão, waitlisted. Só o perfil de quem chama.';

-- A tela da espera diz o motivo: falta só o cadastro abrir? Só sobre quem chama.
create function public.waiting_for_registration()
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select (select auth.uid()) in (select app.registration_waiters());
$$;

comment on function public.waiting_for_registration() is
  'Quem chama está na lista de autorizados e espera só o cadastro abrir (#701).';

-- ---------------------------------------------------------------------------------------
-- 5. Importação e filas
-- ---------------------------------------------------------------------------------------
-- Como em 20261128320000_allowlist_manual_add_limit.sql, sem liberar com o cadastro fechado.
create or replace function public.import_allowlist(p_email_hmacs text[], p_source text, p_reason text)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  manual_max constant integer := 30;
  manual_window constant interval := interval '10 minutes';
  received integer;
  added integer;
  promoted integer;
begin
  if not app.can_import_allowlist() then
    raise exception 'só o gestor importa a lista' using errcode = 'insufficient_privilege';
  end if;
  if p_source is null or p_source not in ('form', 'academy', 'manual') then
    raise exception 'origem inválida' using errcode = 'invalid_parameter_value';
  end if;
  if p_reason is null or p_reason not in ('manual', 'import') then
    raise exception 'motivo inválido' using errcode = 'invalid_parameter_value';
  end if;
  if p_email_hmacs is null or cardinality(p_email_hmacs) = 0
     or cardinality(p_email_hmacs) > 50000 then
    raise exception 'a lista precisa ter de 1 a 50000 itens' using errcode = 'invalid_parameter_value';
  end if;
  if exists (
    select 1 from unnest(p_email_hmacs) as h(v)
    where h.v is null or h.v !~ '^[0-9a-f]{64}$'
  ) then
    raise exception 'HMAC em formato inválido' using errcode = 'invalid_parameter_value';
  end if;

  if p_reason = 'manual' then
    perform pg_advisory_xact_lock(hashtextextended('allowlist_manual:' || (select auth.uid())::text, 0));
    if (
      select count(*) from public.audit_log as a
      where a.actor_id = (select auth.uid())
        and a.event = 'allowlist_imported'
        and a.reason = 'manual'
        and a.created_at > now() - manual_window
    ) >= manual_max then
      raise exception 'limite de inclusões à mão atingido'
        using errcode = 'program_limit_exceeded';
    end if;
  end if;

  select count(distinct h.v)::integer into received from unnest(p_email_hmacs) as h(v);
  with inserted as (
    insert into public.access_allowlist (email_hmac, source, added_by)
    select distinct h.v, p_source, (select auth.uid())
    from unnest(p_email_hmacs) as h(v)
    on conflict (email_hmac) do nothing
    returning 1
  )
  select count(*)::integer into added from inserted;

  insert into public.audit_log (actor_id, event, item_count, reason)
  values ((select auth.uid()), 'allowlist_imported', received,
          case when p_reason = 'manual' then 'manual' else null end);

  -- Com o cadastro fechado (#701) ninguém é liberado: quem espera entra quando ele abrir. Mesma trava da liberação.
  perform pg_advisory_xact_lock(hashtextextended('access_release', 0));
  with released as (
    update public.profiles as p
    set access_status = 'active', status = 'active'
    from public.access_waitlist_hmac as w
    where w.profile_id = p.id
      and p.access_status = 'waitlisted'
      and p.status <> 'suspended'
      and w.email_hmac = any (p_email_hmacs)
      and (select app.first_access_open())
    returning p.id
  ),
  forgotten as (
    delete from public.access_waitlist_hmac as w
    using released as r
    where w.profile_id = r.id
  ),
  audited as (
    insert into public.audit_log (actor_id, event, target_id, reason)
    select (select auth.uid()), 'access_granted', r.id, 'import' from released as r
  )
  select count(*)::integer into promoted from released;

  return jsonb_build_object('received', received, 'promoted', promoted, 'added', added);
end;
$$;

-- Como em 20261216100000_recorte_por_coordenacao.sql, sem quem só espera o cadastro abrir.
create or replace function public.list_waitlist(
  p_limit integer default 50,
  p_after_created_at timestamptz default null,
  p_after_id uuid default null,
  p_unit uuid default null
)
returns table (profile_id uuid, display_name_enc text, municipality_code integer, state_code character, created_at timestamptz)
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  caller uuid := (select auth.uid());
  manager_paths extensions.ltree[];
  is_root boolean;
  target extensions.ltree;
begin
  if p_limit is null or p_limit < 1 or p_limit > 200 then
    raise exception 'limite precisa ser de 1 a 200' using errcode = 'invalid_parameter_value';
  end if;
  if (p_after_created_at is null) <> (p_after_id is null) then
    raise exception 'cursor incompleto' using errcode = 'invalid_parameter_value';
  end if;

  -- O que só depende de quem chama, uma vez. `my_scopes` já exige membro ativo.
  if caller is null or not app.is_active_member() then
    return;
  end if;
  select coalesce(array_agg(s.unit_path), '{}') into manager_paths from app.my_scopes() as s where s.role = 'manager';
  if cardinality(manager_paths) = 0 then
    return;
  end if;
  is_root := app.manages_root();
  if p_unit is not null then
    -- Só uma unidade em que quem chama é gestor (#661); quem ainda não tem unidade só aparece no recorte da raiz.
    select s.unit_path into target
    from app.my_scopes() as s join public.units as u on u.path operator(extensions.=) s.unit_path
    where s.role = 'manager' and u.id = p_unit
    limit 1;
    if target is null then
      return;
    end if;
    manager_paths := array[target];
    is_root := is_root and extensions.nlevel(target) = 1;
  end if;

  return query
  select p.id, p.display_name_enc, p.municipality_code, p.state_code, p.created_at
  from public.profiles as p
  where p.access_status = 'waitlisted'
    and p.id <> caller
    and p.id not in (select app.registration_waiters())
    and (p_after_created_at is null or (p.created_at, p.id) > (p_after_created_at, p_after_id))
    and (
      exists (
        select 1
        from public.unit_members as m
        join public.units as u on u.id = m.unit_id
        where m.profile_id = p.id
          and m.left_at is null
          and u.path operator(extensions.<@) any (manager_paths)
      )
      or (
        is_root
        and not exists (select 1 from public.unit_members as m where m.profile_id = p.id and m.left_at is null)
      )
    )
  order by p.created_at, p.id
  limit p_limit;
end;
$$;

-- Como em 20261223250000_pedido_de_remanejamento.sql, com o mesmo recorte da fila.
create or replace function public.coordination_pending()
returns table (queue text, total integer)
language plpgsql
stable
security definer
set search_path = ''
as $$
#variable_conflict use_column
declare
  caller uuid := (select auth.uid());
  manager_paths extensions.ltree[];
  is_root boolean;
  swap_open boolean;
  swap_opened timestamptz;
begin
  if caller is null or not app.is_active_member() then
    return;
  end if;
  select coalesce(array_agg(s.unit_path), '{}') into manager_paths from app.my_scopes() as s where s.role = 'manager';
  is_root := app.manages_root();
  -- O pedido que a fila expiraria ao abrir (janela fechada, ou feito antes da abertura atual) não conta.
  swap_open := app.swap_window_open();
  if swap_open then
    swap_opened := app.swap_window_opened_at();
  end if;

  return query
  select q.queue, q.total::integer
  from (
    select 'waitlist' as queue, count(*) as total
    from public.profiles as p
    where cardinality(manager_paths) > 0 and p.access_status = 'waitlisted' and p.id <> caller
      and p.id not in (select app.registration_waiters())
      and (
        exists (
          select 1 from public.unit_members as m join public.units as u on u.id = m.unit_id
          where m.profile_id = p.id and m.left_at is null and u.path operator(extensions.<@) any (manager_paths)
        )
        or (is_root and not exists (select 1 from public.unit_members as m where m.profile_id = p.id and m.left_at is null))
      )
    union all
    select 'reports', count(*)
    from public.message_reports as r
    where r.status = 'open' and app.can_open_message_report(r.id)
    union all
    select 'deliveries', count(*)
    from public.team_tasks as k
    join public.units as u on u.id = k.unit_id and u.status = 'active'
    where k.status = 'delivered' and k.assignee_id is distinct from caller and k.unit_id in (select app.my_run_teams())
    union all
    select 'academy', count(*)
    from public.profile_academy_years as y
    join public.profiles as p on p.id = y.profile_id
    where is_root and y.state = 'pending' and p.access_status = 'active' and p.status = 'active'
    union all
    select 'swaps', count(*)
    from public.team_swap_requests as s
    where cardinality(manager_paths) > 0 and s.status = 'pending' and s.profile_id <> caller
      and swap_open and (swap_opened is null or s.created_at >= swap_opened)
      and app.manages_team_swap(s.from_team_id)
    union all
    select 'skills', count(*)
    from public.skill_suggestions as g
    where is_root and g.status = 'open'
    union all
    select 'relocations', count(*)
    from public.relocation_requests as r
    where cardinality(manager_paths) > 0 and r.status = 'pending' and r.profile_id <> caller
      and app.can_decide_relocation(r.from_unit_id, r.to_unit_id) and app.relocation_request_is_live(r)
  ) as q
  where q.total > 0;
end;
$$;

-- Mais uma coluna: quantas pessoas esperam o cadastro abrir. O tipo do retorno muda, daí o drop.
drop function public.cycle_admin_state();
create function public.cycle_admin_state()
returns table (registration_mode text, swap_mode text, registration_open boolean, swap_open boolean, registration_waiting integer)
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
  if (select auth.uid()) is null or not app.manages_root() then
    raise exception 'só a coordenação nacional' using errcode = 'insufficient_privilege';
  end if;
  return query
    select w.registration_mode, w.swap_mode, app.registration_open(), app.swap_window_open(),
           (select count(*)::integer from app.registration_waiters())
    from public.cycle_windows as w where w.singleton;
end;
$$;

comment on function public.cycle_admin_state() is
  'Modos e estado das janelas de cadastro e de troca, e quantas pessoas esperam o cadastro abrir, para a coordenação nacional (#607, #701).';

revoke execute on function
  app.first_access_open(), app.registration_waiters(), app.release_registration_waiters(uuid), app.tg_registration_opened()
from public, anon, authenticated;
revoke execute on function public.waiting_for_registration(), public.cycle_admin_state() from public, anon;
grant execute on function public.waiting_for_registration(), public.cycle_admin_state() to authenticated;

notify pgrst, 'reload schema';
