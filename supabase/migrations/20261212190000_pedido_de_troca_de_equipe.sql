-- Pedido de troca de equipe (#607, PR 3; ADR 0016 item 9).
--
-- Na janela de troca (`app.swap_window_open`), o membro que está numa equipe pede outra equipe ativa da mesma região
-- (mesmo pai da equipe atual, que o aceite: `app.team_accepts`) ou "qualquer outra" (`to_team_id` nulo). Sem texto
-- livre, um pedido aberto por pessoa. Decide a gestão (papel manager, não monitor: desde a #583 o monitor inclui o líder
-- de casa da região) com alcance sobre a equipe atual (`app.manages_team_swap`):
--   - aprova: a pessoa vai para a equipe pedida;
--   - move: a pessoa vai para outra equipe, que também tem de estar no alcance de quem decide (como gestão);
--   - recusa.
-- Aprovar e mover passam por `add_team_members`, o mesmo caminho da tela de equipes (teto, região, `member_moved`).
-- O membro pode desistir. O pedido aberto:
--   - expira quando a janela fecha, e também o de uma abertura anterior (fechar e reabrir sem ninguém chamar no meio):
--     vale o pedido feito depois da abertura atual (`app.swap_window_opened_at`). Sem tarefa agendada: toda função do
--     pedido expira os pendentes antes de agir, e com a janela fechada ninguém pede nem decide;
--   - fecha sozinho se a pessoa sair da equipe por outro caminho (a coordenação a moveu pela tela de equipes).
-- Tudo no `audit_log`, com a pessoa como alvo: a coordenação que a acompanha lê (`app.follows_member`).
-- `cycle_windows` ganha `swap_opened_at` e `swap_event_at`: quando a janela vigente abriu e o último evento (modo ou
-- datas) que a deixou aberta; gatilhos em `cycle_windows` e `cycles` os mantêm. Enquanto a janela não fecha, a abertura
-- não muda (trocar o modo ou adiar as datas não expira pedido).
-- Respostas neutras: PT422 `team_swap_unavailable` para tudo o que não pode, sem dizer por quê; PT409 só depois de saber
-- que quem chama pode ver o pedido; C7605 com a janela fechada, como na troca de casa.

-- ---------------------------------------------------------------------------------------
-- 1. A tabela
-- ---------------------------------------------------------------------------------------
create table public.team_swap_requests (
  id uuid primary key default gen_random_uuid(),
  profile_id uuid not null references public.profiles (id) on delete cascade,
  from_team_id uuid not null references public.units (id) on delete cascade,
  -- Nulo: "qualquer outra" (a coordenação escolhe onde).
  to_team_id uuid references public.units (id) on delete cascade,
  -- pending; approved (foi para a pedida); moved (a coordenação escolheu outra); refused; cancelled (a pessoa
  -- desistiu); expired (a janela fechou); closed (a pessoa saiu da equipe por outro caminho).
  status text not null default 'pending'
    check (status in ('pending', 'approved', 'moved', 'refused', 'cancelled', 'expired', 'closed')),
  -- `clock_timestamp`, não `now`: "o último pedido" segue a ordem mesmo dentro de uma transação (os testes).
  created_at timestamptz not null default clock_timestamp(),
  closed_at timestamptz,
  constraint team_swap_requests_closed_when_decided check ((status = 'pending') = (closed_at is null)),
  constraint team_swap_requests_other_team check (to_team_id is distinct from from_team_id)
);

comment on table public.team_swap_requests is
  'Pedido de troca de equipe na janela de troca (#607). Só por funções; a pessoa e a coordenação da equipe atual leem.';

create unique index team_swap_requests_one_pending on public.team_swap_requests (profile_id) where status = 'pending';
create index team_swap_requests_profile_idx on public.team_swap_requests (profile_id, created_at desc);
create index team_swap_requests_from_team_idx on public.team_swap_requests (from_team_id);
create index team_swap_requests_to_team_idx on public.team_swap_requests (to_team_id) where to_team_id is not null;

alter table public.team_swap_requests enable row level security;
revoke all on public.team_swap_requests from public, anon, authenticated;
grant select on public.team_swap_requests to authenticated;

-- A política vem depois de `app.manages_team_swap` (seção 3).

-- ---------------------------------------------------------------------------------------
-- 2. Auditoria: a lista vigente (20261212150000_ciclos.sql) mais os eventos do pedido. Sem motivo (`reason` nulo).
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
  'team_swap_expired', 'team_swap_closed'
));

