-- Mensagens diretas (ADR 0023), parte 1: tabelas, RLS por participante, envio, lida, apagar, bloqueio, busca de
-- destinatário, limites, prazo e expurgo. A denúncia e a coordenação estão na migration seguinte.
-- O texto chega cifrado pelo servidor do app (ADR 0003, AAD `messages.body_enc.<id>`): o banco nunca vê o claro.
-- Ninguém grava pela API: só as funções `security definer`.

-- ---------------------------------------------------------------------------------------
-- 1. Tabelas
-- ---------------------------------------------------------------------------------------
create table public.conversations (
  id uuid primary key default gen_random_uuid(),
  started_by uuid references public.profiles (id) on delete set null,
  created_at timestamptz not null default now()
);
create index conversations_started_by_idx on public.conversations (started_by, created_at);

-- O item da caixa de entrada de cada um. A linha do outro não é legível: nada dela revela bloqueio nem apagamento.
create table public.conversation_participants (
  conversation_id uuid not null references public.conversations (id) on delete cascade,
  profile_id uuid not null references public.profiles (id) on delete cascade,
  peer_id uuid references public.profiles (id) on delete set null,
  last_message_at timestamptz not null default now(),
  primary key (conversation_id, profile_id)
);
create index conversation_participants_inbox_idx
  on public.conversation_participants (profile_id, last_message_at desc, conversation_id desc);
create index conversation_participants_peer_idx on public.conversation_participants (peer_id);

create table public.messages (
  id uuid primary key,
  conversation_id uuid not null references public.conversations (id) on delete cascade,
  sender_id uuid references public.profiles (id) on delete set null,
  -- Nulo depois de apagada. 6000 = 1000 caracteres de 4 bytes em base64, com folga.
  body_enc text check (body_enc is null or app.is_encrypted_value(body_enc, 6000)),
  created_at timestamptz not null default now(),
  read_at timestamptz,
  erased_at timestamptz
);
create index messages_conversation_idx on public.messages (conversation_id, created_at desc, id desc);
create index messages_sender_idx on public.messages (sender_id, created_at);
create index messages_expiry_idx on public.messages (created_at);
create index messages_unread_idx on public.messages (conversation_id) where read_at is null;

-- O texto "apagado para os dois", escondido por 7 dias (ou enquanto houver denúncia aberta). Sem leitura direta.
create table public.message_retained (
  message_id uuid primary key references public.messages (id) on delete cascade,
  body_enc text not null check (app.is_encrypted_value(body_enc, 6000)),
  retained_at timestamptz not null default now()
);

-- O que é de um lado: apagado da própria caixa (`deleted`) ou escondido por bloqueio (`blocked`).
create table public.message_hidden (
  message_id uuid not null references public.messages (id) on delete cascade,
  profile_id uuid not null references public.profiles (id) on delete cascade,
  reason text not null check (reason in ('deleted', 'blocked')),
  primary key (message_id, profile_id)
);
create index message_hidden_profile_idx on public.message_hidden (profile_id);

create table public.message_blocks (
  blocker_id uuid not null references public.profiles (id) on delete cascade,
  blocked_id uuid not null references public.profiles (id) on delete cascade,
  created_at timestamptz not null default now(),
  primary key (blocker_id, blocked_id),
  check (blocker_id <> blocked_id)
);
create index message_blocks_blocked_idx on public.message_blocks (blocked_id);

-- Denúncias (as funções vêm na migration seguinte). `message_id` nulo = denúncia da conversa até aquele momento.
create table public.message_reports (
  id uuid primary key default gen_random_uuid(),
  conversation_id uuid not null references public.conversations (id) on delete cascade,
  message_id uuid references public.messages (id) on delete set null,
  reporter_id uuid references public.profiles (id) on delete set null,
  reported_id uuid references public.profiles (id) on delete set null,
  problem_report_id uuid references public.problem_reports (id) on delete set null,
  reason text check (reason in ('harassment', 'threat', 'spam', 'other')),
  status text not null default 'open' check (status in ('open', 'resolved', 'expired')),
  created_at timestamptz not null default now(),
  resolved_at timestamptz,
  resolved_by uuid references public.profiles (id) on delete set null
);
create index message_reports_conversation_idx on public.message_reports (conversation_id, status, created_at);
create index message_reports_message_idx on public.message_reports (message_id);
create index message_reports_reporter_idx on public.message_reports (reporter_id);
create index message_reports_reported_idx on public.message_reports (reported_id);
create index message_reports_problem_idx on public.message_reports (problem_report_id);
create index message_reports_resolved_by_idx on public.message_reports (resolved_by);

