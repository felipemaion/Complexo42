-- Trilha da série inicial (#762, ADR 0029 §4 e §5). Tabelas presas ao vínculo de casa, sem leitura pela API: só funções.
--
-- 1. A pessoa na primeira série salva e entrega cada item; o líder (ou a Nacional) confirma ou devolve com motivo de lista.
-- 2. Prazo: um mês, mais três, do mais recente entre o aceite, o dia em que a trilha passou a valer para a casa e o
--    rebaixamento. Passado o prazo, a pessoa continua na D e ainda pode enviar.
-- 3. Análise, links e motivo do perfil antigo só existem enquanto há o que conferir: somem na confirmação, ao sair da D e
--    ao encerrar o vínculo. O entregue e não conferido sai 30 dias depois do prazo final ou do envio, o que vier por
--    último; o rascunho, no prazo final (ou 30 dias depois da última mudança, se for posterior a ele).
-- 4. Ler de outra pessoa vai ao audit_log, soma no mesmo limite de 60 pessoas por hora e aparece a quem foi visto.
--
-- Erros: C8103 o item não está num estado que aceite a ação.

create function app.series_trail_item_keys()
returns text[]
language sql
immutable
set search_path = ''
as $$
  select array['networks', 'old_profile', 'columns', 'analysis'];
$$;

create function app.series_columns()
returns text[]
language sql
immutable
set search_path = ''
as $$
  select array['politics_law', 'society_culture', 'technology', 'education_research', 'nature', 'health'];
$$;

create function app.series_profile_reasons()
returns text[]
language sql
immutable
set search_path = ''
as $$
  select array['has_audience', 'handle_taken', 'other'];
$$;

create function app.series_item_return_reasons()
returns text[]
language sql
immutable
set search_path = ''
as $$
  select array['photo_differs', 'handle_differs', 'link_broken', 'incomplete', 'other'];
$$;

-- Desde quando a trilha vale em cada casa.
create table public.series_trail_houses (
  house_key text primary key references public.houses (key) on delete cascade,
  active_since timestamptz not null default now()
);
insert into public.series_trail_houses (house_key)
select h.key from public.houses as h where h.key = any (app.series_houses());

create table public.series_trail_items (
  house_member_id uuid not null references public.house_members (id) on delete cascade,
  item text not null check (item = any (app.series_trail_item_keys())),
  status text not null default 'doing' check (status in ('doing', 'delivered', 'approved', 'returned')),
  return_reason text check (return_reason = any (app.series_item_return_reasons())),
  columns text[] check (columns <@ app.series_columns() and cardinality(columns) <= 3 and app.no_repeats(columns)),
  analysis_enc text check (app.is_encrypted_value(analysis_enc, 24000)),
  profile_reason text check (profile_reason = any (app.series_profile_reasons())),
  delivered_at timestamptz,
  confirmed_by uuid,
  confirmed_at timestamptz,
  updated_at timestamptz not null default now(),
  primary key (house_member_id, item),
  constraint series_trail_items_return_reason check ((status = 'returned') = (return_reason is not null))
);

create table public.series_trail_links (
  house_member_id uuid not null references public.house_members (id) on delete cascade,
  network text not null check (network = any (app.link_check_networks())),
  url_enc text not null check (app.is_encrypted_value(url_enc, 2048)),
  updated_at timestamptz not null default now(),
  primary key (house_member_id, network)
);

-- O vídeo da análise: um por pessoa, informado pelo líder na ficha dela.
create table public.series_trail_videos (
  house_member_id uuid primary key references public.house_members (id) on delete cascade,
  url text not null check (app.course_link_ok('video', url)),
  updated_by uuid,
  updated_at timestamptz not null default now()
);

comment on table public.series_trail_items is
  'Itens da trilha da série inicial (ADR 0029 §4). analysis_enc e profile_reason só existem enquanto há o que conferir.';

alter table public.series_trail_houses enable row level security;
alter table public.series_trail_items enable row level security;
alter table public.series_trail_links enable row level security;
alter table public.series_trail_videos enable row level security;
revoke all on public.series_trail_houses, public.series_trail_items, public.series_trail_links, public.series_trail_videos
  from public, anon, authenticated;

-- ---------------------------------------------------------------------------------------
-- Prazo, guarda e limpeza
-- ---------------------------------------------------------------------------------------
create function app.series_trail_start(p_house_member uuid)
returns timestamptz
language sql
stable
security definer
set search_path = ''
as $$
  select greatest(
    h.accepted_at,
    t.active_since,
    (select max(e.created_at) from public.series_events as e
     where e.house_member_id = h.id and e.to_level = (app.series_levels())[1]))
  from public.house_members as h
  join public.series_trail_houses as t on t.house_key = h.house_key
  where h.id = p_house_member;
$$;

-- Apaga o que é pessoal; estado e colunas ficam.
create function app.erase_series_trail(p_house_member uuid)
returns void
language sql
volatile
security definer
set search_path = ''
as $$
  delete from public.series_trail_links where house_member_id = p_house_member;
  update public.series_trail_items set analysis_enc = null, profile_reason = null
  where house_member_id = p_house_member and (analysis_enc is not null or profile_reason is not null);
$$;

-- Até quando o que é pessoal num item fica guardado sem conferência; nulo no confirmado e nas colunas, que não têm nada
-- pessoal a apagar. Os links seguem o item das redes.
create function app.series_item_keep_until(p_item public.series_trail_items)
returns timestamptz
language sql
stable
security definer
set search_path = ''
as $$
  select case
    when p_item.status = 'approved' or p_item.item = 'columns' then null
    when p_item.status = 'delivered' then greatest(d.final_at, p_item.delivered_at) + interval '30 days'
    when p_item.updated_at < d.final_at then d.final_at
    else p_item.updated_at + interval '30 days'
  end
  from (select app.series_trail_start(p_item.house_member_id) + interval '4 months' as final_at) as d;
$$;

-- Apaga o que venceu: na chamada diária do operador (OPERACAO.md), ao abrir ou salvar uma trilha e na exportação. A linha do item sai junto: assim a pessoa pode enviar de novo.
create function app.purge_series_trail()
returns void
language sql
volatile
security definer
set search_path = ''
as $$
  with expired as (
    delete from public.series_trail_items as i
    where app.series_item_keep_until(i) <= now()
    returning i.house_member_id, i.item
  )
  delete from public.series_trail_links as l
  using expired as e
  where e.item = 'networks' and l.house_member_id = e.house_member_id;
$$;

create function app.tg_series_trail_on_level()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if new.from_level = (app.series_levels())[1] then
    perform app.erase_series_trail(new.house_member_id);
  elsif new.to_level = (app.series_levels())[1] then
    -- Volta à D: a trilha recomeça vazia.
    delete from public.series_trail_links where house_member_id = new.house_member_id;
    delete from public.series_trail_items where house_member_id = new.house_member_id;
    delete from public.series_trail_videos where house_member_id = new.house_member_id;
  end if;
  return new;
end;
$$;
create trigger series_events_trail after insert on public.series_events
for each row execute function app.tg_series_trail_on_level();

create function app.tg_series_trail_on_leave()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if new.left_at is not null and old.left_at is null then
    perform app.erase_series_trail(new.id);
  end if;
  return new;
end;
$$;
create trigger house_members_series_trail after update of left_at on public.house_members
for each row execute function app.tg_series_trail_on_leave();

-- O vínculo de quem chama, se ele está na primeira série de uma casa com trilha.
create function app.my_series_trail_link()
returns uuid
language sql
stable
security definer
set search_path = ''
as $$
  select h.id
  from public.house_members as h
  join public.series_trail_houses as t on t.house_key = h.house_key
  where app.is_active_member()
    and h.profile_id = (select auth.uid()) and h.left_at is null and h.accepted_at is not null
    and app.series_of(h.id) = (app.series_levels())[1];
$$;

-- ---------------------------------------------------------------------------------------
-- A pessoa
-- ---------------------------------------------------------------------------------------
-- Salva um item e, com p_deliver, entrega. p_value: links {rede: cifrado}, lista de colunas, ou o texto (cifrado ou chave).
create function public.save_series_item(p_item text, p_value jsonb, p_deliver boolean default false)
returns void
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  link uuid := app.my_series_trail_link();
  current public.series_trail_items;
  chosen text[];
  entry record;
begin
  if link is null then
    raise exception 'sem trilha em andamento' using errcode = 'insufficient_privilege';
  end if;
  if p_item is null or not p_item = any (app.series_trail_item_keys()) or p_value is null then
    raise exception 'item inválido' using errcode = 'invalid_parameter_value';
  end if;
  perform app.purge_series_trail();
  perform pg_advisory_xact_lock(hashtextextended('series_trail:' || link::text, 0));
  select * into current from public.series_trail_items as i where i.house_member_id = link and i.item = p_item;
  if current.status in ('delivered', 'approved') then
    raise exception 'o item já foi entregue' using errcode = 'C8103';
  end if;

  insert into public.series_trail_items (house_member_id, item) values (link, p_item)
  on conflict (house_member_id, item) do update set updated_at = now();

  if p_item = 'networks' then
    if jsonb_typeof(p_value) <> 'object' then
      raise exception 'links inválidos' using errcode = 'invalid_parameter_value';
    end if;
    -- O formulário manda todas as redes: a que não veio foi apagada pela pessoa.
    delete from public.series_trail_links as l where l.house_member_id = link and not (p_value ? l.network);
    for entry in select key, value from jsonb_each_text(p_value) loop
      if not entry.key = any (app.link_check_networks()) or not coalesce(app.is_encrypted_value(entry.value, 2048), false) then
        raise exception 'link inválido' using errcode = 'invalid_parameter_value';
      end if;
      insert into public.series_trail_links (house_member_id, network, url_enc) values (link, entry.key, entry.value)
      on conflict (house_member_id, network) do update set url_enc = excluded.url_enc, updated_at = now();
    end loop;
    if p_deliver and (select count(*) from public.series_trail_links as l where l.house_member_id = link)
                     < cardinality(app.link_check_networks()) then
      raise exception 'faltam redes' using errcode = 'invalid_parameter_value';
    end if;
  elsif p_item = 'columns' then
    if jsonb_typeof(p_value) <> 'array' then
      raise exception 'colunas inválidas' using errcode = 'invalid_parameter_value';
    end if;
    chosen := array(select jsonb_array_elements_text(p_value));
    if not (chosen <@ app.series_columns()) or cardinality(chosen) > 3 or not app.no_repeats(chosen)
       or (p_deliver and cardinality(chosen) <> 3) then
      raise exception 'escolha três colunas' using errcode = 'invalid_parameter_value';
    end if;
    update public.series_trail_items set columns = chosen where house_member_id = link and item = p_item;
  elsif p_item = 'analysis' then
    if not coalesce(app.is_encrypted_value(p_value #>> '{}', 24000), false) then
      raise exception 'análise inválida' using errcode = 'invalid_parameter_value';
    end if;
    update public.series_trail_items set analysis_enc = p_value #>> '{}' where house_member_id = link and item = p_item;
  else
    if not coalesce((p_value #>> '{}') = any (app.series_profile_reasons()), false) then
      raise exception 'motivo inválido' using errcode = 'invalid_parameter_value';
    end if;
    update public.series_trail_items set profile_reason = p_value #>> '{}' where house_member_id = link and item = p_item;
  end if;

  if p_deliver then
    update public.series_trail_items set status = 'delivered', delivered_at = now(), return_reason = null
    where house_member_id = link and item = p_item;
  end if;
end;
$$;

-- A própria trilha: nulo fora dela. `keep_until` diz quando a etapa não conferida é apagada.
create function public.my_series_trail()
returns jsonb
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  link uuid := app.my_series_trail_link();
  started timestamptz;
begin
  if link is null then
    return null;
  end if;
  perform app.purge_series_trail();
  started := app.series_trail_start(link);
  return jsonb_build_object(
    'due_at', started + interval '1 month',
    'final_at', started + interval '4 months',
    'items', coalesce((
      select jsonb_agg(jsonb_build_object('item', i.item, 'status', i.status, 'return_reason', i.return_reason,
                                          'columns', i.columns, 'analysis_enc', i.analysis_enc, 'profile_reason', i.profile_reason,
                                          'keep_until', app.series_item_keep_until(i))
                       order by array_position(app.series_trail_item_keys(), i.item))
      from public.series_trail_items as i where i.house_member_id = link), '[]'::jsonb),
    'links', coalesce((
      select jsonb_agg(jsonb_build_object('network', l.network, 'url_enc', l.url_enc)
                       order by array_position(app.link_check_networks(), l.network))
      from public.series_trail_links as l where l.house_member_id = link), '[]'::jsonb),
    'video_url', (select v.url from public.series_trail_videos as v where v.house_member_id = link));
end;
$$;

-- ---------------------------------------------------------------------------------------
-- Quem confirma
-- ---------------------------------------------------------------------------------------
create function public.series_trail_for(p_person uuid)
returns jsonb
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  caller uuid := (select auth.uid());
  link uuid;
  started timestamptz;
  max_people_per_hour constant integer := 60;
begin
  if not coalesce(app.can_manage_series(p_person), false) then
    raise exception 'sem permissão para ver esta trilha' using errcode = 'insufficient_privilege';
  end if;
  select h.id into link
  from public.house_members as h
  join public.series_trail_houses as t on t.house_key = h.house_key
  where h.profile_id = p_person and h.left_at is null and h.accepted_at is not null;
  if link is null then
    return null;
  end if;
  perform app.purge_series_trail();

  if exists (select 1 from public.series_trail_links as l where l.house_member_id = link)
     or exists (select 1 from public.series_trail_items as i where i.house_member_id = link and i.analysis_enc is not null) then
    perform pg_advisory_xact_lock(hashtextextended('view_contact:' || caller::text, 0));
    if not exists (
      select 1 from public.audit_log as a
      where a.actor_id = caller and a.event in ('contact_viewed', 'activity_links_viewed', 'series_trail_viewed')
        and a.target_id = p_person and a.created_at > now() - interval '1 hour'
    ) and (
      select count(distinct a.target_id) from public.audit_log as a
      where a.actor_id = caller and a.event in ('contact_viewed', 'activity_links_viewed', 'series_trail_viewed')
        and a.created_at > now() - interval '1 hour'
    ) >= max_people_per_hour then
      raise exception 'limite de pessoas vistas por hora atingido' using errcode = 'program_limit_exceeded';
    end if;
    if not exists (
      select 1 from public.audit_log as a
      where a.actor_id = caller and a.event = 'series_trail_viewed' and a.target_id = p_person
        and a.created_at > now() - interval '10 minutes') then
      insert into public.audit_log (actor_id, event, target_id) values (caller, 'series_trail_viewed', p_person);
    end if;
  end if;

  started := app.series_trail_start(link);
  return jsonb_build_object(
    'due_at', started + interval '1 month',
    'final_at', started + interval '4 months',
    'items', coalesce((
      select jsonb_agg(jsonb_build_object('item', i.item, 'status', i.status, 'return_reason', i.return_reason,
                                          'columns', i.columns, 'analysis_enc', i.analysis_enc, 'profile_reason', i.profile_reason,
                                          'keep_until', app.series_item_keep_until(i))
                       order by array_position(app.series_trail_item_keys(), i.item))
      from public.series_trail_items as i where i.house_member_id = link), '[]'::jsonb),
    'links', coalesce((
      select jsonb_agg(jsonb_build_object('network', l.network, 'url_enc', l.url_enc)
                       order by array_position(app.link_check_networks(), l.network))
      from public.series_trail_links as l where l.house_member_id = link), '[]'::jsonb),
    'video_url', (select v.url from public.series_trail_videos as v where v.house_member_id = link));
end;
$$;

-- Confirmar (p_reason nulo) ou devolver um item entregue.
create function public.review_series_item(p_person uuid, p_item text, p_reason text default null)
returns void
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  link uuid;
begin
  if not coalesce(app.can_manage_series(p_person), false) then
    raise exception 'sem permissão' using errcode = 'insufficient_privilege';
  end if;
  if p_reason is not null and not p_reason = any (app.series_item_return_reasons()) then
    raise exception 'motivo inválido' using errcode = 'invalid_parameter_value';
  end if;
  select h.id into link from public.house_members as h
  where h.profile_id = p_person and h.left_at is null and h.accepted_at is not null;

  update public.series_trail_items as i
  set status = case when p_reason is null then 'approved' else 'returned' end,
      return_reason = p_reason,
      confirmed_by = case when p_reason is null then (select auth.uid()) end,
      confirmed_at = case when p_reason is null then now() end,
      analysis_enc = case when p_reason is null then null else i.analysis_enc end,
      profile_reason = case when p_reason is null then null else i.profile_reason end,
      updated_at = now()
  where i.house_member_id = link and i.item = p_item and i.status = 'delivered';
  if not found then
    raise exception 'não há entrega deste item' using errcode = 'C8103';
  end if;
  if p_reason is null and p_item = 'networks' then
    delete from public.series_trail_links where house_member_id = link;
  end if;
end;
$$;

-- O vídeo da análise da pessoa; nulo apaga.
create function public.set_series_video(p_person uuid, p_url text)
returns void
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  link uuid;
begin
  if not coalesce(app.can_manage_series(p_person), false) then
    raise exception 'sem permissão' using errcode = 'insufficient_privilege';
  end if;
  select h.id into link
  from public.house_members as h
  join public.series_trail_houses as t on t.house_key = h.house_key
  where h.profile_id = p_person and h.left_at is null and h.accepted_at is not null
    and app.series_of(h.id) = (app.series_levels())[1];
  if link is null then
    raise exception 'a pessoa não está na trilha' using errcode = 'C8103';
  end if;
  if p_url is null then
    delete from public.series_trail_videos where house_member_id = link;
    return;
  end if;
  if not coalesce(app.course_link_ok('video', p_url), false) then
    raise exception 'vídeo inválido' using errcode = 'invalid_parameter_value';
  end if;
  insert into public.series_trail_videos (house_member_id, url, updated_by)
  values (link, p_url, (select auth.uid()))
  on conflict (house_member_id) do update set url = excluded.url, updated_by = excluded.updated_by, updated_at = now();
end;
$$;

-- D para C pede a trilha confirmada (ADR 0029 §2). O perfil antigo é opcional.
create function app.tg_series_trail_done()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if new.reason = 'trail_done'
     and exists (select 1 from public.house_members as h join public.series_trail_houses as t on t.house_key = h.house_key
                 where h.id = new.house_member_id)
     and ((select count(*) from public.series_trail_items as i
           where i.house_member_id = new.house_member_id and i.status = 'approved' and i.item <> 'old_profile') < 3
          or exists (select 1 from public.series_trail_items as i
                     where i.house_member_id = new.house_member_id and i.status <> 'approved'
                       -- O rascunho da etapa opcional não segura ninguém.
                       and not (i.item = 'old_profile' and i.status = 'doing'))) then
    raise exception 'a trilha não está toda confirmada' using errcode = 'invalid_parameter_value';
  end if;
  return new;
end;
$$;
create trigger series_events_trail_done before insert on public.series_events
for each row execute function app.tg_series_trail_done();

revoke execute on function app.series_trail_item_keys(), app.series_columns(), app.series_profile_reasons(),
  app.series_item_return_reasons(), app.tg_series_trail_on_level(), app.tg_series_trail_on_leave(), app.tg_series_trail_done()
  from public, anon, authenticated;
revoke execute on function app.series_trail_start(uuid), app.erase_series_trail(uuid),
  app.series_item_keep_until(public.series_trail_items), app.purge_series_trail(),
  app.my_series_trail_link() from public, anon, authenticated;
revoke execute on function public.save_series_item(text, jsonb, boolean), public.my_series_trail(), public.series_trail_for(uuid),
  public.review_series_item(uuid, text, text), public.set_series_video(uuid, text) from public, anon;
grant execute on function public.save_series_item(text, jsonb, boolean), public.my_series_trail(), public.series_trail_for(uuid),
  public.review_series_item(uuid, text, text), public.set_series_video(uuid, text) to authenticated;

-- ---------------------------------------------------------------------------------------
-- audit_log: o evento da leitura; o limite e "quem viu" passam a contá-lo (versões anteriores: links das redes e séries)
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
  'registration_released',
  -- #605: mudança de série.
  'series_changed',
  -- #762: leitura da trilha de outra pessoa.
  'series_trail_viewed'
));

create or replace function public.view_contact(p_target uuid, p_kind text)
returns text
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  caller uuid := (select auth.uid());
  max_people_per_hour constant integer := 60;
  result text;
begin
  if caller is null then
    raise exception 'sessão obrigatória' using errcode = 'insufficient_privilege';
  end if;
  if p_kind is null or p_kind not in ('whatsapp', 'social', 'email') then
    raise exception 'tipo de contato inválido' using errcode = 'invalid_parameter_value';
  end if;
  if p_target is null or not app.can_view_contact(p_target, p_kind) then
    raise exception 'sem permissão para ver este contato' using errcode = 'insufficient_privilege';
  end if;

  if p_target <> caller then
    perform pg_advisory_xact_lock(hashtextextended('view_contact:' || caller::text, 0));
    if not exists (
      select 1 from public.audit_log as a
      where a.actor_id = caller
        and a.event in ('contact_viewed', 'activity_links_viewed', 'series_trail_viewed')
        and a.target_id = p_target
        and a.created_at > now() - interval '1 hour'
    ) and (
      select count(distinct a.target_id) from public.audit_log as a
      where a.actor_id = caller
        and a.event in ('contact_viewed', 'activity_links_viewed', 'series_trail_viewed')
        and a.created_at > now() - interval '1 hour'
    ) >= max_people_per_hour then
      raise exception 'limite de contatos vistos por hora atingido'
        using errcode = 'program_limit_exceeded';
    end if;
  end if;

  if p_kind = 'whatsapp' then
    select c.whatsapp_enc into result from public.profile_contacts as c where c.profile_id = p_target;
  elsif p_kind = 'social' then
    select c.social_links_enc into result from public.profile_contacts as c where c.profile_id = p_target;
  else
    select u.email::text into result from auth.users as u where u.id = p_target;
  end if;

  if result is not null
     and p_target <> caller
     and not exists (
       select 1 from public.audit_log as a
       where a.actor_id = caller
         and a.event = 'contact_viewed'
         and a.target_id = p_target
         and a.reason = p_kind
         and a.created_at > now() - interval '10 minutes'
     ) then
    insert into public.audit_log (actor_id, event, target_id, reason)
    values (caller, 'contact_viewed', p_target, p_kind);
  end if;
  return result;
end;
$$;

create or replace function public.list_contact_views()
returns table (viewer_id uuid, viewer_name_enc text, kind text, viewed_at timestamptz)
language sql
stable
security definer
set search_path = ''
as $$
  select a.actor_id, p.display_name_enc, case a.event when 'activity_links_viewed' then 'activity_links' when 'series_trail_viewed' then 'series_trail' else a.reason end,
    a.created_at
  from public.audit_log as a
  left join public.profiles as p on p.id = a.actor_id
  where a.target_id = (select auth.uid())
    and a.event in ('contact_viewed', 'activity_links_viewed', 'series_trail_viewed')
  order by a.created_at desc, a.id desc
  limit 200;
$$;

create or replace function public.activity_response_links_for(p_activity uuid, p_person uuid)
returns table (network text, url_enc text)
language plpgsql
security definer
set search_path = ''
as $$
#variable_conflict use_column
declare
  caller uuid := (select auth.uid());
  activity public.activities;
  max_people_per_hour constant integer := 60;
begin
  select * into activity from public.activities as a where a.id = p_activity;
  if caller is null or activity.id is null or p_person is null
     or (p_person <> caller and not coalesce(app.can_approve_response(activity.unit_id, activity.house_key, p_person), false)) then
    raise exception 'sem permissão para ver estes links' using errcode = 'insufficient_privilege';
  end if;
  if p_person <> caller then
    perform pg_advisory_xact_lock(hashtextextended('view_contact:' || caller::text, 0));
    if not exists (
      select 1 from public.audit_log as a
      where a.actor_id = caller and a.event in ('contact_viewed', 'activity_links_viewed', 'series_trail_viewed') and a.target_id = p_person
        and a.created_at > now() - interval '1 hour'
    ) and (
      select count(distinct a.target_id) from public.audit_log as a
      where a.actor_id = caller and a.event in ('contact_viewed', 'activity_links_viewed', 'series_trail_viewed')
        and a.created_at > now() - interval '1 hour'
    ) >= max_people_per_hour then
      raise exception 'limite de pessoas vistas por hora atingido' using errcode = 'program_limit_exceeded';
    end if;
    if exists (select 1 from public.activity_response_links as l where l.activity_id = p_activity and l.profile_id = p_person)
       and not exists (
         select 1 from public.audit_log as a
         where a.actor_id = caller and a.event = 'activity_links_viewed' and a.target_id = p_person
           and a.activity_id = p_activity and a.created_at > now() - interval '10 minutes') then
      insert into public.audit_log (actor_id, event, target_id, activity_id) values (caller, 'activity_links_viewed', p_person, p_activity);
    end if;
  end if;
  return query
    select l.network, l.url_enc from public.activity_response_links as l
    where l.activity_id = p_activity and l.profile_id = p_person
    order by array_position(app.link_check_networks(), l.network);
end;
$$;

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
        -- Série (ADR 0029 §3): a própria pessoa e quem pode mudar. Monitor e gestor de estado ou região, não.
        or (event in ('series_changed', 'series_trail_viewed') and (target = (select auth.uid()) or app.can_manage_series(target)))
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
                            'reported_conversation_opened', 'message_report_resolved', 'series_changed',
                            'series_trail_viewed')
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

  -- O que venceu na trilha da série sai antes da cópia.
  perform app.purge_series_trail();
  -- O pedido de remanejamento vencido entra como expirado.
  perform app.settle_relocation_requests();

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
    -- Pedidos de remanejamento (#753) já encerrados: origem, destino, motivo, situação e datas.
    'relocation_requests', coalesce((
      select jsonb_agg(jsonb_build_object('from_unit', fu.name, 'to_unit', tu.name, 'reason', r.reason, 'reason_note', r.reason_note, 'status', r.status,
                                          'created_at', r.created_at, 'closed_at', r.closed_at) order by r.created_at, r.id)
      from public.relocation_requests as r
      join public.units as fu on fu.id = r.from_unit_id
      join public.units as tu on tu.id = r.to_unit_id
      where r.profile_id = caller and r.status <> 'pending'
    ), '[]'::jsonb),
    -- Séries (ADR 0029 §5): de, para, motivo e data, sem quem decidiu.
    'series', coalesce((
      select jsonb_agg(jsonb_build_object('house_key', h.house_key, 'from_level', e.from_level, 'to_level', e.to_level,
                                          'reason', e.reason, 'created_at', e.created_at) order by e.id)
      from public.series_events as e
      join public.house_members as h on h.id = e.house_member_id
      where h.profile_id = caller
    ), '[]'::jsonb),
    -- Trilha da série inicial (ADR 0029 §5): o que ainda não foi apagado; o servidor decifra.
    'series_trail', coalesce((
      select jsonb_agg(jsonb_build_object('item', i.item, 'status', i.status, 'columns', i.columns, 'analysis_enc', i.analysis_enc,
          'profile_reason', i.profile_reason, 'return_reason', i.return_reason, 'delivered_at', i.delivered_at,
          'confirmed_at', i.confirmed_at) order by h.joined_at, i.item)
      from public.series_trail_items as i
      join public.house_members as h on h.id = i.house_member_id
      where h.profile_id = caller
    ), '[]'::jsonb),
    'series_trail_links', coalesce((
      select jsonb_agg(jsonb_build_object('network', l.network, 'url_enc', l.url_enc, 'updated_at', l.updated_at) order by l.network)
      from public.series_trail_links as l
      join public.house_members as h on h.id = l.house_member_id
      where h.profile_id = caller
    ), '[]'::jsonb),
    'series_trail_videos', coalesce((
      select jsonb_agg(jsonb_build_object('url', v.url, 'updated_at', v.updated_at) order by h.joined_at)
      from public.series_trail_videos as v
      join public.house_members as h on h.id = v.house_member_id
      where h.profile_id = caller
    ), '[]'::jsonb),
    -- Pontos (#32): os próprios lançamentos, sem quem aprovou nem quem corrigiu.
    'points', coalesce((
      select jsonb_agg(jsonb_build_object('points', l.points, 'reason', l.reason, 'elective', l.elective, 'house_key', l.house_key,
        'title', coalesce(a.title, t.title), 'adjustment_reason', l.adjustment_reason, 'created_at', l.created_at) order by l.id)
      from public.points_ledger as l
      left join public.activities as a on a.id = l.activity_id
      left join public.team_tasks as t on t.id = l.team_task_id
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
        -- Os do pedido de remanejamento vão em `relocation_requests`, só depois de encerrado (#753).
        and a.event not like 'relocation\_request%'
    ), '[]'::jsonb),
    'contact_views', coalesce((
      select jsonb_agg(jsonb_build_object(
        'viewer_id', a.actor_id,
        'viewer_name_enc', p.display_name_enc,
        'kind', case a.event when 'activity_links_viewed' then 'activity_links' when 'series_trail_viewed' then 'series_trail' else a.reason end,
        'viewed_at', a.created_at
      ) order by a.created_at, a.id)
      from public.audit_log as a
      left join public.profiles as p on p.id = a.actor_id
      where a.target_id = caller
        and a.event in ('contact_viewed', 'activity_links_viewed', 'series_trail_viewed')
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
        'status', k.status, 'points', k.points, 'created_at', k.created_at, 'delivered_at', k.delivered_at, 'approved_at', k.approved_at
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