-- ---------------------------------------------------------------------------------------
-- 3. Apoio (internas)
-- ---------------------------------------------------------------------------------------
-- Quem decide: a gestão (manager) com alcance sobre a equipe. Não o monitor (#583: inclui o líder de casa da região).
create function app.manages_team_swap(p_team uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (
    select 1 from public.units as u where u.id = p_team and app.has_scope_over(u.path, array['manager'])
  );
$$;

-- Quando a janela de troca vigente abriu (os pedidos de antes expiram):
--   - à mão: `swap_opened_at`, que os gatilhos gravam;
--   - no automático: o primeiro dia pelas datas (início previsto - 7, meia-noite de Brasília). Se o último evento que
--     deixou a janela aberta (`swap_event_at`: mudança de modo ou de datas) veio depois desse dia, ela está aberta sem
--     interrupção desde `swap_opened_at`, e vale o menor dos dois: voltar ao automático ou adiar as datas não expira;
--   - fechada: nulo.
alter table public.cycle_windows add column swap_opened_at timestamptz, add column swap_event_at timestamptz;
update public.cycle_windows set swap_opened_at = coalesce(changed_at, now()), swap_event_at = now()
where singleton and swap_mode = 'open';

-- O primeiro dia da janela pelas datas, ou nulo se as datas não a abrem hoje. Com `p_cycle`, esse ciclo conta com
-- (`p_start`, `p_status`): o gatilho de `cycles` vê o depois antes de gravar.
create function app.swap_auto_start(p_cycle uuid default null, p_start date default null, p_status text default null)
returns timestamptz
language sql
stable
security definer
set search_path = ''
as $$
  select min(((x.planned_start - 7)::timestamp) at time zone 'America/Sao_Paulo')
  from (
    select c.planned_start, c.status from public.cycles as c where p_cycle is null or c.id <> p_cycle
    union all
    select p_start, p_status where p_cycle is not null
  ) as x
  where x.status in ('planned', 'running') and x.planned_start is not null
    and app.local_today() between x.planned_start - 7 and x.planned_start + 7;
$$;

create function app.swap_window_opened_at()
returns timestamptz
language sql
stable
security definer
set search_path = ''
as $$
  select case w.swap_mode
    when 'open' then w.swap_opened_at
    when 'auto' then (
      select case
               when s.start is null then null
               when w.swap_opened_at is not null and w.swap_event_at >= s.start then least(w.swap_opened_at, s.start)
               else s.start
             end
      from (select app.swap_auto_start() as start) as s
    )
  end
  from public.cycle_windows as w where w.singleton;
$$;

-- A abertura depois de um evento (mudança de modo ou de datas), vista ANTES de gravar: fechada depois, nula; aberta
-- antes e depois, a de antes (sem interrupção); fechada antes, agora. `clock_timestamp`, como em `created_at`.
create function app.swap_opening_after(p_open_after boolean, out opened timestamptz, out event_at timestamptz)
language plpgsql
security definer
set search_path = ''
as $$
begin
  if not p_open_after then
    return;
  end if;
  event_at := clock_timestamp();
  opened := case when app.swap_window_open() then coalesce(app.swap_window_opened_at(), event_at) else event_at end;
end;
$$;

-- Mudou o modo da troca: recalcula a abertura.
create function app.tg_cycle_windows_swap_opened()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  after_open boolean := case new.swap_mode when 'open' then true when 'closed' then false
                                           else app.swap_auto_start() is not null end;
  opening record;
begin
  select * into opening from app.swap_opening_after(after_open);
  new.swap_opened_at := opening.opened;
  new.swap_event_at := opening.event_at;
  return new;
end;
$$;

create trigger cycle_windows_swap_opened
  before update of swap_mode on public.cycle_windows
  for each row
  when (old.swap_mode is distinct from new.swap_mode)
  execute function app.tg_cycle_windows_swap_opened();

-- No automático, mudar as datas ou a situação de um ciclo pode abrir, fechar ou manter a janela: recalcula também.
-- As funções da nacional já travam a linha das janelas antes de mexer nos ciclos.
create function app.tg_cycles_swap_opened()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  after_open boolean;
  opening record;
begin
  if not exists (select 1 from public.cycle_windows as w where w.singleton and w.swap_mode = 'auto') then
    return new;
  end if;
  after_open := app.swap_auto_start(new.id, new.planned_start, new.status) is not null;
  if not after_open and not app.swap_window_open() then
    return new;
  end if;
  select * into opening from app.swap_opening_after(after_open);
  update public.cycle_windows as w set swap_opened_at = opening.opened, swap_event_at = opening.event_at where w.singleton;
  return new;
end;
$$;

create trigger cycles_swap_opened
  before insert or update of planned_start, status on public.cycles
  for each row
  execute function app.tg_cycles_swap_opened();

-- A equipe ativa em que a pessoa está, ou nulo (fora de equipe: na unidade do estado ou da região).
create function app.open_team_of(p_profile uuid)
returns uuid
language sql
stable
security definer
set search_path = ''
as $$
  select m.unit_id
  from public.unit_members as m
  join public.units as u on u.id = m.unit_id
  join public.unit_types as t on t.id = u.type_id
  where m.profile_id = p_profile and m.left_at is null and t.is_team and u.status = 'active';
$$;

-- As equipes que a pessoa pode pedir: ativas, com o mesmo pai da atual, que a aceitam. Por nome.
create function app.team_swap_options(p_profile uuid)
returns table (id uuid, name text)
language sql
stable
security definer
set search_path = ''
as $$
  select o.id, o.name
  from public.units as cur
  join public.units as o on o.parent_id = cur.parent_id and o.id <> cur.id
  join public.unit_types as t on t.id = o.type_id
  where cur.id = app.open_team_of(p_profile) and t.is_team and o.status = 'active' and app.team_accepts(o.id, p_profile)
  order by o.name, o.id;
$$;

-- Até quando a janela de troca fica aberta: no automático, o último dia (início previsto + 7); aberta à mão, nulo.
create function app.swap_window_until()
returns date
language sql
stable
security definer
set search_path = ''
as $$
  select case when w.swap_mode = 'auto' then (
    select max(c.planned_start + 7)
    from public.cycles as c
    where c.status in ('planned', 'running') and c.planned_start is not null
      and app.local_today() between c.planned_start - 7 and c.planned_start + 7
  ) end
  from public.cycle_windows as w where w.singleton;
$$;

-- Com a janela fechada, os pedidos abertos expiram; com ela aberta, os feitos antes da abertura atual (de uma abertura
-- anterior). Sem autor: foi o calendário ou a nacional, não quem chamou.
create function app.expire_team_swaps()
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  opened timestamptz;
begin
  if app.swap_window_open() then
    opened := app.swap_window_opened_at();
    if opened is null then
      return;
    end if;
  end if;
  with gone as (
    update public.team_swap_requests as r set status = 'expired', closed_at = now()
    where r.status = 'pending' and (opened is null or r.created_at < opened)
    returning r.profile_id
  )
  insert into public.audit_log (actor_id, event, target_id)
  select null, 'team_swap_expired', g.profile_id from gone as g;
end;
$$;

-- A pessoa saiu da equipe (movida pela tela de equipes, retirada, conta excluída): o pedido aberto fecha.
-- Aprovar e mover marcam o pedido antes de mover a pessoa, então não passam por aqui.
create function app.tg_team_swaps_on_leave()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  with gone as (
    update public.team_swap_requests as r set status = 'closed', closed_at = now()
    where r.profile_id = new.profile_id and r.from_team_id = new.unit_id and r.status = 'pending'
    returning r.profile_id
  )
  insert into public.audit_log (actor_id, event, target_id)
  select (select auth.uid()), 'team_swap_closed', g.profile_id from gone as g;
  return null;
end;
$$;

create trigger unit_members_close_team_swaps
  after update of left_at on public.unit_members
  for each row
  when (old.left_at is null and new.left_at is not null)
  execute function app.tg_team_swaps_on_leave();

-- A política da tabela a chama como `authenticated`; só diz algo sobre quem chama.
revoke execute on function app.manages_team_swap(uuid) from public, anon;
grant execute on function app.manages_team_swap(uuid) to authenticated;
revoke execute on function app.swap_window_opened_at() from public, anon, authenticated;
revoke execute on function app.tg_cycle_windows_swap_opened() from public, anon, authenticated;
revoke execute on function app.swap_auto_start(uuid, date, text) from public, anon, authenticated;
revoke execute on function app.swap_opening_after(boolean) from public, anon, authenticated;
revoke execute on function app.tg_cycles_swap_opened() from public, anon, authenticated;
revoke execute on function app.open_team_of(uuid) from public, anon, authenticated;
revoke execute on function app.team_swap_options(uuid) from public, anon, authenticated;
revoke execute on function app.swap_window_until() from public, anon, authenticated;
revoke execute on function app.expire_team_swaps() from public, anon, authenticated;
revoke execute on function app.tg_team_swaps_on_leave() from public, anon, authenticated;

-- Leem a tabela a própria pessoa e a gestão com alcance sobre a equipe atual (quem decide).
create policy team_swap_requests_select on public.team_swap_requests
  for select to authenticated
  using (profile_id = (select auth.uid()) or app.manages_team_swap(from_team_id));

-- ---------------------------------------------------------------------------------------
-- 4. O membro
-- ---------------------------------------------------------------------------------------
-- O que a tela do membro mostra: a janela (aberta? até quando?), a equipe atual, as opções e o último pedido.
-- Nulo para quem não é membro ativo.
create function public.my_team_swap()
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  me uuid := (select auth.uid());
  team uuid;
begin
  if me is null or not app.is_active_member() then
    return null;
  end if;
  perform app.expire_team_swaps();
  team := app.open_team_of(me);
  return jsonb_build_object(
    'window_open', app.swap_window_open(),
    'window_until', app.swap_window_until(),
    'team', (select jsonb_build_object('id', u.id, 'name', u.name) from public.units as u where u.id = team),
    'options', coalesce((
      select jsonb_agg(jsonb_build_object('id', o.id, 'name', o.name) order by o.name, o.id)
      from app.team_swap_options(me) as o
    ), '[]'::jsonb),
    'request', (
      select jsonb_build_object(
        'id', r.id, 'status', r.status, 'from_team_name', f.name, 'to_team_id', r.to_team_id, 'to_team_name', d.name,
        'created_at', r.created_at, 'closed_at', r.closed_at)
      from public.team_swap_requests as r
      join public.units as f on f.id = r.from_team_id
      left join public.units as d on d.id = r.to_team_id
      where r.profile_id = me
      order by r.created_at desc, r.id desc
      limit 1
    )
  );
end;
$$;

-- Pede a troca. `p_to_team` nulo: "qualquer outra".
--   C7605: a janela está fechada;
--   PT422 team_swap_unavailable: não é membro ativo, não está em equipe, ou a equipe não é uma das opções;
--   PT409 team_swap_exists: já há um pedido aberto.
create function public.request_team_swap(p_to_team uuid)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  me uuid := (select auth.uid());
  team uuid;
  request_id uuid;
begin
  if me is null or not app.is_active_member() then
    raise exception 'team_swap_unavailable' using errcode = 'PT422';
  end if;
  -- Como `accept_house`: a trava compartilhada da linha das janelas serializa contra `set_cycle_window`.
  perform 1 from public.cycle_windows as w where w.singleton for share;
  perform app.expire_team_swaps();
  if not app.swap_window_open() then
    raise exception 'a janela de troca está fechada' using errcode = 'C7605';
  end if;
  -- Dois pedidos da mesma pessoa ao mesmo tempo: o segundo espera e cai no PT409.
  perform 1 from public.profiles as p where p.id = me for update;
  team := app.open_team_of(me);
  if team is null
     or (p_to_team is not null and not exists (select 1 from app.team_swap_options(me) as o where o.id = p_to_team)) then
    raise exception 'team_swap_unavailable' using errcode = 'PT422';
  end if;
  if exists (select 1 from public.team_swap_requests as r where r.profile_id = me and r.status = 'pending') then
    raise exception 'team_swap_exists' using errcode = 'PT409';
  end if;
  insert into public.team_swap_requests (profile_id, from_team_id, to_team_id)
  values (me, team, p_to_team)
  returning id into request_id;
  insert into public.audit_log (actor_id, event, target_id) values (me, 'team_swap_requested', me);
  return request_id;
end;
$$;

-- Desiste do pedido aberto. PT422 team_swap_unavailable: não há pedido aberto.
create function public.cancel_team_swap()
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  me uuid := (select auth.uid());
begin
  if me is null or not app.is_active_member() then
    raise exception 'team_swap_unavailable' using errcode = 'PT422';
  end if;
  perform app.expire_team_swaps();
  update public.team_swap_requests as r set status = 'cancelled', closed_at = now()
  where r.profile_id = me and r.status = 'pending';
  if not found then
    raise exception 'team_swap_unavailable' using errcode = 'PT422';
  end if;
  insert into public.audit_log (actor_id, event, target_id) values (me, 'team_swap_cancelled', me);
end;
$$;

-- ---------------------------------------------------------------------------------------
-- 5. A coordenação
-- ---------------------------------------------------------------------------------------
-- Os pedidos abertos das equipes no alcance de quem chama (como gestão), do mais antigo. O nome da pessoa o servidor busca à parte
-- (cifrado, R13).
create function public.team_swaps_to_decide()
returns table (
  id uuid, profile_id uuid, from_team_id uuid, from_team_name text, to_team_id uuid, to_team_name text,
  created_at timestamptz
)
language plpgsql
security definer
set search_path = ''
as $$
#variable_conflict use_column
begin
  if (select auth.uid()) is null or not app.is_active_member() then
    return;
  end if;
  perform app.expire_team_swaps();
  return query
    select r.id, r.profile_id, r.from_team_id, f.name, r.to_team_id, d.name, r.created_at
    from public.team_swap_requests as r
    join public.units as f on f.id = r.from_team_id
    left join public.units as d on d.id = r.to_team_id
    where r.status = 'pending' and r.profile_id <> (select auth.uid()) and app.manages_team_swap(r.from_team_id)
    order by r.created_at, r.id;
end;
$$;

-- Decide um pedido: 'approve' (vai para a pedida), 'move' (vai para `p_team`) ou 'refuse'.
--   22023: decisão inválida; aprovar "qualquer outra"; mover sem destino;
--   PT422 team_swap_unavailable: o pedido não existe, é de quem chama, ou está fora do alcance da gestão de quem chama;
--         o destino está fora desse alcance ou não aceita a pessoa (outra região, equipe cheia ou arquivada);
--   C7605: a janela está fechada;
--   PT409 team_swap_closed: já foi decidido, cancelado ou expirou.
create function public.decide_team_swap(p_request uuid, p_action text, p_team uuid default null)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  me uuid := (select auth.uid());
  req public.team_swap_requests;
  dest uuid;
  moved boolean := false;
begin
  if me is null or not app.is_active_member() then
    raise exception 'team_swap_unavailable' using errcode = 'PT422';
  end if;
  if p_action is null or p_action not in ('approve', 'move', 'refuse') then
    raise exception 'decisão inválida' using errcode = 'invalid_parameter_value';
  end if;
  perform 1 from public.cycle_windows as w where w.singleton for share;
  perform app.expire_team_swaps();
  select * into req from public.team_swap_requests as r where r.id = p_request for update;
  if not found or req.profile_id = me or not app.manages_team_swap(req.from_team_id) then
    raise exception 'team_swap_unavailable' using errcode = 'PT422';
  end if;
  if not app.swap_window_open() then
    raise exception 'a janela de troca está fechada' using errcode = 'C7605';
  end if;
  if req.status <> 'pending' then
    raise exception 'team_swap_closed' using errcode = 'PT409';
  end if;

  if p_action = 'refuse' then
    update public.team_swap_requests as r set status = 'refused', closed_at = now() where r.id = req.id;
    insert into public.audit_log (actor_id, event, target_id) values (me, 'team_swap_refused', req.profile_id);
    return;
  end if;

  dest := case p_action when 'approve' then req.to_team_id else p_team end;
  if dest is null then
    raise exception 'sem equipe de destino' using errcode = 'invalid_parameter_value';
  end if;
  if dest = req.from_team_id or not app.manages_team_swap(dest) then
    raise exception 'team_swap_unavailable' using errcode = 'PT422';
  end if;
  -- Marca antes de mover: o gatilho de saída da equipe só fecha pedido pendente.
  update public.team_swap_requests as r
  set status = case p_action when 'approve' then 'approved' else 'moved' end, closed_at = now()
  where r.id = req.id;
  begin
    select a.added into moved from public.add_team_members(dest, array[req.profile_id]) as a;
  exception when insufficient_privilege or invalid_parameter_value then
    moved := false;
  end;
  if not coalesce(moved, false) then
    raise exception 'team_swap_unavailable' using errcode = 'PT422';
  end if;
  insert into public.audit_log (actor_id, event, target_id)
  values (me, case p_action when 'approve' then 'team_swap_approved' else 'team_swap_moved' end, req.profile_id);
end;
$$;

revoke execute on function public.my_team_swap() from public, anon;
revoke execute on function public.request_team_swap(uuid) from public, anon;
revoke execute on function public.cancel_team_swap() from public, anon;
revoke execute on function public.team_swaps_to_decide() from public, anon;
revoke execute on function public.decide_team_swap(uuid, text, uuid) from public, anon;
grant execute on function public.my_team_swap() to authenticated;
grant execute on function public.request_team_swap(uuid) to authenticated;
grant execute on function public.cancel_team_swap() to authenticated;
grant execute on function public.team_swaps_to_decide() to authenticated;
grant execute on function public.decide_team_swap(uuid, text, uuid) to authenticated;

-- ---------------------------------------------------------------------------------------
-- Exportação (LGPD): `export_own_data` passa a incluir os pedidos de troca de equipe. O resto é a cópia da definição
-- da #631 (20261212180000_atividades.sql); os grants de `create or replace` continuam.
-- ---------------------------------------------------------------------------------------
create or replace function public.export_own_data()
returns jsonb
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  caller uuid := (select auth.uid());
  max_per_hour constant integer := 5;
begin
  if caller is null then
    raise exception 'sessão obrigatória' using errcode = 'insufficient_privilege';
  end if;

  perform pg_advisory_xact_lock(hashtextextended('export_own_data:' || caller::text, 0));
  if (
    select count(*) from public.audit_log as a
    where a.actor_id = caller
      and a.event = 'data_exported'
      and a.created_at > now() - interval '1 hour'
  ) >= max_per_hour then
    raise exception 'limite de exportações por hora atingido'
      using errcode = 'program_limit_exceeded';
  end if;

  insert into public.audit_log (actor_id, event, target_id)
  values (caller, 'data_exported', caller);

  return jsonb_build_object(
    'profile', (
      select jsonb_build_object(
        'display_name_enc', p.display_name_enc,
        'municipality_code', p.municipality_code,
        'municipality_name', m.name,
        'state_code', p.state_code,
        'district_code', p.district_code,
        'district_name', d.name,
        'neighborhood_enc', p.neighborhood_enc,
        'status', p.status,
        'access_status', p.access_status,
        'consent_version', p.consent_version,
        'consent_at', p.consent_at,
        'profile_completed_at', p.profile_completed_at,
        'created_at', p.created_at,
        'updated_at', p.updated_at
      )
      from public.profiles as p
      left join public.municipalities as m on m.code = p.municipality_code
      left join public.districts as d on d.code = p.district_code
      where p.id = caller
    ),
    'contact', (
      select jsonb_build_object(
        'whatsapp_enc', c.whatsapp_enc,
        'social_links_enc', c.social_links_enc,
        'updated_at', c.updated_at
      )
      from public.profile_contacts as c
      where c.profile_id = caller
    ),
    'profile_photo', (
      select jsonb_build_object('photo_enc', f.photo_enc, 'updated_at', f.updated_at)
      from public.profile_photos as f
      where f.profile_id = caller
    ),
    'background', (
      select jsonb_build_object(
        'education_level_enc', b.education_level_enc,
        'education_detail_enc', b.education_detail_enc,
        'occupation_enc', b.occupation_enc,
        'updated_at', b.updated_at
      )
      from public.profile_background as b
      where b.profile_id = caller
    ),
    'academy_years', coalesce((
      select jsonb_agg(jsonb_build_object(
        'year_enc', y.year_enc,
        'state', y.state,
        'declared_at', y.declared_at,
        'decided_at', y.decided_at
      ) order by y.declared_at, y.year_hmac)
      from public.profile_academy_years as y
      where y.profile_id = caller
    ), '[]'::jsonb),
    'memberships', coalesce((
      select jsonb_agg(jsonb_build_object(
        'unit_name', u.name,
        'unit_type', t.label,
        'member_role', um.member_role,
        'joined_at', um.joined_at,
        'left_at', um.left_at,
        'left_reason', um.left_reason
      ) order by um.joined_at, um.id)
      from public.unit_members as um
      join public.units as u on u.id = um.unit_id
      join public.unit_types as t on t.id = u.type_id
      where um.profile_id = caller
    ), '[]'::jsonb),
    'house_memberships', coalesce((
      select jsonb_agg(jsonb_build_object(
        'house_key', h.house_key,
        'join_method', h.join_method,
        'consent_version', h.consent_version,
        'joined_at', h.joined_at,
        'accepted_at', h.accepted_at,
        'left_at', h.left_at
      ) order by h.joined_at, h.id)
      from public.house_members as h
      where h.profile_id = caller
    ), '[]'::jsonb),
    'questionnaire_consents', coalesce((
      select jsonb_agg(jsonb_build_object(
        'term_version', q.term_version,
        'consented_at', q.consented_at
      ) order by q.consented_at, q.term_version)
      from public.questionnaire_consents as q
      where q.profile_id = caller
    ), '[]'::jsonb),
    'consent_acceptances', coalesce((
      select jsonb_agg(jsonb_build_object(
        'version', c.version,
        'accepted_at', c.accepted_at
      ) order by c.accepted_at, c.version)
      from public.consent_acceptances as c
      where c.user_id = caller
    ), '[]'::jsonb),
    'roles', coalesce((
      select jsonb_agg(jsonb_build_object(
        'role', r.role,
        'unit_name', u.name,
        'unit_type', t.label,
        'house_key', r.house_key,
        'granted_at', r.granted_at,
        'revoked_at', r.revoked_at
      ) order by r.granted_at, r.id)
      from public.role_assignments as r
      join public.units as u on u.id = r.unit_id
      join public.unit_types as t on t.id = u.type_id
      where r.profile_id = caller
    ), '[]'::jsonb),
    'questionnaire_result', (
      select jsonb_build_object(
        'house_key', r.house_key,
        'totem_enc', r.totem_enc,
        'totem_state', r.totem_state,
        'scores_enc', r.scores_enc,
        'answers_enc', r.answers_enc,
        'term_version', r.term_version,
        'source', r.source,
        'created_at', r.created_at
      )
      from public.questionnaire_results as r
      where r.profile_id = caller
    ),
    'house_analysis_requests', coalesce((
      select jsonb_agg(jsonb_build_object(
        'status', q.status,
        'resolution', q.resolution,
        'term_version', q.term_version,
        'kind', q.kind,
        'tied_axes', q.tied_axes,
        'answers_enc', q.answers_enc,
        'created_at', q.created_at,
        'resolved_at', q.resolved_at
      ) order by q.created_at, q.id)
      from public.house_analysis_requests as q
      where q.profile_id = caller
    ), '[]'::jsonb),
    'questionnaire_access_grants', coalesce((
      select jsonb_agg(jsonb_build_object(
        'unit_name', u.name,
        'unit_type', t.label,
        'granted_at', g.granted_at,
        'revoked_at', g.revoked_at
      ) order by g.granted_at, g.id)
      from public.questionnaire_data_grants as g
      join public.units as u on u.id = g.unit_id
      join public.unit_types as t on t.id = u.type_id
      where g.grantee_id = caller
    ), '[]'::jsonb),
    'skills', coalesce((
      select jsonb_agg(jsonb_build_object('name', s.name, 'category', s.category) order by s.name)
      from public.profile_skills as ps
      join public.skills as s on s.id = ps.skill_id
      where ps.profile_id = caller
    ), '[]'::jsonb),
    'skill_suggestions', coalesce((
      select jsonb_agg(jsonb_build_object(
        'name', q.name,
        'status', q.status,
        'created_at', q.created_at,
        'decided_at', q.decided_at
      ) order by q.created_at, q.id)
      from public.skill_suggestions as q
      where q.profile_id = caller
    ), '[]'::jsonb),
    'audit_events', coalesce((
      select jsonb_agg(jsonb_build_object(
        'event', a.event,
        'reason', a.reason,
        'term_version', a.term_version,
        'house_key', a.house_key,
        'created_at', a.created_at
      ) order by a.created_at, a.id)
      from public.audit_log as a
      where (a.target_id = caller
             or (a.actor_id = caller and a.event in ('house_accepted', 'questionnaire_consented', 'consent_accepted')))
        -- Os pedidos de contato vão em `contact_requests`, do lado de cada um: aqui a recusa e a data dela
        -- chegariam a quem pediu (#534).
        and a.event not in ('contact_requested', 'contact_granted', 'contact_refused', 'contact_revoked')
    ), '[]'::jsonb),
    'contact_views', coalesce((
      select jsonb_agg(jsonb_build_object(
        'viewer_id', a.actor_id,
        'viewer_name_enc', p.display_name_enc,
        'kind', a.reason,
        'viewed_at', a.created_at
      ) order by a.created_at, a.id)
      from public.audit_log as a
      left join public.profiles as p on p.id = a.actor_id
      where a.target_id = caller
        and a.event = 'contact_viewed'
    ), '[]'::jsonb),
    -- Pedidos de contato (#534): do lado de quem baixa. A outra ponta não vai (nem id nem nome). Quem pediu vê o
    -- mesmo da tela (recusa silenciosa): pendente (no prazo, pendente ou recusado), liberado (com os tipos) ou não
    -- liberado, e só a data do pedido. O dono vê a situação (o pendente fora do prazo como expirado) e as duas datas.
    'contact_requests', coalesce((
      select jsonb_agg(x.item order by x.created_at, x.id)
      from (
        select r.id, r.created_at, jsonb_build_object(
          'side', 'owner',
          'status', case when r.status = 'pending' and r.created_at <= now() - app.contact_request_window()
                         then 'expired' else r.status end,
          'kinds', to_jsonb(r.kinds),
          'created_at', r.created_at,
          'decided_at', r.decided_at
        ) as item
        from public.contact_requests as r
        where r.owner_id = caller
        union all
        select r.id, r.created_at, jsonb_build_object(
          'side', 'requester',
          'status', case when r.status = 'granted' then 'granted'
                         when r.status in ('pending', 'refused') and r.created_at > now() - app.contact_request_window()
                           then 'pending'
                         else 'not_granted' end,
          'kinds', to_jsonb(case when r.status = 'granted' then r.kinds else '{}'::text[] end),
          'created_at', r.created_at,
          'decided_at', null
        )
        from public.contact_requests as r
        where r.requester_id = caller
      ) as x
    ), '[]'::jsonb),
    'problem_reports', coalesce((
      select jsonb_agg(jsonb_build_object(
        'route', pr.route, 'message', pr.message, 'status', pr.status, 'created_at', pr.created_at
      ) order by pr.created_at, pr.id)
      from public.problem_reports as pr
      where pr.reporter_id = caller
    ), '[]'::jsonb),
    -- Portfólio (#70): o `id` vai para o app decifrar o link (AAD).
    'portfolio_items', coalesce((
      select jsonb_agg(jsonb_build_object(
        'id', pi.id, 'url_enc', pi.url_enc, 'kind', pi.kind, 'title', pi.title, 'created_at', pi.created_at
      ) order by pi.position)
      from public.portfolio_items as pi
      where pi.profile_id = caller
    ), '[]'::jsonb),
    'badge_prefs', coalesce((
      select jsonb_agg(jsonb_build_object('badge_kind', b.badge_kind, 'position', b.position, 'shown', b.shown) order by b.position)
      from public.profile_badge_prefs as b
      where b.profile_id = caller
    ), '[]'::jsonb),
    'team_tasks', coalesce((
      select jsonb_agg(jsonb_build_object(
        'team', u.name, 'mission', t.title, 'title', k.title, 'description', k.description, 'due_on', k.due_on,
        'status', k.status, 'created_at', k.created_at, 'delivered_at', k.delivered_at, 'approved_at', k.approved_at
      ) order by k.created_at, k.id)
      from public.team_tasks as k
      join public.team_missions as t on t.id = k.mission_id
      join public.units as u on u.id = k.unit_id
      where k.assignee_id = caller
    ), '[]'::jsonb),
    'team_missions', coalesce((
      select jsonb_agg(jsonb_build_object(
        'team', u.name, 'title', t.title, 'description', t.description, 'due_on', t.due_on, 'status', t.status,
        'created_at', t.created_at, 'closed_at', t.closed_at
      ) order by t.created_at, t.id)
      from public.team_missions as t
      join public.units as u on u.id = t.unit_id
      where t.owner_id = caller
    ), '[]'::jsonb),
    'team_events', coalesce((
      select jsonb_agg(jsonb_build_object(
        'team', u.name, 'event', e.event, 'by_you', e.actor_id is not distinct from caller,
        'about_you', e.subject_id is not distinct from caller, 'old_due_on', e.old_due_on, 'new_due_on', e.new_due_on,
        'refusal_reason', case when e.subject_id = caller then e.refusal_reason end, 'created_at', e.created_at
      ) order by e.created_at, e.id)
      from public.team_task_events as e
      left join public.units as u on u.id = e.unit_id
      where e.actor_id = caller or e.subject_id = caller
    ), '[]'::jsonb),
    -- Pedidos de troca de equipe (#607): de onde, para onde (nulo = qualquer outra), situação e datas.
    'team_swap_requests', coalesce((
      select jsonb_agg(jsonb_build_object(
        'from_team', f.name, 'to_team', t.name, 'status', r.status, 'created_at', r.created_at, 'closed_at', r.closed_at
      ) order by r.created_at, r.id)
      from public.team_swap_requests as r
      join public.units as f on f.id = r.from_team_id
      left join public.units as t on t.id = r.to_team_id
      where r.profile_id = caller
    ), '[]'::jsonb),
    -- Medalhas recebidas (#34), inclusive as revogadas.
    'badges', coalesce((
      select jsonb_agg(jsonb_build_object(
        'name', b.name, 'unit', u.name, 'seq', a.seq, 'reason', a.reason, 'awarded_at', a.awarded_at,
        'revoked_at', a.revoked_at, 'revoked_reason', a.revoked_reason, 'shown', a.shown, 'position', a.position
      ) order by a.awarded_at, a.id)
      from public.profile_badges as a
      join public.badges as b on b.id = a.badge_id
      join public.units as u on u.id = b.scope_unit_id
      where a.profile_id = caller
    ), '[]'::jsonb),
    -- Medalhas que a pessoa concedeu: só o nome da medalha e a data, sem ids nem quem recebeu.
    'badges_granted', coalesce((
      select jsonb_agg(jsonb_build_object('name', b.name, 'awarded_at', a.awarded_at) order by a.awarded_at, a.id)
      from public.profile_badges as a
      join public.badges as b on b.id = a.badge_id
      where a.awarded_by = caller
    ), '[]'::jsonb),
    -- Atividades (#527): as que respondeu ou recebeu sozinha. A origem sai do alvo; sem ids de terceiros.
    'activities', coalesce((
      select jsonb_agg(jsonb_build_object(
        'title', a.title, 'origin', case when a.house_key is not null then 'house' when u.parent_id is null then 'national' else 'state' end,
        'due_on', a.due_on, 'status', coalesce(r.status, 'todo'), 'refusal_reason', r.refusal_reason,
        'delivered_at', r.delivered_at, 'approved_at', r.approved_at
      ) order by a.created_at, a.id)
      from public.activities as a
      join public.units as u on u.id = a.unit_id
      left join public.activity_responses as r on r.activity_id = a.id and r.profile_id = caller
      where a.assignee_id = caller or r.profile_id = caller
    ), '[]'::jsonb),
    'activities_created', coalesce((
      select jsonb_agg(jsonb_build_object('title', a.title, 'due_on', a.due_on, 'status', a.status, 'created_at', a.created_at)
        order by a.created_at, a.id)
      from public.activities as a
      where a.created_by = caller
    ), '[]'::jsonb),
    'activity_events', coalesce((
      select jsonb_agg(jsonb_build_object(
        'event', e.event, 'actor', coalesce(e.actor_id = caller, false), 'subject', coalesce(e.subject_id = caller, false),
        'old_due_on', e.old_due_on, 'new_due_on', e.new_due_on, 'created_at', e.created_at
      ) order by e.id)
      from public.activity_events as e
      where e.actor_id = caller or e.subject_id = caller
    ), '[]'::jsonb)
  );
end;
$$;
