-- Medalhas automáticas (#36 e parte da #71; ADR 0006, revisão de 2026-12-22; ADR 0026 §10): por limite de pontos, e a do
-- curso optativo. As duas saem uma vez por pessoa, na transação da aprovação, e não se concedem na mão (`grant_badge`).

-- 1. O catálogo ------------------------------------------------------------------------------------------------------

alter table public.badges add column rule_params jsonb;
comment on column public.badges.rule_params is 'Parâmetro da regra automática (#36). Só em points_threshold: {"points": 1 a 100000}.';
alter table public.badges drop constraint badges_rule_type_check;
alter table public.badges add constraint badges_rule_type_check check (rule_type in (
  'manual', 'event', 'worked_with', 'milestone', 'attendance', 'mission_completed', 'team_mission_completed',
  'points_threshold', 'elective_course'));
-- Os CASE garantem a ordem: a conversão só roda em quem é número.
alter table public.badges add constraint badges_rule_params_by_type check (
  case
    when rule_type <> 'points_threshold' then rule_params is null
    when jsonb_typeof(rule_params -> 'points') is distinct from 'number' then false
    else (rule_params ->> 'points')::numeric between 1 and 100000
      and (rule_params ->> 'points')::numeric = trunc((rule_params ->> 'points')::numeric)
  end);
create unique index badges_one_elective_course on public.badges (rule_type) where rule_type = 'elective_course';

-- Parte dos papéis de quem chama e desce, em vez de perguntar o escopo de cada unidade (nota da revisão na #36). A regra é
-- a mesma: monitor ou gestor sobre a unidade da medalha.
create or replace function app.my_badge_units()
returns setof uuid
language sql
stable
security definer
set search_path = ''
as $$
  select distinct u.id
  from app.my_scopes() as s
  join public.units as u on u.path operator(extensions.<@) s.unit_path
  where s.role in ('monitor', 'manager');
$$;

-- 2. Conceder pelo sistema ---------------------------------------------------------------------------------------------

-- Quem não pode receber fica de fora sem barrar a aprovação: na espera, fora da unidade da medalha, quem a criou, e quem já a
-- teve, mesmo revogada (o sistema não refaz o que a coordenação desfez). Sem quem concedeu, como na missão de equipe (#434).
create function app.award_system_badge(p_person uuid, p_badge uuid, p_reason text)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  badge public.badges;
  next_seq integer;
begin
  -- A trava na linha da medalha serializa o número de ordem e a conferência de quem já a tem.
  select * into badge from public.badges as b where b.id = p_badge for update;
  if badge.id is null or p_person is not distinct from badge.created_by or not app.is_member_profile(p_person) then
    return;
  end if;
  if not exists (select 1 from public.units as su where su.id = badge.scope_unit_id and su.status = 'active'
      and app.person_under(p_person, su.id)) then
    return;
  end if;
  if exists (select 1 from public.profile_badges as a where a.profile_id = p_person and a.badge_id = badge.id) then
    return;
  end if;
  update public.badges set last_seq = last_seq + 1 where id = badge.id returning last_seq into next_seq;
  insert into public.profile_badges (profile_id, badge_id, seq, reason) values (p_person, badge.id, next_seq, p_reason);
  insert into public.audit_log (actor_id, event, target_id) values (null, 'badge_granted', p_person);
end;
$$;
revoke execute on function app.award_system_badge(uuid, uuid, text) from public, anon, authenticated;

-- 3. Limite de pontos (#36) ----------------------------------------------------------------------------------------------

-- Conta o total da pessoa em todas as casas, já com as correções. Correção não concede nem tira. Medalha criada depois de a
-- pessoa passar do limite sai no próximo lançamento dela.
create function app.tg_points_ledger_award()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  total bigint;
  reached uuid;
begin
  -- Duas aprovações ao mesmo tempo para a mesma pessoa: a segunda espera e soma também a primeira.
  perform pg_advisory_xact_lock(hashtextextended('points:' || new.profile_id::text, 0));
  select sum(l.points) into total from public.points_ledger as l where l.profile_id = new.profile_id;
  for reached in
    select b.id from public.badges as b
    where b.rule_type = 'points_threshold' and (b.rule_params ->> 'points')::integer <= total
      and not exists (select 1 from public.profile_badges as a where a.profile_id = new.profile_id and a.badge_id = b.id)
    order by b.id
  loop
    perform app.award_system_badge(new.profile_id, reached, 'Chegou ao limite de pontos desta medalha.');
  end loop;
  return new;
end;
$$;
revoke execute on function app.tg_points_ledger_award() from public, anon, authenticated;
create trigger points_ledger_award after insert on public.points_ledger for each row
  when (new.points > 0 and new.profile_id is not null)
  execute function app.tg_points_ledger_award();

-- 4. Curso optativo cumprido (ADR 0026 §10) -------------------------------------------------------------------------------

-- PROVISÓRIO até o Felipe e o Cortez confirmarem: os textos moram só aqui. A medalha nasce no primeiro uso; depois disso, mudar
-- o nome pede também atualizar a linha dela em `badges`.
create function app.elective_badge_text()
returns table (name text, description text, reason text)
language sql
immutable
set search_path = ''
as $$
  select 'Curso em outra casa', 'Cumpriu um curso aberto de outra casa.', 'Cumpriu um curso aberto de outra casa.';
$$;
revoke execute on function app.elective_badge_text() from public, anon, authenticated;

-- Só quando o curso não tem medalha escolhida: com ela, vale o gatilho da atividade (ADR 0021 §9). Quem publicou não recebe.
create function app.tg_activity_responses_elective_badge()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  activity public.activities;
  texts record;
  root uuid;
  badge uuid;
begin
  select * into activity from public.activities as a where a.id = new.activity_id;
  if activity.badge_id is not null or new.profile_id is not distinct from activity.created_by
     or not exists (select 1 from public.activity_courses as c where c.activity_id = activity.id)
     or app.open_house_of(new.profile_id) is not distinct from activity.house_key then
    return new;
  end if;
  select * into texts from app.elective_badge_text();
  if not exists (select 1 from public.badges as b where b.rule_type = 'elective_course') then
    -- Sem unidade nacional não há onde criar: a medalha fica de fora, e a aprovação segue.
    select u.id into root from public.units as u where u.parent_id is null order by u.path limit 1;
    if root is null then
      return new;
    end if;
    -- Se já houver uma medalha com o mesmo nome na raiz, a automática ganha o sufixo.
    insert into public.badges (scope_unit_id, name, description, rule_type)
    select root,
      case when exists (select 1 from public.badges as b where b.scope_unit_id = root and lower(b.name) = lower(texts.name))
        then texts.name || ' (automática)' else texts.name end,
      texts.description, 'elective_course'
    on conflict do nothing;
  end if;
  select b.id into badge from public.badges as b where b.rule_type = 'elective_course';
  if badge is not null then
    perform app.award_system_badge(new.profile_id, badge, texts.reason);
  end if;
  return new;
end;
$$;
revoke execute on function app.tg_activity_responses_elective_badge() from public, anon, authenticated;
create trigger activity_responses_elective_badge after update of status on public.activity_responses for each row
  when (old.status <> 'approved' and new.status = 'approved')
  execute function app.tg_activity_responses_elective_badge();

-- 5. Criar a medalha com limite, e o curso com medalha ----------------------------------------------------------------------

-- As duas partem da última versão. `create_badge` ganha `p_threshold` (nulo: medalha manual).
drop function public.create_badge(uuid, uuid, text, text, text);
create function public.create_badge(p_id uuid, p_unit uuid, p_name text, p_description text, p_image_enc text,
  p_threshold integer default null)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  caller uuid := (select auth.uid());
  name_clean text := btrim(p_name);
  description_clean text := coalesce(btrim(p_description), '');
begin
  -- Unidade que não existe e unidade fora do escopo respondem igual: não revela a árvore.
  if caller is null
     or not exists (select 1 from public.units as u where u.id = p_unit and u.status = 'active')
     or not app.can_manage_badges(p_unit) then
    raise exception 'sem permissão para criar medalha nesta unidade' using errcode = 'insufficient_privilege';
  end if;
  if p_id is null or name_clean is null or char_length(name_clean) not between 2 and 60 or name_clean ~ '[<>]'
     or char_length(description_clean) > 300 or description_clean ~ '[<>]'
     or p_image_enc is null or not app.is_encrypted_value(p_image_enc, 65536) then
    raise exception 'nome, descrição ou imagem inválido' using errcode = 'invalid_parameter_value';
  end if;
  if p_threshold is not null and p_threshold not between 1 and 100000 then
    raise exception 'limite de pontos inválido: de 1 a 100000' using errcode = 'invalid_parameter_value';
  end if;
  insert into public.badges (id, scope_unit_id, created_by, name, description, rule_type, rule_params)
  values (p_id, p_unit, caller, name_clean, description_clean,
    case when p_threshold is null then 'manual' else 'points_threshold' end,
    case when p_threshold is not null then jsonb_build_object('points', p_threshold) end);
  insert into public.badge_images (badge_id, image_enc) values (p_id, p_image_enc);
  insert into public.audit_log (actor_id, event) values (caller, 'badge_created');
  return p_id;
end;
$$;
comment on function public.create_badge(uuid, uuid, text, text, text, integer) is
  'Cria uma medalha com imagem na unidade (quem: app.can_manage_badges): manual ou, com p_threshold, automática por pontos (#34, #503, #36).';
revoke execute on function public.create_badge(uuid, uuid, text, text, text, integer) from public, anon;
grant execute on function public.create_badge(uuid, uuid, text, text, text, integer) to authenticated;

-- `create_course` ganha `p_badge`, conferida por `create_activity`: manual, que o líder possa conceder e que alcance o curso.
drop function public.create_course(uuid, text, text, text, date, text, text, text, text, timestamptz, timestamptz, integer);
create function public.create_course(p_unit uuid, p_house text, p_title text, p_description text, p_due date,
  p_format text, p_audience text, p_url text, p_place text, p_starts timestamptz, p_ends timestamptz,
  p_points integer default null, p_badge uuid default null)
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
  new_id := public.create_activity(p_unit, p_house, null, p_title, p_description, p_due, p_badge,
    coalesce(p_points, app.default_activity_points(true)));
  insert into public.activity_courses (activity_id, format, audience, url, place, starts_at, ends_at)
  values (new_id, p_format, p_audience, btrim(p_url), btrim(p_place), p_starts, p_ends);
  return new_id;
end;
$$;
revoke execute on function public.create_course(uuid, text, text, text, date, text, text, text, text, timestamptz, timestamptz, integer, uuid) from public, anon;
grant execute on function public.create_course(uuid, text, text, text, date, text, text, text, text, timestamptz, timestamptz, integer, uuid) to authenticated;

notify pgrst, 'reload schema';
