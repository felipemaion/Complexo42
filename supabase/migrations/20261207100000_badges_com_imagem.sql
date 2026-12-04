-- Medalhas com imagem enviada (#503). Entra `badge_images`, que substitui o ícone de lista fechada, com a imagem que o
-- SERVIDOR gerou (WebP 256x256 sem metadados), em base64 e cifrada com a chave do app. A cifra aqui não é por sigilo
-- (a imagem é pública entre os membros): é o que impede gravar, direto pela API, bytes que não passaram pelo reencode.
-- Mora no banco, como a foto (#308), porque a produção não roda o serviço `storage` (ADR 0009).
-- Só acrescenta (expand/contract): `badges.icon` e o `create_badge` de 4 argumentos ficam, para o app anterior seguir
-- funcionando entre a migration e a imagem nova, e numa volta atrás. A remoção é de uma migration posterior.

-- ---------------------------------------------------------------------------------------
-- 1. Tabelas
-- ---------------------------------------------------------------------------------------
create table public.badge_images (
  badge_id uuid primary key references public.badges (id) on delete cascade,
  image_enc text not null
    constraint badge_images_image_enc_format check (app.is_encrypted_value(image_enc, 65536)),
  updated_at timestamptz not null default now()
);

comment on table public.badge_images is
  'Imagem da medalha (1:1 com badges, #503), cifrada. Só create_badge e set_badge_image gravam; sai pela rota /medalha/<id>.';

create trigger badge_images_set_updated_at
  before insert or update on public.badge_images
  for each row execute function app.tg_set_updated_at();

alter table public.badge_images enable row level security;

-- Quem lê o catálogo (`badges_select`) lê a imagem.
create policy badge_images_select on public.badge_images
  for select to authenticated
  using ((select app.is_active_member()));

revoke all on public.badge_images from public, anon, authenticated;
grant select (badge_id, image_enc) on public.badge_images to authenticated;

create table app.badge_image_attempts (
  profile_id uuid not null references auth.users (id) on delete cascade,
  attempted_at timestamptz not null default now()
);

comment on table app.badge_image_attempts is
  'Envios de imagem de medalha por pessoa, para o limite de 20 por hora (#503). Nada da imagem.';

create index badge_image_attempts_profile_idx on app.badge_image_attempts (profile_id, attempted_at);

alter table app.badge_image_attempts enable row level security;
revoke all on app.badge_image_attempts from public, anon, authenticated, service_role;
create policy badge_image_attempts_no_api_access on app.badge_image_attempts
  for all to anon, authenticated
  using (false)
  with check (false);

-- ---------------------------------------------------------------------------------------
-- 2. Auditoria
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
  'badge_created', 'badge_image_changed'
));

-- ---------------------------------------------------------------------------------------
-- 3. Escrita
-- ---------------------------------------------------------------------------------------
-- A cota se paga ANTES de converter a imagem: a que falha (quebrada, pesada, recusada depois) também conta.
create or replace function public.reserve_badge_image_upload()
returns void
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  caller uuid := (select auth.uid());
  max_per_hour constant integer := 20;
begin
  if caller is null or not exists (select 1 from app.my_badge_units()) then
    raise exception 'sem permissão para enviar imagem de medalha' using errcode = 'insufficient_privilege';
  end if;
  perform pg_advisory_xact_lock(hashtextextended('reserve_badge_image_upload:' || caller::text, 0));
  if (
    select count(*) from app.badge_image_attempts as a
    where a.profile_id = caller and a.attempted_at > now() - interval '1 hour'
  ) >= max_per_hour then
    raise exception 'too_many_attempts' using errcode = 'PT429';
  end if;
  insert into app.badge_image_attempts (profile_id) values (caller);
  delete from app.badge_image_attempts where attempted_at < now() - interval '1 hour';
end;
$$;

comment on function public.reserve_badge_image_upload() is
  'Reserva um envio de imagem de medalha (#503): quem gerencia alguma medalha, 20 por hora por pessoa (PT429).';

revoke execute on function public.reserve_badge_image_upload() from public, anon;
grant execute on function public.reserve_badge_image_upload() to authenticated;

