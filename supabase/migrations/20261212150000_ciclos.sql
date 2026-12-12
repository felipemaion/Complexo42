-- Ciclos da incubadora (#607; ADR 0016 e ADR 0007 atualizados). Decisões do Felipe de 12/12/2026.
--
-- 1. `cycles`: a coordenação nacional cria o próximo ciclo (planejado), o inicia (em andamento), o fecha e, para corrigir
--    um erro, reabre o último fechado. Um planejado e um em andamento por vez. Datas previstas de início e fim opcionais e
--    alteráveis. Fechar um ciclo não encerra equipe: as equipes continuam sem duração própria.
-- 2. `cycle_windows` substitui `house_transfer_window` (ADR 0016): duas janelas, a de cadastro e a de troca (de casa e de
--    equipe), cada uma em modo automático, aberta ou fechada. No automático, seguem o início previsto de um ciclo ainda
--    não fechado: cadastro de 1 mês antes até o início; troca de 1 semana antes a 1 semana depois. Sem data, ficam
--    fechadas (a nacional abre à mão). A janela que estava aberta vira "aberta"; a fechada vira automático, que sem ciclo
--    com data continua fechada. O cadastro, por ora, só informa (#612 decide se bloqueia o primeiro acesso).
-- 3. `accept_house` passa a seguir a janela de troca (C7605 fora dela). O pedido de troca de equipe vem no PR 3.
-- 4. Criar, iniciar, fechar, reabrir, mudar data e mudar janela vão para o audit_log; só a nacional lê.
--
-- Erros: C7801 já há um ciclo planejado; C7802 já há um em andamento; C7803 a mudança não cabe no estado do ciclo.

-- ---------------------------------------------------------------------------------------
-- 1. Os ciclos
-- ---------------------------------------------------------------------------------------
create table public.cycles (
  id uuid primary key default gen_random_uuid(),
  number integer not null unique check (number > 0),
  status text not null default 'planned' check (status in ('planned', 'running', 'closed')),
  planned_start date,
  planned_end date,
  started_at timestamptz,
  closed_at timestamptz,
  created_at timestamptz not null default now(),
  created_by uuid references public.profiles (id) on delete set null,
  constraint cycles_planned_end_after_start check (planned_start is null or planned_end is null or planned_end > planned_start),
  constraint cycles_times_by_status check (
    (status = 'planned' and started_at is null and closed_at is null)
    or (status = 'running' and started_at is not null and closed_at is null)
    or (status = 'closed' and started_at is not null and closed_at is not null)
  )
);

comment on table public.cycles is
  'Ciclos da incubadora (#607): planejado, em andamento ou fechado; datas previstas opcionais. Só as funções da nacional escrevem.';

create unique index cycles_one_planned on public.cycles ((true)) where status = 'planned';
create unique index cycles_one_running on public.cycles ((true)) where status = 'running';
create index cycles_created_by_idx on public.cycles (created_by);

alter table public.cycles enable row level security;

-- Quem é membro de verdade vê os ciclos (número, estado e datas: nada pessoal); ninguém escreve direto.
create policy cycles_select on public.cycles
  for select to authenticated
  using ((select app.is_onboarding_member()));

revoke all on public.cycles from public, anon, authenticated;
grant select (id, number, status, planned_start, planned_end, started_at, closed_at) on public.cycles to authenticated;

-- ---------------------------------------------------------------------------------------
-- 2. As janelas: substituem a janela de transferência só de casa
-- ---------------------------------------------------------------------------------------
create table public.cycle_windows (
  singleton boolean primary key default true check (singleton),
  registration_mode text not null default 'auto' check (registration_mode in ('auto', 'open', 'closed')),
  swap_mode text not null default 'auto' check (swap_mode in ('auto', 'open', 'closed')),
  changed_at timestamptz,
  changed_by uuid references public.profiles (id) on delete set null
);

comment on table public.cycle_windows is
  'Janelas de cadastro e de troca (#607, ADR 0016): uma linha; automático (segue o ciclo), aberta ou fechada. Só `set_cycle_window` muda.';

insert into public.cycle_windows (singleton, swap_mode, changed_at, changed_by)
select true, case when w.is_open then 'open' else 'auto' end, w.changed_at, w.changed_by
from public.house_transfer_window as w;
insert into public.cycle_windows (singleton) values (true) on conflict (singleton) do nothing;

create index cycle_windows_changed_by_idx on public.cycle_windows (changed_by);

-- Sem política: ninguém lê nem escreve direto. O estado sai por `cycle_windows_state` e `cycle_admin_state`.
alter table public.cycle_windows enable row level security;
revoke all on public.cycle_windows from public, anon, authenticated;

drop function public.set_house_transfer_window(boolean);
drop table public.house_transfer_window;

-- O dia de hoje no fuso da instância (as datas previstas são dias, não instantes).
create or replace function app.local_today()
returns date
language sql
stable
set search_path = ''
as $$
  select (now() at time zone 'America/Sao_Paulo')::date;
$$;

-- Cadastro aberto? Forçado pela nacional, ou, no automático, de 1 mês antes do início previsto de um ciclo ainda não
-- fechado até o início (inclusive).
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
        where c.status in ('planned', 'running') and c.planned_start is not null
          and app.local_today() between (c.planned_start - interval '1 month')::date and c.planned_start
      )
    end
    from public.cycle_windows as w where w.singleton
  ), false);
