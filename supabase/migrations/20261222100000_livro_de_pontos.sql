-- Livro de pontos (#32, ADR 0006 §4 e revisão de 2026-12-22; ADR 0026 §10).
--
-- A fonte dos pontos, hoje, é a resposta aprovada de uma atividade ou curso. A entrega das missões do catálogo (#30) ainda
-- não existe; quando existir, `app.approve_submission` lança no mesmo livro.

-- 1. Os valores ------------------------------------------------------------------------------------------------------

-- PROVISÓRIOS até o Felipe e o Cortez confirmarem. Para mudar, basta recriar estas duas funções: nada mais no banco
-- repete os números, e o que já foi publicado ou lançado guarda o próprio valor. O padrão do curso é 0 até a tela que mostra
-- e escolhe o valor existir (fatia C), que o passa para 10.
create function app.activity_point_options()
returns integer[]
language sql
immutable
set search_path = ''
as $$ select array[0, 5, 10, 20, 30] $$;

create function app.default_activity_points(p_course boolean)
returns integer
language sql
immutable
set search_path = ''
as $$ select case when p_course then 0 else 0 end $$;

-- O que já estava publicado fica com 0: sem retroativo.
alter table public.activities add column points integer not null default 0 check (points between 0 and 1000);
comment on column public.activities.points is 'Pontos de quem tiver a resposta aprovada (#32). Fixo depois da primeira resposta.';

create function app.check_activity_points(p_points integer)
returns void
language plpgsql
immutable
set search_path = ''
as $$
begin
  if p_points is null or not (p_points = any (app.activity_point_options())) then
    raise exception 'valor de pontos fora da lista' using errcode = 'invalid_parameter_value';
  end if;
end;
$$;
revoke execute on function app.activity_point_options(), app.default_activity_points(boolean), app.check_activity_points(integer)
  from public, anon, authenticated;

-- 2. O livro ---------------------------------------------------------------------------------------------------------

-- `unit_id`, `activity_id` e `adjusts_id` são soltos, como em `activity_events`: o lançamento sobrevive ao que o gerou.
create table public.points_ledger (
  id bigint generated always as identity primary key,
  profile_id uuid references public.profiles (id) on delete set null,
  unit_id uuid not null,
  house_key text references public.houses (key) on delete restrict,
  activity_id uuid,
  points integer not null,
  reason text not null check (reason in ('activity', 'course', 'adjustment')),
  elective boolean not null default false,
  adjusts_id bigint,
  adjustment_reason text check (adjustment_reason in ('error', 'fraud', 'duplicate')),
  created_by uuid references public.profiles (id) on delete set null,
  created_at timestamptz not null default now(),
  constraint points_ledger_sign check (case when reason = 'adjustment' then points < 0 else points > 0 end),
  constraint points_ledger_adjustment check (
    (reason = 'adjustment') = (adjusts_id is not null) and (reason = 'adjustment') = (adjustment_reason is not null)),
  constraint points_ledger_elective_has_house check (not elective or house_key is not null)
);
comment on table public.points_ledger is
  'Livro de pontos (ADR 0006 §4). Só INSERT, pelas funções; correção é lançamento negativo. Sem leitura direta pela API.';
comment on column public.points_ledger.house_key is 'A casa que recebe o crédito: a da atividade ou do curso, não a da pessoa (ADR 0026 §10).';
comment on column public.points_ledger.elective is 'Curso de outra casa na hora da aprovação: fora do desempenho da casa da pessoa.';

create unique index points_ledger_once_per_response on public.points_ledger (activity_id, profile_id) where reason <> 'adjustment';
create index points_ledger_profile_idx on public.points_ledger (profile_id, id);
create index points_ledger_created_by_idx on public.points_ledger (created_by);
create index points_ledger_house_idx on public.points_ledger (house_key);
create index points_ledger_adjusts_idx on public.points_ledger (adjusts_id) where adjusts_id is not null;

alter table public.points_ledger enable row level security;
revoke all on table public.points_ledger from public, anon, authenticated, service_role;

-- Só INSERT. A única mudança aceita é a da exclusão de conta, que solta a pessoa (`on delete set null`) sem tocar no resto:
-- por isso a conferência de que o perfil já não existe.
create function app.tg_points_ledger_append_only()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if tg_op = 'UPDATE'
     and (to_jsonb(new) - 'profile_id' - 'created_by') = (to_jsonb(old) - 'profile_id' - 'created_by')
     and (new.profile_id is not distinct from old.profile_id
       or (new.profile_id is null and not exists (select 1 from public.profiles as p where p.id = old.profile_id)))
     and (new.created_by is not distinct from old.created_by
       or (new.created_by is null and not exists (select 1 from public.profiles as p where p.id = old.created_by))) then
    return new;
  end if;
  raise exception 'points_ledger só aceita inserções' using errcode = 'insufficient_privilege';
end;
$$;
revoke execute on function app.tg_points_ledger_append_only() from public, anon, authenticated;

create trigger points_ledger_append_only
  before update or delete on public.points_ledger
  for each row execute function app.tg_points_ledger_append_only();
create trigger points_ledger_no_truncate
  before truncate on public.points_ledger
  for each statement execute function app.tg_points_ledger_append_only();

-- 3. O lançamento, na aprovação -----------------------------------------------------------------------------------------

-- Na mesma transação de `approve_activity_response`, que já confere quem aprova (nunca a própria pessoa).
create function app.tg_activity_responses_points()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  activity public.activities;
  is_course boolean;
begin
  select * into activity from public.activities as a where a.id = new.activity_id;
  -- Quem publicou escolheu o valor: não ganha os próprios pontos, como na medalha (ADR 0021 §9).
  if activity.points = 0 or new.profile_id is not distinct from activity.created_by then
    return new;
  end if;
  is_course := exists (select 1 from public.activity_courses as c where c.activity_id = activity.id);
  insert into public.points_ledger (profile_id, unit_id, house_key, activity_id, points, reason, elective, created_by)
  values (new.profile_id, activity.unit_id, activity.house_key, activity.id, activity.points,
    case when is_course then 'course' else 'activity' end,
    is_course and app.open_house_of(new.profile_id) is distinct from activity.house_key,
    new.approved_by);
  return new;
end;
$$;
revoke execute on function app.tg_activity_responses_points() from public, anon, authenticated;
create trigger activity_responses_points after update of status on public.activity_responses for each row
  when (old.status <> 'approved' and new.status = 'approved')
  execute function app.tg_activity_responses_points();

-- 4. O valor, na publicação ------------------------------------------------------------------------------------------------

-- As duas partem da última versão e ganham `p_points` (nulo: o padrão do tipo).
drop function public.create_activity(uuid, text, uuid, text, text, date, uuid);
create function public.create_activity(p_unit uuid, p_house text, p_assignee uuid, p_title text, p_description text, p_due date, p_badge uuid default null,
  p_points integer default null)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  new_id uuid;
  points constant integer := coalesce(p_points, app.default_activity_points(false));
begin
  if not coalesce(app.can_publish_activity(p_unit, p_house), false) then
    raise exception 'sem permissão para publicar aqui' using errcode = 'insufficient_privilege';
  end if;
  perform app.check_team_text(p_title, p_description, 500);
  perform app.check_activity_points(points);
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
  insert into public.activities (unit_id, house_key, assignee_id, title, description, due_on, created_by, badge_id, points)
  values (p_unit, p_house, p_assignee, btrim(p_title), nullif(btrim(p_description), ''), p_due, (select auth.uid()), p_badge, points)
  returning id into new_id;
  perform app.log_activity_event(new_id, p_unit, 'activity_created', p_assignee, null, p_due);
  return new_id;
end;
$$;
revoke execute on function public.create_activity(uuid, text, uuid, text, text, date, uuid, integer) from public, anon;
grant execute on function public.create_activity(uuid, text, uuid, text, text, date, uuid, integer) to authenticated;

drop function public.create_course(uuid, text, text, text, date, text, text, text, text, timestamptz, timestamptz);
create function public.create_course(p_unit uuid, p_house text, p_title text, p_description text, p_due date,
  p_format text, p_audience text, p_url text, p_place text, p_starts timestamptz, p_ends timestamptz,
  p_points integer default null)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  new_id uuid;
begin
  if p_house is null or not coalesce(app.can_publish_activity(p_unit, p_house), false) then
    raise exception 'sem permissão para criar curso aqui' using errcode = 'insufficient_privilege';
  end if;
  perform app.check_course(p_format, p_audience, btrim(p_url), btrim(p_place), p_starts, p_ends);
  -- A atividade sai pela função de sempre: permissão, texto, unidade, trava do papel e o evento `activity_created`.
  new_id := public.create_activity(p_unit, p_house, null, p_title, p_description, p_due, null,
    coalesce(p_points, app.default_activity_points(true)));
  insert into public.activity_courses (activity_id, format, audience, url, place, starts_at, ends_at)
  values (new_id, p_format, p_audience, btrim(p_url), btrim(p_place), p_starts, p_ends);
  return new_id;
end;
$$;
revoke execute on function public.create_course(uuid, text, text, text, date, text, text, text, text, timestamptz, timestamptz, integer) from public, anon;
grant execute on function public.create_course(uuid, text, text, text, date, text, text, text, text, timestamptz, timestamptz, integer) to authenticated;

-- Quem cuida da atividade muda o valor até a primeira resposta. A trava `for update` espera o `for share` de quem começa.
create function public.set_activity_points(p_activity uuid, p_points integer)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  activity public.activities;
begin
  activity := app.lock_managed_activity(p_activity);
  perform app.check_activity_points(p_points);
  if activity.status <> 'open' then
    raise exception 'a atividade está encerrada' using errcode = 'invalid_parameter_value';
  end if;
  if exists (select 1 from public.activity_responses as r where r.activity_id = p_activity) then
    raise exception 'com respostas, os pontos ficam fixos' using errcode = 'invalid_parameter_value';
  end if;
  update public.activities set points = p_points where id = p_activity;
end;
$$;
revoke execute on function public.set_activity_points(uuid, integer) from public, anon;
grant execute on function public.set_activity_points(uuid, integer) to authenticated;

-- 5. Quem vê e quem corrige ---------------------------------------------------------------------------------------------------

-- O extrato inteiro: a própria pessoa e o monitor ou gestor NOMEADO acima dela. Lê os papéis direto, e não `app.my_scopes()`,
-- porque lá o líder de casa vira monitor da região (#582), e ele só vê o que é da casa dele (`app.leads_points`).
create function app.can_see_points(p_person uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select app.is_active_member() and (p_person = (select auth.uid())
    or exists (select 1 from public.role_assignments as r
      where r.profile_id = (select auth.uid()) and r.revoked_at is null and r.role in ('monitor', 'manager')
        and app.person_under(p_person, r.unit_id)));
$$;

-- O líder vê o lançamento creditado à casa dele, no território dele, de pessoa de qualquer casa.
create function app.leads_points(p_house text, p_unit uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select app.is_active_member() and exists (
    select 1
    from public.role_assignments as r
    join public.units as ru on ru.id = r.unit_id
    join public.units as u on u.path operator(extensions.<@) ru.path
    where r.profile_id = (select auth.uid()) and r.revoked_at is null and r.role = 'house_coordinator'
      and r.house_key = p_house and u.id = p_unit);
$$;

-- Corrige o gestor da unidade do lançamento ou acima dela; nunca os próprios pontos.
create function app.can_adjust_points(p_person uuid, p_unit uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select p_person is not null and p_person <> (select auth.uid())
    and exists (select 1 from public.units as u where u.id = p_unit and app.has_scope_over(u.path, array['manager']));
$$;
revoke execute on function app.can_see_points(uuid), app.leads_points(text, uuid), app.can_adjust_points(uuid, uuid) from public, anon, authenticated;

-- O extrato, do mais novo ao mais antigo, em páginas (`p_before` = o último id visto). Quem não pode ver recebe vazio; o
-- líder de casa, só o da casa dele. O
-- gestor que pode corrigir um lançamento continua vendo esse lançamento, mesmo que a pessoa tenha mudado de região.
create function public.person_points(p_person uuid, p_before bigint default null, p_limit integer default 50)
returns table (id bigint, points integer, reason text, elective boolean, house_key text, title text, adjusts_id bigint,
  adjustment_reason text, can_adjust boolean, created_at timestamptz)
language sql
stable
security definer
set search_path = ''
as $$
  select l.id, l.points, l.reason, l.elective, l.house_key, a.title, l.adjusts_id, l.adjustment_reason,
    l.reason <> 'adjustment' and x.adjustable, l.created_at
  from public.points_ledger as l
  cross join lateral (select app.can_adjust_points(l.profile_id, l.unit_id) as adjustable) as x
  left join public.activities as a on a.id = l.activity_id
  where l.profile_id = p_person
    and (p_before is null or l.id < p_before)
    and ((select app.can_see_points(p_person)) or x.adjustable or app.leads_points(l.house_key, l.unit_id))
  order by l.id desc
  limit least(greatest(coalesce(p_limit, 50), 1), 200);
$$;

-- A soma por casa creditada (nulo: Nacional, estado e região), com a parte dos optativos, já com as correções. Soma
-- exatamente os lançamentos que quem chama vê no extrato.
create function public.person_points_by_house(p_person uuid)
returns table (house_key text, points bigint, elective_points bigint)
language sql
stable
security definer
set search_path = ''
as $$
  select l.house_key, sum(l.points), coalesce(sum(l.points) filter (where l.elective), 0)
  from public.points_ledger as l
  where l.profile_id = p_person
    and ((select app.can_see_points(p_person)) or app.can_adjust_points(l.profile_id, l.unit_id) or app.leads_points(l.house_key, l.unit_id))
  group by l.house_key
  order by l.house_key nulls last;
$$;

-- Tira `p_points` de um lançamento, com motivo de lista. A trava na linha original serializa duas correções.
create function public.adjust_points(p_entry bigint, p_points integer, p_reason text)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  entry public.points_ledger;
  remaining integer;
begin
  select * into entry from public.points_ledger as l where l.id = p_entry for update;
  -- Resposta única para "não existe" e "não pode".
  if entry.id is null or not coalesce(app.can_adjust_points(entry.profile_id, entry.unit_id), false) then
    raise exception 'sem permissão para corrigir' using errcode = 'insufficient_privilege';
  end if;
  if entry.reason = 'adjustment' then
    raise exception 'não se corrige uma correção' using errcode = 'invalid_parameter_value';
  end if;
  if p_reason is null or p_reason not in ('error', 'fraud', 'duplicate') then
    raise exception 'motivo inválido' using errcode = 'invalid_parameter_value';
  end if;
  select entry.points + coalesce(sum(l.points), 0) into remaining from public.points_ledger as l where l.adjusts_id = entry.id;
  if p_points is null or p_points < 1 or p_points > remaining then
    raise exception 'a correção vai de 1 ao que resta do lançamento' using errcode = 'invalid_parameter_value';
  end if;
  insert into public.points_ledger (profile_id, unit_id, house_key, activity_id, points, reason, elective, adjusts_id, adjustment_reason, created_by)
  values (entry.profile_id, entry.unit_id, entry.house_key, entry.activity_id, -p_points, 'adjustment', entry.elective, entry.id, p_reason,
    (select auth.uid()));
  insert into public.audit_log (actor_id, event, target_id, reason) values ((select auth.uid()), 'points_adjusted', entry.profile_id, p_reason);
end;
$$;

revoke execute on function public.person_points(uuid, bigint, integer), public.person_points_by_house(uuid),
  public.adjust_points(bigint, integer, text) from public, anon;
grant execute on function public.person_points(uuid, bigint, integer), public.person_points_by_house(uuid),
  public.adjust_points(bigint, integer, text) to authenticated;

-- `points_adjusted` já está na lista de eventos; falta aceitar o motivo dele.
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
    when event = 'badge_not_granted' then coalesce(reason = 'publisher_cannot_grant', false)
    when event = 'points_adjusted' then coalesce(reason in ('error', 'fraud', 'duplicate'), false)
    else reason is null
  end
);

-- 6. Baixar meus dados: a última versão (20261218500000), com `points` ----------------------------------------------------------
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
    -- Remanejamentos (ADR 0028 §5): origem, destino e data, sem quem autorizou.
    'relocations', coalesce((
      select jsonb_agg(jsonb_build_object('from_unit', fu.name, 'to_unit', tu.name, 'relocated_at', a.created_at)
                       order by a.created_at, a.id)
      from public.audit_log as a
      left join public.units as fu on fu.id = a.from_unit_id
      left join public.units as tu on tu.id = a.to_unit_id
      where a.target_id = caller and a.event = 'member_relocated'
    ), '[]'::jsonb),
    -- Pontos (#32): os próprios lançamentos, sem quem aprovou nem quem corrigiu.
    'points', coalesce((
      select jsonb_agg(jsonb_build_object('points', l.points, 'reason', l.reason, 'elective', l.elective, 'house_key', l.house_key,
        'title', a.title, 'adjustment_reason', l.adjustment_reason, 'created_at', l.created_at) order by l.id)
      from public.points_ledger as l
      left join public.activities as a on a.id = l.activity_id
      where l.profile_id = caller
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
        'kind', case when a.event = 'activity_links_viewed' then 'activity_links' else a.reason end,
        'viewed_at', a.created_at
      ) order by a.created_at, a.id)
      from public.audit_log as a
      left join public.profiles as p on p.id = a.actor_id
      where a.target_id = caller
        and a.event in ('contact_viewed', 'activity_links_viewed')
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
    -- Novidades marcadas como lidas (#307): o título e quando.
    'news_reads', coalesce((
      select jsonb_agg(jsonb_build_object('title', n.title, 'read_at', r.read_at) order by r.read_at, n.id)
      from public.news_reads as r
      join public.news as n on n.id = r.news_id
      where r.profile_id = caller
    ), '[]'::jsonb),
    -- Mensagens diretas (ADR 0023): as visíveis na caixa, cifradas; o app decifra o texto e o nome do outro.
    'messages', coalesce((
      select jsonb_agg(jsonb_build_object(
        'id', m.id, 'from_me', m.sender_id is not distinct from caller, 'other_id', cp.peer_id,
        'other_name_enc', o.display_name_enc, 'body_enc', m.body_enc, 'created_at', m.created_at, 'read_at', m.read_at,
        'erased', m.erased_at is not null
      ) order by m.created_at, m.id)
      from public.conversation_participants as cp
      join public.messages as m on m.conversation_id = cp.conversation_id and m.created_at > app.message_cutoff()
      left join public.profiles as o on o.id = cp.peer_id
      where cp.profile_id = caller
        and not exists (select 1 from public.message_hidden as h where h.message_id = m.id and h.profile_id = caller)
    ), '[]'::jsonb),
    -- Quem a pessoa bloqueou. Quem a bloqueou não aparece em lugar nenhum.
    'blocked_members', coalesce((
      select jsonb_agg(jsonb_build_object('id', b.blocked_id, 'name_enc', o.display_name_enc, 'created_at', b.created_at)
        order by b.created_at, b.blocked_id)
      from public.message_blocks as b
      join public.profiles as o on o.id = b.blocked_id
      where b.blocker_id = caller
    ), '[]'::jsonb),
    'message_reports', coalesce((
      select jsonb_agg(jsonb_build_object(
        'about', case when r.message_id is null then 'conversation' else 'message' end,
        'reason', r.reason, 'status', r.status, 'created_at', r.created_at
      ) order by r.created_at, r.id)
      from public.message_reports as r
      where r.reporter_id = caller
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
        'title', a.title, 'origin', case when a.house_key is not null then 'house' when u.parent_id is null then 'national' when exists (select 1 from public.unit_types as y where y.id = u.type_id and y.key = 'region') then 'region' else 'state' end,
        'due_on', a.due_on, 'status', coalesce(r.status, 'todo'), 'refusal_reason', r.refusal_reason,
        'delivered_at', r.delivered_at, 'approved_at', r.approved_at, 'course', c.activity_id is not null,
        'return_reason', r.return_reason
      ) order by a.created_at, a.id)
      from public.activities as a
      join public.units as u on u.id = a.unit_id
      left join public.activity_courses as c on c.activity_id = a.id
      left join public.activity_responses as r on r.activity_id = a.id and r.profile_id = caller
      where a.assignee_id = caller or r.profile_id = caller
    ), '[]'::jsonb),
    'activities_created', coalesce((
      select jsonb_agg(jsonb_build_object('title', a.title, 'due_on', a.due_on, 'status', a.status, 'created_at', a.created_at,
          'course', case when c.activity_id is not null then jsonb_build_object('format', c.format, 'audience', c.audience,
            'url', c.url, 'place', c.place, 'starts_at', c.starts_at, 'ends_at', c.ends_at) end)
        order by a.created_at, a.id)
      from public.activities as a
      left join public.activity_courses as c on c.activity_id = a.id
      where a.created_by = caller
    ), '[]'::jsonb),
    'activity_events', coalesce((
      select jsonb_agg(jsonb_build_object(
        'event', e.event, 'actor', coalesce(e.actor_id = caller, false), 'subject', coalesce(e.subject_id = caller, false),
        'old_due_on', e.old_due_on, 'new_due_on', e.new_due_on, 'reason', e.reason, 'created_at', e.created_at
      ) order by e.id)
      from public.activity_events as e
      where e.actor_id = caller or e.subject_id = caller
    ), '[]'::jsonb),
    -- Links das redes (#742): os que a pessoa mandou e ainda não foram apagados; o servidor decifra.
    'activity_links', coalesce((
      select jsonb_agg(jsonb_build_object('activity_id', l.activity_id, 'network', l.network, 'url_enc', l.url_enc,
          'updated_at', l.updated_at) order by l.activity_id, l.network)
      from public.activity_response_links as l
      where l.profile_id = caller
    ), '[]'::jsonb)
  );
end;
$$;

notify pgrst, 'reload schema';
