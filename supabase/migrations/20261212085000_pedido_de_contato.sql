-- Pedido de contato entre colegas de equipe (#534). Decisões do Felipe em 10/12 (#526) e do orquestrador em 11/12
-- (#534):
--   1. Um membro pede para ver o contato de outro membro da MESMA equipe (aberta); o dono libera ou recusa. Nada é
--      visível por padrão. O pedido convive com o `scope` de `contact_visibility` (que libera para a equipe toda).
--   2. A liberação é por tipo (WhatsApp, redes, e-mail): o dono escolhe ao liberar; ao menos um.
--   3. RECUSA SILENCIOSA (revisão do #585): para quem pediu, recusado continua "pendente", e pedir de novo dá o
--      mesmo PT409. Todo pedido não liberado EXPIRA 7 dias depois de `created_at`; aí quem pediu vê "não liberado" e
--      pode pedir de novo. Recusar, ignorar e esperar ficam indistinguíveis. A revogação pelo dono também aparece
--      como "não liberado", e o novo pedido segue o mesmo prazo, contado do pedido original. Quem pediu não lê a
--      tabela: só `public.contact_request_state`. Um pedido liberado por par e equipe (índice); o pendente é único
--      pela função (o prazo depende da hora, que não cabe num índice).
--   4. Sair da equipe (ou ela ser arquivada) revoga: gatilhos encerram os pedidos, e `app.can_view_contact` confere
--      de novo o vínculo aberto das duas pontas na equipe do pedido.
--   5. Auditoria: `contact_requested`, `contact_granted`, `contact_refused`, `contact_revoked` (com o motivo:
--      `owner`, `left_team`, `team_archived`), com ator, alvo e a equipe em `unit_id`; nunca o contato. A
--      coordenação NÃO lê esses eventos (`app.can_read_audit`): não precisa saber quem recusou o contato de quem.
-- Nenhum dado pessoal novo: a tabela só controla o acesso.

-- ---------------------------------------------------------------------------------------
-- 1. Tabela
-- ---------------------------------------------------------------------------------------
create table public.contact_requests (
  id uuid primary key default gen_random_uuid(),
  requester_id uuid not null references public.profiles (id) on delete cascade,
  owner_id uuid not null references public.profiles (id) on delete cascade,
  -- A equipe em comum no momento do pedido; a liberação só vale enquanto os dois estiverem nela.
  team_id uuid not null references public.units (id) on delete cascade,
  status text not null default 'pending' check (status in ('pending', 'granted', 'refused', 'revoked')),
  -- Os tipos liberados: vazio até liberar e depois de revogar.
  kinds text[] not null default '{}'
    check (kinds <@ array['whatsapp', 'social', 'email']::text[]),
  created_at timestamptz not null default now(),
  decided_at timestamptz,
  constraint contact_requests_not_self check (requester_id <> owner_id),
  constraint contact_requests_kinds_only_granted check ((status = 'granted') = (cardinality(kinds) > 0)),
  constraint contact_requests_decided_at check ((status = 'pending') = (decided_at is null))
);

comment on table public.contact_requests is
  'Pedido de contato entre colegas de equipe (#534): quem pede, a quem, a equipe, o estado e os tipos liberados. '
  'Sem contato e sem texto livre.';

create unique index contact_requests_one_granted
  on public.contact_requests (requester_id, owner_id, team_id)
  where status = 'granted';
create index contact_requests_requester_idx on public.contact_requests (requester_id, owner_id, status);
create index contact_requests_owner_idx on public.contact_requests (owner_id, status);
create index contact_requests_team_idx on public.contact_requests (team_id);

alter table public.contact_requests enable row level security;
revoke all on public.contact_requests from public, anon, authenticated;
grant select on public.contact_requests to authenticated;

-- Só o dono lê a tabela (para decidir e revogar). Quem pediu usa `contact_request_state`, que não diz se foi recusa.
create policy contact_requests_owner_select on public.contact_requests
  for select to authenticated
  using (owner_id = (select auth.uid()));

-- ---------------------------------------------------------------------------------------
-- 2. Auditoria: eventos novos, a equipe em unit_id e o motivo da revogação em reason.
--    As constraints são redefinidas inteiras (a última migration vence).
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
  'contact_requested', 'contact_granted', 'contact_refused', 'contact_revoked'
));

-- unit_id: com grant_id nos acessos ao questionário; sozinho (a equipe) nos eventos de pedido de contato.
alter table public.audit_log drop constraint audit_log_access_grant_ids;
alter table public.audit_log add constraint audit_log_access_grant_ids check (
  case
    when event in ('questionnaire_access_granted', 'questionnaire_access_revoked')
      then unit_id is not null and grant_id is not null
    when event in ('contact_requested', 'contact_granted', 'contact_refused', 'contact_revoked')
      then unit_id is not null and grant_id is null
    else unit_id is null and grant_id is null
  end
);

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
    else reason is null
  end
);