$$;

-- Janela de troca (de casa e de equipe) aberta? Forçada pela nacional, ou, no automático, de 7 dias antes a 7 dias
-- depois do início previsto de um ciclo ainda não fechado.
create or replace function app.swap_window_open()
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select coalesce((
    select case w.swap_mode
      when 'open' then true
      when 'closed' then false
      else exists (
        select 1 from public.cycles as c
        where c.status in ('planned', 'running') and c.planned_start is not null
          and app.local_today() between c.planned_start - 7 and c.planned_start + 7
      )
    end
    from public.cycle_windows as w where w.singleton
  ), false);
$$;

revoke execute on function app.local_today() from public, anon;
revoke execute on function app.registration_open() from public, anon;
revoke execute on function app.swap_window_open() from public, anon;
grant execute on function app.local_today() to authenticated;
grant execute on function app.registration_open() to authenticated;
grant execute on function app.swap_window_open() to authenticated;

-- O membro (de verdade) lê se as janelas estão abertas: a tela mostra "Trocar de casa" e o pedido de troca de equipe.
create or replace function public.cycle_windows_state()
returns table (registration_open boolean, swap_open boolean)
language sql
stable
security definer
set search_path = ''
as $$
  select app.registration_open(), app.swap_window_open() where app.is_onboarding_member();
$$;

comment on function public.cycle_windows_state() is
  'Se o cadastro e a janela de troca estão abertos agora (#607). Só para membro; sem linha para os outros.';

-- A nacional lê os modos e o estado calculado.
create or replace function public.cycle_admin_state()
returns table (registration_mode text, swap_mode text, registration_open boolean, swap_open boolean)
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
    select w.registration_mode, w.swap_mode, app.registration_open(), app.swap_window_open()
    from public.cycle_windows as w where w.singleton;
end;
$$;

comment on function public.cycle_admin_state() is 'Modos e estado das janelas de cadastro e de troca, para a coordenação nacional (#607).';

-- ---------------------------------------------------------------------------------------
-- 3. Auditoria: os eventos de ciclo e de janela
-- ---------------------------------------------------------------------------------------
-- Qual ciclo (sem FK, como `actor_id`: o registro sobrevive). Só nos eventos de ciclo.
alter table public.audit_log add column cycle_id uuid;
alter table public.audit_log add constraint audit_log_cycle_only_for_cycles check (
  (event in ('cycle_created', 'cycle_started', 'cycle_closed', 'cycle_reopened', 'cycle_dates_changed')) = (cycle_id is not null)
);
create index audit_log_cycle_id_idx on public.audit_log (cycle_id) where cycle_id is not null;

-- A lista inteira, a vigente (20261212085000_pedido_de_contato.sql) mais os eventos de ciclo.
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
  'cycle_created', 'cycle_started', 'cycle_closed', 'cycle_reopened', 'cycle_dates_changed', 'cycle_window_set'
));

-- A vigente (20261212085000_pedido_de_contato.sql) mais a janela e o modo em `cycle_window_set`.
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
    else reason is null
  end
);

