-- Ciclos (#607, ADR 0016), depois da revisão de 20261212150000_ciclos.sql:
-- 1. `cycle_dates_changed` guarda, no motivo, as datas previstas de antes e as de depois
--    (`start:<antes>><depois>;end:<antes>><depois>`, dia AAAA-MM-DD ou `-` sem data). Só datas do calendário do
--    programa, nenhum dado de pessoa. Linhas antigas, sem motivo, continuam válidas.
-- 2. A descrição de `app.local_today`: o fuso é fixo (America/Sao_Paulo), não um fuso configurável da instância.

comment on function app.local_today() is
  'O dia de hoje em America/Sao_Paulo (fuso fixo no código, não configurável): as datas previstas dos ciclos são dias, não instantes.';

-- A vigente (20261212150000_ciclos.sql) mais o formato das datas em `cycle_dates_changed`.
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
    else reason is null
  end
);

-- O dia no formato do motivo: AAAA-MM-DD, ou `-` sem data.
create or replace function app.cycle_day_text(d date)
returns text
language sql
immutable
set search_path = ''
as $$
  select coalesce(to_char(d, 'YYYY-MM-DD'), '-');
$$;

revoke execute on function app.cycle_day_text(date) from public, anon, authenticated;

-- Como em 20261212150000_ciclos.sql, gravando as datas de antes e as de depois no motivo.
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
  insert into public.audit_log (actor_id, event, cycle_id, reason)
  values (
    caller, 'cycle_dates_changed', p_cycle,
    'start:' || app.cycle_day_text(old_start) || '>' || app.cycle_day_text(p_planned_start)
      || ';end:' || app.cycle_day_text(old_end) || '>' || app.cycle_day_text(p_planned_end)
  );
end;
$$;