-- ---------------------------------------------------------------------------------------
-- 3. Auxiliares internas (schema app; ninguém da API executa)
-- ---------------------------------------------------------------------------------------
-- A pessoa tem vínculo aberto na equipe, e a equipe está ativa e é de um tipo de equipe.
create or replace function app.in_open_team(p_profile uuid, p_team uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select p_profile is not null and p_team is not null
    and exists (
      select 1
      from public.unit_members as m
      join public.units as u on u.id = m.unit_id
      join public.unit_types as t on t.id = u.type_id
      where m.profile_id = p_profile
        and m.unit_id = p_team
        and m.left_at is null
        and u.status = 'active'
        and t.is_team
    );
$$;

-- O prazo de um pedido não liberado (recusa silenciosa): 7 dias depois de feito.
create or replace function app.contact_request_window()
returns interval
language sql
immutable
set search_path = ''
as $$
  select interval '7 days';
$$;

-- Os tipos de contato que `viewer` pode ver de `target` por pedido liberado, com as duas pontas ainda na equipe.
create or replace function app.contact_request_kinds(viewer uuid, target uuid)
returns text[]
language sql
stable
security definer
set search_path = ''
as $$
  select coalesce(array_agg(distinct k order by k), '{}')
  from public.contact_requests as r
  cross join lateral unnest(r.kinds) as k
  where r.requester_id = viewer
    and r.owner_id = target
    and r.status = 'granted'
    and app.in_open_team(r.requester_id, r.team_id)
    and app.in_open_team(r.owner_id, r.team_id);
$$;

-- Encerra (revoked) os pedidos liberados e os não liberados no prazo (pendentes ou recusados: para quem pediu são o mesmo,
-- e fechar só um deles revelaria a recusa) de uma equipe, de uma pessoa ou de todos, e audita cada um.
-- Autor no audit: quem fez a mudança, se houver sessão; senão o dono do contato. O motivo diz que não foi o dono.
create or replace function app.close_contact_requests(p_team uuid, p_profile uuid, p_reason text)
returns void
language plpgsql
volatile
security definer
set search_path = ''
as $$
begin
  with closed as (
    update public.contact_requests as r
       set status = 'revoked', kinds = '{}', decided_at = now()
     where r.team_id = p_team
       and (r.status = 'granted' or (r.status in ('pending', 'refused') and r.created_at > now() - app.contact_request_window()))
       and (p_profile is null or p_profile in (r.requester_id, r.owner_id))
    returning r.requester_id, r.owner_id, r.team_id
  )
  insert into public.audit_log (actor_id, event, target_id, unit_id, reason)
  select coalesce((select auth.uid()), c.owner_id), 'contact_revoked', c.requester_id, c.team_id, p_reason
  from closed as c;
end;
$$;

create or replace function app.tg_contact_requests_on_leave()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if tg_op = 'DELETE' then
    if old.left_at is null then
      perform app.close_contact_requests(old.unit_id, old.profile_id, 'left_team');
    end if;
    return old;
  end if;
  if old.left_at is null and new.left_at is not null then
    perform app.close_contact_requests(new.unit_id, new.profile_id, 'left_team');
  end if;
  return new;
end;
$$;

create trigger unit_members_close_contact_requests
  after update of left_at or delete on public.unit_members
  for each row execute function app.tg_contact_requests_on_leave();

create or replace function app.tg_contact_requests_on_archive()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if old.status = 'active' and new.status <> 'active' then
    perform app.close_contact_requests(new.id, null, 'team_archived');
  end if;
  return new;
end;
$$;

create trigger units_close_contact_requests
  after update of status on public.units
  for each row execute function app.tg_contact_requests_on_archive();

revoke execute on function app.in_open_team(uuid, uuid) from public, anon, authenticated;
revoke execute on function app.contact_request_window() from public, anon, authenticated;
revoke execute on function app.contact_request_kinds(uuid, uuid) from public, anon, authenticated;
revoke execute on function app.close_contact_requests(uuid, uuid, text) from public, anon, authenticated;
revoke execute on function app.tg_contact_requests_on_leave() from public, anon, authenticated;
revoke execute on function app.tg_contact_requests_on_archive() from public, anon, authenticated;

-- ---------------------------------------------------------------------------------------
-- 4. Funções da API
-- ---------------------------------------------------------------------------------------
-- Pede o contato. Erros por código, sem dizer nada de quem não é colega:
--   PT422 contact_request_unavailable: não é colega na equipe, a si mesmo, alguém inativo;
--   PT409 contact_request_exists: o último pedido do par está liberado, ou foi feito há menos de 7 dias (pendente,
--     recusado ou revogado: a mesma resposta, para a recusa não aparecer).
create or replace function public.request_contact(p_owner uuid, p_team uuid)
returns uuid
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  me uuid := (select auth.uid());
  new_id uuid;
begin
  if me is null then
    raise exception 'sessão obrigatória' using errcode = 'insufficient_privilege';
  end if;
  if p_owner is null or p_owner = me
     or not app.is_active_member()
     or not app.is_active_profile(p_owner)
     or not app.in_open_team(me, p_team)
     or not app.in_open_team(p_owner, p_team) then
    raise exception 'contact_request_unavailable' using errcode = 'PT422';
  end if;
  perform pg_advisory_xact_lock(hashtextextended('contact_request:' || me::text || ':' || p_owner::text, 0));
  if exists (
    select 1 from public.contact_requests as r
    where r.requester_id = me and r.owner_id = p_owner
      and (r.status = 'granted' or r.created_at > now() - app.contact_request_window())
  ) then
    raise exception 'contact_request_exists' using errcode = 'PT409';
  end if;

  insert into public.contact_requests (requester_id, owner_id, team_id)
  values (me, p_owner, p_team)
  returning id into new_id;
  insert into public.audit_log (actor_id, event, target_id, unit_id)
  values (me, 'contact_requested', p_owner, p_team);
  return new_id;
end;
$$;

-- O dono libera (com os tipos) ou recusa um pedido pendente.
--   PT422 contact_request_unavailable: o pedido não existe ou não é de quem chama;
--   PT409 contact_request_closed: já foi decidido ou expirou (7 dias depois de feito);
--   PT422 contact_kinds_required: liberar sem tipo, ou com tipo inválido.
create or replace function public.decide_contact_request(p_request uuid, p_grant boolean, p_kinds text[])
returns void
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  me uuid := (select auth.uid());
  req public.contact_requests;
  chosen text[];
begin
  if me is null then
    raise exception 'sessão obrigatória' using errcode = 'insufficient_privilege';
  end if;
  select * into req from public.contact_requests as r where r.id = p_request and r.owner_id = me for update;
  if not found or p_grant is null or not app.is_active_member() then
    raise exception 'contact_request_unavailable' using errcode = 'PT422';
  end if;
  if req.status <> 'pending' or req.created_at <= now() - app.contact_request_window() then
    raise exception 'contact_request_closed' using errcode = 'PT409';
  end if;

  if p_grant then
    select coalesce(array_agg(distinct k order by k), '{}') into chosen from unnest(p_kinds) as k;
    if cardinality(chosen) = 0 or not chosen <@ array['whatsapp', 'social', 'email']::text[] then
      raise exception 'contact_kinds_required' using errcode = 'PT422';
    end if;
    update public.contact_requests set status = 'granted', kinds = chosen, decided_at = now() where id = req.id;
    insert into public.audit_log (actor_id, event, target_id, unit_id)
    values (me, 'contact_granted', req.requester_id, req.team_id);
  else
    update public.contact_requests set status = 'refused', decided_at = now() where id = req.id;
    insert into public.audit_log (actor_id, event, target_id, unit_id)
    values (me, 'contact_refused', req.requester_id, req.team_id);
  end if;
end;
$$;

-- O dono revoga um pedido liberado (o pendente se recusa por `decide_contact_request`). PT422 se não é dele ou não está
-- liberado.
create or replace function public.revoke_contact_request(p_request uuid)
returns void
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  me uuid := (select auth.uid());
  req public.contact_requests;
begin
  if me is null then
    raise exception 'sessão obrigatória' using errcode = 'insufficient_privilege';
  end if;
  select * into req from public.contact_requests as r
  where r.id = p_request and r.owner_id = me and r.status = 'granted'
  for update;
  if not found then
    raise exception 'contact_request_unavailable' using errcode = 'PT422';
  end if;
  update public.contact_requests set status = 'revoked', kinds = '{}', decided_at = now() where id = req.id;
  insert into public.audit_log (actor_id, event, target_id, unit_id, reason)
  values (me, 'contact_revoked', req.requester_id, req.team_id, 'owner');
end;
$$;

-- O que quem pede vê do seu último pedido a `p_owner` (recusa silenciosa):
--   `none`: nunca pediu;
--   `granted` (com os tipos): liberado, e os dois ainda na equipe do pedido;
--   `pending`: feito há menos de 7 dias e não liberado (pendente, recusado ou revogado nesse prazo: igual para quem
--     pediu, exceto a revogação, que ele já sabia liberada);
--   `not_granted`: expirou sem liberação, ou foi revogado.
-- `can_request`: são colegas de equipe agora e `request_contact` aceitaria.
create or replace function public.contact_request_state(p_owner uuid)
returns table (request_id uuid, state text, kinds text[], can_request boolean)
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  me uuid := (select auth.uid());
  last public.contact_requests;
  colleague boolean;
  recent boolean;
begin
  if me is null or p_owner is null or p_owner = me or not app.is_active_member() then
    return query select null::uuid, 'none'::text, '{}'::text[], false;
    return;
  end if;
  colleague := app.is_active_profile(p_owner) and exists (
    select 1 from public.unit_members as m
    where m.profile_id = me and m.left_at is null
      and app.in_open_team(me, m.unit_id) and app.in_open_team(p_owner, m.unit_id)
  );
  select * into last from public.contact_requests as r
  where r.requester_id = me and r.owner_id = p_owner
  order by r.created_at desc, r.id desc
  limit 1;
  if not found then
    return query select null::uuid, 'none'::text, '{}'::text[], colleague;
    return;
  end if;
  recent := last.created_at > now() - app.contact_request_window();
  if last.status = 'granted' then
    return query select last.id, 'granted'::text, app.contact_request_kinds(me, p_owner), false;
  elsif last.status in ('pending', 'refused') and recent then
    return query select last.id, 'pending'::text, '{}'::text[], false;
  else
    return query select last.id, 'not_granted'::text, '{}'::text[], colleague and not recent;
  end if;
end;
$$;

revoke execute on function public.request_contact(uuid, uuid) from public, anon;
revoke execute on function public.decide_contact_request(uuid, boolean, text[]) from public, anon;
revoke execute on function public.revoke_contact_request(uuid) from public, anon;
revoke execute on function public.contact_request_state(uuid) from public, anon;
grant execute on function public.request_contact(uuid, uuid) to authenticated;
grant execute on function public.decide_contact_request(uuid, boolean, text[]) to authenticated;
grant execute on function public.revoke_contact_request(uuid) to authenticated;
grant execute on function public.contact_request_state(uuid) to authenticated;

-- ---------------------------------------------------------------------------------------
-- 5. Quem vê o contato: a vigente (20261209140000_visibilidade_pela_area.sql) + o pedido liberado
-- ---------------------------------------------------------------------------------------
create or replace function app.can_view_contact(target uuid, kind text)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select (select auth.uid()) is not null
    and target is not null
    and coalesce(kind in ('whatsapp', 'social', 'email'), false)
    and (
      target = (select auth.uid())
      or (
        app.is_active_member()
        and app.is_active_profile(target)
        and (
          -- Coordenação do escopo (ADR 0002 e 0010): pelo território...
          exists (
            select 1
            from public.unit_members as m
            join public.units as u on u.id = m.unit_id
            where m.profile_id = target
              and m.left_at is null
              and app.has_scope_over(u.path, array['monitor', 'manager'])
          )
          -- ... pela área, se a pessoa está em equipe estadual ou nacional (#528)...
          or app.has_area_scope_over(target, array['monitor', 'manager'])
          -- ... ou o coordenador da casa do alvo, dentro do seu território (ADR 0011).
          or app.is_house_coordinator_of((select auth.uid()), target)
          -- Colega, se a pessoa autorizou (ADR 0010).
          or app.shares_contact_group(target, app.contact_visibility_of(target, kind))
          -- Colega com pedido liberado para este tipo, os dois ainda na equipe do pedido (#534).
          or kind = any (app.contact_request_kinds((select auth.uid()), target))
        )
      )
    );
$$;

create or replace function public.contact_access(p_target uuid)
returns table (whatsapp_ok boolean, social_ok boolean, login_ok boolean)
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  me uuid := (select auth.uid());
  v_whatsapp text;
  v_social text;
  v_email text;
  team boolean := false;
  house boolean := false;
  granted text[];
begin
  if me is null or p_target is null then
    return query select false, false, false;
    return;
  end if;
  if p_target = me then
    return query select true, true, true;
    return;
  end if;
  if not (app.is_active_member() and app.is_active_profile(p_target)) then
    return query select false, false, false;
    return;
  end if;
  if exists (
       select 1
       from public.unit_members as m
       join public.units as u on u.id = m.unit_id
       where m.profile_id = p_target
         and m.left_at is null
         and app.has_scope_over(u.path, array['monitor', 'manager'])
     )
     or app.has_area_scope_over(p_target, array['monitor', 'manager'])
     or app.is_house_coordinator_of(me, p_target) then
    return query select true, true, true;
    return;
  end if;

  select coalesce(max(v.scope) filter (where v.kind = 'whatsapp'), 'none'),
         coalesce(max(v.scope) filter (where v.kind = 'social'), 'none'),
         coalesce(max(v.scope) filter (where v.kind = 'email'), 'none')
    into v_whatsapp, v_social, v_email
  from public.contact_visibility as v
  where v.profile_id = p_target;

  if 'team' in (v_whatsapp, v_social, v_email) or 'team_house' in (v_whatsapp, v_social, v_email) then
    team := app.shares_open_team(me, p_target);
  end if;
  if 'team_house' in (v_whatsapp, v_social, v_email) and not team then
    house := app.shares_open_house(me, p_target);
  end if;
  granted := app.contact_request_kinds(me, p_target);

  return query select
    (v_whatsapp = 'team' and team) or (v_whatsapp = 'team_house' and (team or house)) or 'whatsapp' = any (granted),
    (v_social = 'team' and team) or (v_social = 'team_house' and (team or house)) or 'social' = any (granted),
    (v_email = 'team' and team) or (v_email = 'team_house' and (team or house)) or 'email' = any (granted);
end;
$$;

-- ---------------------------------------------------------------------------------------
-- 6. Quem lê a auditoria: a vigente (20261209140000_visibilidade_pela_area.sql), sem os eventos de pedido de contato
--    para a coordenação (revisão do #585). Ninguém mais os lê pela API; ficam para a pessoa no próprio arquivo.
-- ---------------------------------------------------------------------------------------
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