-- Quem lê a auditoria: a vigente (20261212085000_pedido_de_contato.sql) mais os eventos de ciclo, só para a nacional.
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
        or (event = 'house_changed' and target = (select auth.uid()))
      )
    )
    or (
      app.is_active_member()
      and (
        (event = 'allowlist_imported' and app.manages_root())
        or (event in ('house_window_opened', 'house_window_closed') and app.manages_root())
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
                            'contact_requested', 'contact_granted', 'contact_refused', 'contact_revoked')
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
-- 4. As funções da nacional
-- ---------------------------------------------------------------------------------------
-- Todas travam a linha das janelas (FOR UPDATE) como mutex: duas chamadas seguidas da nacional não se cruzam.
create or replace function app.require_national()
returns uuid
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  caller uuid := (select auth.uid());
begin
  if caller is null or not app.manages_root() then
    raise exception 'só a coordenação nacional mexe nos ciclos' using errcode = 'insufficient_privilege';
  end if;
  return caller;
end;
$$;

revoke execute on function app.require_national() from public, anon, authenticated;

-- Cria o próximo ciclo, planejado, com as datas previstas (opcionais). Um planejado por vez (C7801).
create or replace function public.create_cycle(p_planned_start date, p_planned_end date)
returns uuid
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  caller uuid := app.require_national();
  new_id uuid;
begin
  perform 1 from public.cycle_windows where singleton for update;
  if p_planned_start is not null and p_planned_end is not null and p_planned_end <= p_planned_start then
    raise exception 'o fim previsto vem depois do início' using errcode = 'invalid_parameter_value';
  end if;
  if exists (select 1 from public.cycles as c where c.status = 'planned') then
    raise exception 'já há um ciclo planejado' using errcode = 'C7801';
  end if;
  insert into public.cycles (number, planned_start, planned_end, created_by)
  values ((select coalesce(max(c.number), 0) + 1 from public.cycles as c), p_planned_start, p_planned_end, caller)
  returning id into new_id;
  insert into public.audit_log (actor_id, event, cycle_id) values (caller, 'cycle_created', new_id);
  return new_id;
end;
$$;

-- Inicia o ciclo planejado. Só um em andamento (C7802).
create or replace function public.start_cycle(p_cycle uuid)
returns void
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  caller uuid := app.require_national();
  current_status text;
begin
  perform 1 from public.cycle_windows where singleton for update;
  select c.status into current_status from public.cycles as c where c.id = p_cycle;
  if current_status is distinct from 'planned' then
    raise exception 'só se inicia um ciclo planejado' using errcode = 'C7803';
  end if;
  if exists (select 1 from public.cycles as c where c.status = 'running') then
    raise exception 'já há um ciclo em andamento' using errcode = 'C7802';
  end if;
  update public.cycles set status = 'running', started_at = now() where id = p_cycle;
  insert into public.audit_log (actor_id, event, cycle_id) values (caller, 'cycle_started', p_cycle);
end;
$$;

-- Fecha o ciclo em andamento. Não mexe em equipe nenhuma.
create or replace function public.close_cycle(p_cycle uuid)
returns void
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  caller uuid := app.require_national();
  current_status text;
begin
  perform 1 from public.cycle_windows where singleton for update;
  select c.status into current_status from public.cycles as c where c.id = p_cycle;
  if current_status is distinct from 'running' then
    raise exception 'só se fecha o ciclo em andamento' using errcode = 'C7803';
  end if;
  update public.cycles set status = 'closed', closed_at = now() where id = p_cycle;
  insert into public.audit_log (actor_id, event, cycle_id) values (caller, 'cycle_closed', p_cycle);
end;
$$;

-- Reabre, para corrigir um erro, o último ciclo fechado (o de maior número entre os fechados), se nenhum outro está em
-- andamento (C7802).
create or replace function public.reopen_cycle(p_cycle uuid)
returns void
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  caller uuid := app.require_national();
begin
  perform 1 from public.cycle_windows where singleton for update;
  if p_cycle is null or p_cycle is distinct from (
    select c.id from public.cycles as c where c.status = 'closed' order by c.number desc limit 1
  ) then
    raise exception 'só se reabre o último ciclo fechado' using errcode = 'C7803';
  end if;
  if exists (select 1 from public.cycles as c where c.status = 'running') then
    raise exception 'já há um ciclo em andamento' using errcode = 'C7802';
  end if;
  update public.cycles set status = 'running', closed_at = null where id = p_cycle;
  insert into public.audit_log (actor_id, event, cycle_id) values (caller, 'cycle_reopened', p_cycle);
end;
$$;

-- Muda as datas previstas (nulo apaga) de um ciclo planejado ou em andamento. Repetir as mesmas não grava de novo.
create or replace function public.set_cycle_dates(p_cycle uuid, p_planned_start date, p_planned_end date)
returns void
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  caller uuid := app.require_national();
  current_status text;
  old_start date;
  old_end date;
begin
  perform 1 from public.cycle_windows where singleton for update;
  select c.status, c.planned_start, c.planned_end into current_status, old_start, old_end
  from public.cycles as c where c.id = p_cycle;
  if current_status is null or current_status = 'closed' then
    raise exception 'só se muda a data de um ciclo planejado ou em andamento' using errcode = 'C7803';
  end if;
  if p_planned_start is not null and p_planned_end is not null and p_planned_end <= p_planned_start then
    raise exception 'o fim previsto vem depois do início' using errcode = 'invalid_parameter_value';
  end if;
  if old_start is not distinct from p_planned_start and old_end is not distinct from p_planned_end then
    return;
  end if;
  update public.cycles set planned_start = p_planned_start, planned_end = p_planned_end where id = p_cycle;
  insert into public.audit_log (actor_id, event, cycle_id) values (caller, 'cycle_dates_changed', p_cycle);
end;
$$;

-- Põe a janela de cadastro (`registration`) ou de troca (`swap`) no automático, aberta ou fechada. Repetir não grava.
create or replace function public.set_cycle_window(p_kind text, p_mode text)
returns void
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  caller uuid := app.require_national();
  w public.cycle_windows;
begin
  if p_kind is null or p_kind not in ('registration', 'swap') or p_mode is null or p_mode not in ('auto', 'open', 'closed') then
    raise exception 'janela ou modo inválido' using errcode = 'invalid_parameter_value';
  end if;
  select * into w from public.cycle_windows where singleton for update;
  if (p_kind = 'registration' and w.registration_mode = p_mode) or (p_kind = 'swap' and w.swap_mode = p_mode) then
    return;
  end if;
  -- `where singleton`: o PostgREST roda com pg-safeupdate, que recusa UPDATE sem WHERE.
  update public.cycle_windows
  set registration_mode = case when p_kind = 'registration' then p_mode else registration_mode end,
      swap_mode = case when p_kind = 'swap' then p_mode else swap_mode end,
      changed_at = now(), changed_by = caller
  where singleton;
  insert into public.audit_log (actor_id, event, reason) values (caller, 'cycle_window_set', p_kind || ':' || p_mode);
end;
$$;

comment on function public.create_cycle(date, date) is 'A nacional cria o próximo ciclo, planejado, com datas previstas opcionais (#607).';
comment on function public.start_cycle(uuid) is 'A nacional inicia o ciclo planejado; só um em andamento (#607).';
comment on function public.close_cycle(uuid) is 'A nacional fecha o ciclo em andamento; equipes não são encerradas (#607).';
comment on function public.reopen_cycle(uuid) is 'A nacional reabre o último ciclo fechado, para corrigir erro, se nenhum está em andamento (#607).';
comment on function public.set_cycle_dates(uuid, date, date) is 'A nacional muda as datas previstas de um ciclo planejado ou em andamento (#607).';
comment on function public.set_cycle_window(text, text) is 'A nacional põe a janela de cadastro ou de troca no automático, aberta ou fechada (#607).';

revoke execute on function public.cycle_windows_state() from public, anon;
revoke execute on function public.cycle_admin_state() from public, anon;
revoke execute on function public.create_cycle(date, date) from public, anon;
revoke execute on function public.start_cycle(uuid) from public, anon;
revoke execute on function public.close_cycle(uuid) from public, anon;
revoke execute on function public.reopen_cycle(uuid) from public, anon;
revoke execute on function public.set_cycle_dates(uuid, date, date) from public, anon;
revoke execute on function public.set_cycle_window(text, text) from public, anon;
grant execute on function public.cycle_windows_state() to authenticated;
grant execute on function public.cycle_admin_state() to authenticated;
grant execute on function public.create_cycle(date, date) to authenticated;
grant execute on function public.start_cycle(uuid) to authenticated;
grant execute on function public.close_cycle(uuid) to authenticated;
grant execute on function public.reopen_cycle(uuid) to authenticated;
grant execute on function public.set_cycle_dates(uuid, date, date) to authenticated;
grant execute on function public.set_cycle_window(text, text) to authenticated;

-- ---------------------------------------------------------------------------------------
-- 5. accept_house: trocar de casa só com a janela de troca aberta
-- ---------------------------------------------------------------------------------------
-- Como em 20261128080000_house_transfer_window.sql, lendo a janela de troca do ciclo.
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
      and h.left_at is not null
      and not h.moved
      and h.ended_by is distinct from caller
  ) then
    raise exception 'a coordenação encerrou a sua casa; a volta é com ela' using errcode = 'C7602';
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
  'Quem chama define a casa nacional `house_key`; trocar de casa só com a janela de troca do ciclo aberta (C7605, #607). Guarda a forma e a versão do termo (ADR 0011, ADR 0016).';