-- Buscas de destinatário, só para o limite por pessoa.
create table app.message_search_attempts (
  profile_id uuid not null references public.profiles (id) on delete cascade,
  created_at timestamptz not null default now()
);
create index message_search_attempts_idx on app.message_search_attempts (profile_id, created_at);
alter table app.message_search_attempts enable row level security;
revoke all on app.message_search_attempts from public, anon, authenticated;

-- ---------------------------------------------------------------------------------------
-- 2. Prazo
-- ---------------------------------------------------------------------------------------
-- O mesmo número de `messages.retentionDays` (config/instance.ts); um teste confere os dois.
create function app.message_retention_days()
returns integer
language sql
immutable
set search_path = ''
as $$ select 180 $$;

create function app.message_cutoff()
returns timestamptz
language sql
stable
set search_path = ''
as $$ select now() - make_interval(days => app.message_retention_days()) $$;

-- A trava: até as telas e o termo (parte 2), enviar, buscar destinatário e bloquear respondem "indisponível" e não
-- gravam nada. Ligar é uma migration que redefine esta função.
create function app.messages_enabled()
returns boolean
language sql
stable
set search_path = ''
as $$ select false $$;

revoke execute on function app.messages_enabled() from public, anon, authenticated;
revoke execute on function app.message_retention_days(), app.message_cutoff() from public, anon;
grant execute on function app.message_retention_days(), app.message_cutoff() to authenticated;

-- ---------------------------------------------------------------------------------------
-- 3. RLS: só leitura, e só do que é de quem lê
-- ---------------------------------------------------------------------------------------
alter table public.conversations enable row level security;
alter table public.conversation_participants enable row level security;
alter table public.messages enable row level security;
alter table public.message_retained enable row level security;
alter table public.message_hidden enable row level security;
alter table public.message_blocks enable row level security;
alter table public.message_reports enable row level security;

revoke all on public.conversations, public.conversation_participants, public.messages, public.message_retained,
  public.message_hidden, public.message_blocks, public.message_reports from anon, authenticated;
grant select on public.conversations, public.conversation_participants, public.messages, public.message_hidden,
  public.message_blocks to authenticated;

create policy conversation_participants_select_own on public.conversation_participants for select to authenticated
  using (profile_id = (select auth.uid()) and (select app.is_active_member()));
create policy conversations_select_participant on public.conversations for select to authenticated
  using ((select app.is_active_member())
    and id in (select p.conversation_id from public.conversation_participants as p where p.profile_id = (select auth.uid())));
create policy message_hidden_select_own on public.message_hidden for select to authenticated
  using (profile_id = (select auth.uid()) and (select app.is_active_member()));
create policy message_blocks_select_own on public.message_blocks for select to authenticated
  using (blocker_id = (select auth.uid()) and (select app.is_active_member()));
create policy messages_select_participant on public.messages for select to authenticated
  using ((select app.is_active_member())
    and conversation_id in (select p.conversation_id from public.conversation_participants as p
                            where p.profile_id = (select auth.uid()))
    and created_at > (select app.message_cutoff())
    and not exists (select 1 from public.message_hidden as h
                    where h.message_id = messages.id and h.profile_id = (select auth.uid())));

-- ---------------------------------------------------------------------------------------
-- 4. Apoio (internas)
-- ---------------------------------------------------------------------------------------
-- A mensagem, se quem chama a vê (mesma regra da política); senão, linha vazia.
create function app.visible_message(p_message uuid)
returns public.messages
language sql
stable
security definer
set search_path = ''
as $$
  select m.*
  from public.messages as m
  join public.conversation_participants as p on p.conversation_id = m.conversation_id and p.profile_id = (select auth.uid())
  where m.id = p_message and m.created_at > app.message_cutoff()
    and not exists (select 1 from public.message_hidden as h where h.message_id = m.id and h.profile_id = (select auth.uid()));
$$;

-- Uma denúncia aberta, dentro do teto de 180 dias, segura o texto das mensagens anteriores a ela.
create function app.message_held(p_conversation uuid, p_created timestamptz)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (
    select 1 from public.message_reports as r
    where r.conversation_id = p_conversation and r.status = 'open'
      and r.created_at > now() - interval '180 days' and r.created_at >= p_created
  );
$$;