-- A medalha e a imagem nascem na mesma transação. O id vem do servidor porque a cifra é presa a ele (AAD).
create function public.create_badge(p_id uuid, p_unit uuid, p_name text, p_description text, p_image_enc text)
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
  insert into public.badges (id, scope_unit_id, created_by, name, description)
  values (p_id, p_unit, caller, name_clean, description_clean);
  insert into public.badge_images (badge_id, image_enc) values (p_id, p_image_enc);
  insert into public.audit_log (actor_id, event) values (caller, 'badge_created');
  return p_id;
end;
$$;

comment on function public.create_badge(uuid, uuid, text, text, text) is
  'Cria uma medalha manual com imagem na unidade (quem: app.can_manage_badges); grava badge_created sem o texto (#34, #503).';

revoke execute on function public.create_badge(uuid, uuid, text, text, text) from public, anon;
grant execute on function public.create_badge(uuid, uuid, text, text, text) to authenticated;

create function public.set_badge_image(p_badge uuid, p_image_enc text)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  caller uuid := (select auth.uid());
  unit uuid;
begin
  select b.scope_unit_id into unit from public.badges as b where b.id = p_badge for update;
  if caller is null or unit is null or not app.can_manage_badges(unit)
     or not exists (select 1 from public.units as u where u.id = unit and u.status = 'active') then
    raise exception 'sem permissão para trocar a imagem desta medalha' using errcode = 'insufficient_privilege';
  end if;
  if p_image_enc is null or not app.is_encrypted_value(p_image_enc, 65536) then
    raise exception 'imagem inválida' using errcode = 'invalid_parameter_value';
  end if;
  insert into public.badge_images (badge_id, image_enc) values (p_badge, p_image_enc)
  on conflict (badge_id) do update set image_enc = excluded.image_enc;
  insert into public.audit_log (actor_id, event, target_id) values (caller, 'badge_image_changed', p_badge);
end;
$$;

comment on function public.set_badge_image(uuid, text) is
  'Troca a imagem da medalha (quem: app.can_manage_badges); vale para as já concedidas; grava badge_image_changed só com ids (#503).';

revoke execute on function public.set_badge_image(uuid, text) from public, anon;
grant execute on function public.set_badge_image(uuid, text) to authenticated;

-- ---------------------------------------------------------------------------------------
-- 4. As funções do perfil passam a devolver também o id da medalha (a imagem é por ele)
-- ---------------------------------------------------------------------------------------
-- Mudar o retorno exige recriar; `icon` continua saindo para o app anterior.
drop function public.my_badges();
drop function public.public_profile_badges(uuid);

create function public.my_badges()
returns table (award_id uuid, badge_id uuid, name text, description text, icon text, unit_name text, seq integer, awarded_at timestamptz, reason text, shown boolean)
language sql
stable
security definer
set search_path = ''
as $$
  select a.id, b.id, b.name, b.description, b.icon, u.name, a.seq, a.awarded_at, a.reason, a.shown
  from public.profile_badges as a
  join public.badges as b on b.id = a.badge_id
  join public.units as u on u.id = b.scope_unit_id
  where a.profile_id = (select auth.uid())
    and a.revoked_at is null
    and app.is_active_member()
  order by a.position nulls last, a.awarded_at desc, a.id
$$;

create function public.public_profile_badges(p_id uuid)
returns table (award_id uuid, badge_id uuid, name text, description text, icon text, unit_name text, seq integer, awarded_at timestamptz, reason text)
language sql
stable
security definer
set search_path = ''
as $$
  select a.id, b.id, b.name, b.description, b.icon, u.name, a.seq, a.awarded_at, a.reason
  from public.profile_badges as a
  join public.badges as b on b.id = a.badge_id
  join public.units as u on u.id = b.scope_unit_id
  where a.profile_id = p_id
    and a.revoked_at is null
    and a.shown
    and (select auth.uid()) is not null
    and app.is_active_member()
    and app.is_active_profile(p_id)
  order by a.position nulls last, a.awarded_at desc, a.id
$$;

comment on function public.my_badges() is 'As próprias medalhas ativas, com a escolha de mostrar, na ordem do perfil (#37).';
comment on function public.public_profile_badges(uuid) is
  'Medalhas que o perfil mostra a quem está ativo (#37): sem revogada, oculta, motivo de revogação nem autor.';

revoke execute on function public.my_badges(), public.public_profile_badges(uuid) from public, anon;
grant execute on function public.my_badges(), public.public_profile_badges(uuid) to authenticated;