-- Apaga do banco o texto que ninguém mais vê: todos os participantes apagaram. Escondida por bloqueio não conta como
-- apagada (senão quem assedia apagaria a própria prova), e a denúncia aberta segura.
create function app.erase_unreachable_messages(p_conversation uuid default null)
returns void
language sql
security definer
set search_path = ''
as $$
  update public.messages as m
  set body_enc = null, erased_at = coalesce(m.erased_at, now())
  where m.body_enc is not null
    and (p_conversation is null or m.conversation_id = p_conversation)
    and not exists (select 1 from public.message_hidden as h where h.message_id = m.id and h.reason = 'blocked')
    and not exists (
      select 1 from public.conversation_participants as p
      where p.conversation_id = m.conversation_id
        and not exists (select 1 from public.message_hidden as h
                        where h.message_id = m.id and h.profile_id = p.profile_id and h.reason = 'deleted'))
    and not app.message_held(m.conversation_id, m.created_at);
$$;

-- O expurgo. Sem argumento: tudo (a chamada diária do cron). Com `p_batch`: um lote pequeno de vencidas, sem esperar
-- trava de ninguém (o envio chama). Os metadados não sobrevivem às mensagens.
create function app.purge_expired_messages(p_batch integer default null)
returns integer
language plpgsql
security definer
set search_path = ''
as $$
declare
  cutoff constant timestamptz := app.message_cutoff();
  touched uuid[];
  removed integer;
begin
  if p_batch is null then
    update public.message_reports set status = 'expired', resolved_at = now()
    where status = 'open' and created_at <= now() - interval '180 days';
  end if;

  with doomed as (
    select m.id from public.messages as m
    where m.created_at <= cutoff and not app.message_held(m.conversation_id, m.created_at)
    order by m.created_at
    limit p_batch
    for update skip locked
  ), gone as (
    delete from public.messages as m using doomed as d where m.id = d.id returning m.conversation_id
  )
  select count(*), array_agg(distinct g.conversation_id) into removed, touched from gone as g;

  if p_batch is null then
    delete from public.message_retained as k using public.messages as m
    where m.id = k.message_id and k.retained_at <= now() - interval '7 days'
      and not app.message_held(m.conversation_id, m.created_at);
    perform app.erase_unreachable_messages();
  end if;

  delete from public.conversation_participants as p
  where (p_batch is null or p.conversation_id = any (touched))
    and not exists (
      select 1 from public.messages as m
      where m.conversation_id = p.conversation_id and m.created_at > cutoff
        and not exists (select 1 from public.message_hidden as h where h.message_id = m.id and h.profile_id = p.profile_id));
  update public.conversation_participants as p
  set last_message_at = x.newest
  from (
    select q.conversation_id, q.profile_id, max(m.created_at) as newest
    from public.conversation_participants as q
    join public.messages as m on m.conversation_id = q.conversation_id and m.created_at > cutoff
    where (p_batch is null or q.conversation_id = any (touched))
      and not exists (select 1 from public.message_hidden as h where h.message_id = m.id and h.profile_id = q.profile_id)
    group by q.conversation_id, q.profile_id
  ) as x
  where p.conversation_id = x.conversation_id and p.profile_id = x.profile_id and p.last_message_at <> x.newest;

  if p_batch is null then
    delete from public.message_reports where status <> 'open' and resolved_at <= now() - interval '180 days';
  end if;

  -- A conversa some quando não sobra mensagem, ou quando não sobra autor nem texto (as duas contas excluídas). Excluí-la
  -- leva em cascata o guardado e as denúncias: enquanto houver denúncia (aberta, ou fechada nos 180 dias dela) ou texto
  -- nos 7 dias, ela fica.
  delete from public.conversations as c
  where (p_batch is null or c.id = any (touched))
    and not exists (select 1 from public.messages as m
                    where m.conversation_id = c.id and (m.sender_id is not null or m.body_enc is not null))
    and not exists (select 1 from public.message_reports as r where r.conversation_id = c.id)
    and not exists (select 1 from public.messages as m join public.message_retained as k on k.message_id = m.id
                    where m.conversation_id = c.id and k.retained_at > now() - interval '7 days');
  return removed;
end;
$$;

revoke execute on function app.visible_message(uuid), app.message_held(uuid, timestamptz),
  app.erase_unreachable_messages(uuid), app.purge_expired_messages(integer) from public, anon, authenticated;

-- ---------------------------------------------------------------------------------------
-- 5. Envio, leitura, apagar e bloqueio
-- ---------------------------------------------------------------------------------------
-- A resposta é a mesma para destinatário disponível, inativo ou que bloqueou quem envia.
create function public.send_message(p_to uuid, p_message_id uuid, p_body_enc text)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  caller uuid := (select auth.uid());
  conversation uuid;
  blocked boolean;
  sent integer;
  oldest timestamptz;
  per_hour integer;
  per_day integer;
  oldest_hour timestamptz;
  oldest_day timestamptz;
begin
  if not app.messages_enabled() then
    raise exception 'message_unavailable' using errcode = 'PT422';
  end if;
  if not app.is_active_member() then
    raise exception 'sem permissão' using errcode = 'insufficient_privilege';
  end if;
  if p_to is null or p_to = caller or not exists (select 1 from public.profiles as p where p.id = p_to) then
    raise exception 'message_unavailable' using errcode = 'PT422';
  end if;
  if p_message_id is null or p_body_enc is null or not app.is_encrypted_value(p_body_enc, 6000) then
    raise exception 'mensagem inválida' using errcode = 'invalid_parameter_value';
  end if;
  if exists (select 1 from public.message_blocks as b where b.blocker_id = caller and b.blocked_id = p_to) then
    raise exception 'unblock_first' using errcode = 'PT409';
  end if;

  perform pg_advisory_xact_lock(hashtextextended('send_message:' || caller::text, 0));
  perform pg_advisory_xact_lock(hashtextextended('conversation:' || least(caller, p_to)::text || greatest(caller, p_to)::text, 0));

  select count(*), min(m.created_at) into sent, oldest from public.messages as m
  where m.sender_id = caller and m.created_at > now() - interval '1 hour';
  if sent >= 60 then
    raise exception 'limite de mensagens por hora atingido' using errcode = 'program_limit_exceeded',
      detail = greatest(1, ceil(extract(epoch from (oldest + interval '1 hour' - now())) / 60))::integer::text;
  end if;

  select p.conversation_id into conversation from public.conversation_participants as p
  where (p.profile_id = caller and p.peer_id = p_to) or (p.profile_id = p_to and p.peer_id = caller)
  limit 1;

  if conversation is null then
    select count(*) filter (where c.created_at > now() - interval '1 hour'),
           min(c.created_at) filter (where c.created_at > now() - interval '1 hour'),
           count(*), min(c.created_at)
      into per_hour, oldest_hour, per_day, oldest_day
    from public.conversations as c
    where c.started_by = caller and c.created_at > now() - interval '1 day';
    if per_day >= 30 then
      raise exception 'limite de conversas novas por dia atingido' using errcode = 'program_limit_exceeded',
        detail = greatest(1, ceil(extract(epoch from (oldest_day + interval '1 day' - now())) / 60))::integer::text;
    end if;
    if per_hour >= 10 then
      raise exception 'limite de conversas novas por hora atingido' using errcode = 'program_limit_exceeded',
        detail = greatest(1, ceil(extract(epoch from (oldest_hour + interval '1 hour' - now())) / 60))::integer::text;
    end if;
    insert into public.conversations (started_by) values (caller) returning id into conversation;
  end if;

  blocked := exists (select 1 from public.message_blocks as b where b.blocker_id = p_to and b.blocked_id = caller);

  insert into public.conversation_participants (conversation_id, profile_id, peer_id) values (conversation, caller, p_to)
  on conflict (conversation_id, profile_id) do update set last_message_at = now();
  -- Quem bloqueou não ganha a linha nem vê a caixa mudar.
  if not blocked then
    insert into public.conversation_participants (conversation_id, profile_id, peer_id) values (conversation, p_to, caller)
    on conflict (conversation_id, profile_id) do update set last_message_at = now();
  end if;

  insert into public.messages (id, conversation_id, sender_id, body_enc) values (p_message_id, conversation, caller, p_body_enc);
  if blocked then
    insert into public.message_hidden (message_id, profile_id, reason) values (p_message_id, p_to, 'blocked');
  end if;

  perform app.purge_expired_messages(50);
  return conversation;
end;
$$;

-- "Lida": só o que a pessoa vê, até o momento que a tela mostrou.
create function public.mark_conversation_read(p_conversation uuid, p_until timestamptz default null)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  caller uuid := (select auth.uid());
begin
  if not app.is_active_member() or not exists (
    select 1 from public.conversation_participants as p where p.conversation_id = p_conversation and p.profile_id = caller
  ) then
    raise exception 'message_unavailable' using errcode = 'PT422';
  end if;
  update public.messages as m set read_at = now()
  where m.conversation_id = p_conversation and m.sender_id is distinct from caller and m.read_at is null
    and m.created_at <= least(coalesce(p_until, now()), now()) and m.created_at > app.message_cutoff()
    and not exists (select 1 from public.message_hidden as h where h.message_id = m.id and h.profile_id = caller);
end;
$$;

create function public.delete_message_for_me(p_message uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  target public.messages := app.visible_message(p_message);
begin
  if target.id is null or not app.is_active_member() then
    raise exception 'message_unavailable' using errcode = 'PT422';
  end if;
  insert into public.message_hidden (message_id, profile_id, reason) values (target.id, (select auth.uid()), 'deleted')
  on conflict do nothing;
  perform app.erase_unreachable_messages(target.conversation_id);
end;
$$;

create function public.delete_conversation_for_me(p_conversation uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  caller uuid := (select auth.uid());
begin
  if not app.is_active_member() or not exists (
    select 1 from public.conversation_participants as p where p.conversation_id = p_conversation and p.profile_id = caller
  ) then
    raise exception 'message_unavailable' using errcode = 'PT422';
  end if;
  insert into public.message_hidden (message_id, profile_id, reason)
  select m.id, caller, 'deleted' from public.messages as m where m.conversation_id = p_conversation
  on conflict do nothing;
  perform app.erase_unreachable_messages(p_conversation);
end;
$$;

-- Só quem enviou, até 15 minutos. Responde igual com ou sem denúncia: o texto sempre vai para `message_retained`.
create function public.delete_message_for_both(p_message uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  target public.messages := app.visible_message(p_message);
begin
  if target.id is null or target.sender_id is distinct from (select auth.uid()) or not app.is_active_member() then
    raise exception 'message_unavailable' using errcode = 'PT422';
  end if;
  if target.erased_at is not null then
    return;
  end if;
  if target.created_at <= now() - interval '15 minutes' then
    raise exception 'delete_window_closed' using errcode = 'PT409';
  end if;
  insert into public.message_retained (message_id, body_enc) values (target.id, target.body_enc);
  update public.messages set body_enc = null, erased_at = now() where id = target.id;
end;
$$;

create function public.block_member_messages(p_member uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  caller uuid := (select auth.uid());
begin
  if not app.messages_enabled() or not app.is_active_member() or p_member is null or p_member = caller
     or not exists (select 1 from public.profiles as p where p.id = p_member) then
    raise exception 'message_unavailable' using errcode = 'PT422';
  end if;
  insert into public.message_blocks (blocker_id, blocked_id) values (caller, p_member) on conflict do nothing;
end;
$$;

create function public.unblock_member_messages(p_member uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  if not app.is_active_member() then
    raise exception 'sem permissão' using errcode = 'insufficient_privilege';
  end if;
  delete from public.message_blocks where blocker_id = (select auth.uid()) and blocked_id = p_member;
end;
$$;

-- ---------------------------------------------------------------------------------------
-- 6. Caixa de entrada, contador e busca de destinatário
-- ---------------------------------------------------------------------------------------
-- Páginas por chave; só conversas com alguma mensagem visível. O nome do outro sai cifrado.
create function public.inbox(p_before timestamptz default null, p_before_id uuid default null, p_limit integer default 20)
returns table (
  conversation_id uuid, peer_id uuid, peer_name_enc text, last_message_at timestamptz, message_id uuid, body_enc text,
  from_me boolean, created_at timestamptz, read_at timestamptz, unread integer
)
language sql
stable
security definer
set search_path = ''
as $$
  select p.conversation_id, p.peer_id, o.display_name_enc, p.last_message_at, last.id, last.body_enc,
    last.sender_id is not distinct from (select auth.uid()), last.created_at, last.read_at,
    (select count(*)::integer from public.messages as m
     where m.conversation_id = p.conversation_id and m.sender_id is distinct from (select auth.uid()) and m.read_at is null
       and m.body_enc is not null and m.created_at > app.message_cutoff()
       and not exists (select 1 from public.message_hidden as h where h.message_id = m.id and h.profile_id = (select auth.uid())))
  from public.conversation_participants as p
  left join public.profiles as o on o.id = p.peer_id
  cross join lateral (
    select m.* from public.messages as m
    where m.conversation_id = p.conversation_id and m.created_at > app.message_cutoff()
      and not exists (select 1 from public.message_hidden as h where h.message_id = m.id and h.profile_id = (select auth.uid()))
    order by m.created_at desc, m.id desc
    limit 1
  ) as last
  where p.profile_id = (select auth.uid()) and (select app.is_active_member())
    and (p_before is null or p_before_id is null or (p.last_message_at, p.conversation_id) < (p_before, p_before_id))
  order by p.last_message_at desc, p.conversation_id desc
  limit least(greatest(coalesce(p_limit, 20), 1), 50);
$$;

create function public.unread_messages()
returns integer
language sql
stable
security definer
set search_path = ''
as $$
  select count(*)::integer
  from public.conversation_participants as p
  join public.messages as m on m.conversation_id = p.conversation_id and m.read_at is null
  where p.profile_id = (select auth.uid()) and (select app.is_active_member())
    and m.sender_id is distinct from (select auth.uid()) and m.body_enc is not null and m.created_at > app.message_cutoff()
    and not exists (select 1 from public.message_hidden as h where h.message_id = m.id and h.profile_id = (select auth.uid()));
$$;

-- Os membros ativos, para o servidor do app decifrar os nomes e filtrar em memória (como na busca da coordenação).
-- Só com assinatura do servidor, que nunca vai ao navegador: senão qualquer membro listaria todos pela API.
-- Fora: a própria pessoa e quem ELA bloqueou. Quem a bloqueou continua aparecendo (o bloqueio é silencioso).
create function public.message_recipients(p_issued_at bigint, p_signature text)
returns table (id uuid, display_name_enc text, house_key text)
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  caller uuid := (select auth.uid());
  per_hour integer;
  per_day integer;
  oldest_hour timestamptz;
  oldest_day timestamptz;
begin
  if not app.messages_enabled() then
    raise exception 'message_unavailable' using errcode = 'PT422';
  end if;
  if not app.is_active_member() then
    raise exception 'sem permissão' using errcode = 'insufficient_privilege';
  end if;
  perform app.verify_server_signature(format('message_recipients|%s|%s', caller, p_issued_at), p_issued_at, p_signature);

  perform pg_advisory_xact_lock(hashtextextended('message_recipients:' || caller::text, 0));
  delete from app.message_search_attempts as a where a.profile_id = caller and a.created_at <= now() - interval '1 day';
  select count(*) filter (where a.created_at > now() - interval '1 hour'),
         min(a.created_at) filter (where a.created_at > now() - interval '1 hour'),
         count(*), min(a.created_at)
    into per_hour, oldest_hour, per_day, oldest_day
  from app.message_search_attempts as a where a.profile_id = caller;
  if per_day >= 200 then
    raise exception 'limite de buscas por dia atingido' using errcode = 'program_limit_exceeded',
      detail = greatest(1, ceil(extract(epoch from (oldest_day + interval '1 day' - now())) / 60))::integer::text;
  end if;
  if per_hour >= 60 then
    raise exception 'limite de buscas por hora atingido' using errcode = 'program_limit_exceeded',
      detail = greatest(1, ceil(extract(epoch from (oldest_hour + interval '1 hour' - now())) / 60))::integer::text;
  end if;
  insert into app.message_search_attempts (profile_id) values (caller);

  return query
    select p.id, p.display_name_enc, h.house_key
    from public.profiles as p
    join public.house_members as h on h.profile_id = p.id and h.left_at is null and h.accepted_at is not null
    where p.id <> caller and p.access_status = 'active' and p.profile_completed_at is not null
      and exists (select 1 from public.consent_acceptances as c where c.user_id = p.id and c.version = app.current_consent_version())
      and not exists (select 1 from public.message_blocks as b where b.blocker_id = caller and b.blocked_id = p.id);
end;
$$;

revoke execute on function public.send_message(uuid, uuid, text), public.mark_conversation_read(uuid, timestamptz),
  public.delete_message_for_me(uuid), public.delete_conversation_for_me(uuid), public.delete_message_for_both(uuid),
  public.block_member_messages(uuid), public.unblock_member_messages(uuid),
  public.inbox(timestamptz, uuid, integer), public.unread_messages(), public.message_recipients(bigint, text) from public, anon;
grant execute on function public.send_message(uuid, uuid, text), public.mark_conversation_read(uuid, timestamptz),
  public.delete_message_for_me(uuid), public.delete_conversation_for_me(uuid), public.delete_message_for_both(uuid),
  public.block_member_messages(uuid), public.unblock_member_messages(uuid),
  public.inbox(timestamptz, uuid, integer), public.unread_messages(), public.message_recipients(bigint, text) to authenticated;

notify pgrst, 'reload schema';
