-- Mensagens diretas (ADR 0023), parte 2: o que as telas leem sobre a outra pessoa, e o banco passa a aceitar mensagens,
-- junto do termo que as descreve (config/consent.ts).

-- A outra pessoa, para o cabeçalho da conversa e para "Nova mensagem". Só nome (cifrado) e casa, que a busca já mostra a
-- qualquer membro. Responde para quem é membro ativo ou para quem já tem conversa com quem chama. `i_blocked` é só o
-- bloqueio de quem chama: o do outro não aparece em lugar nenhum.
create function public.message_peer(p_member uuid)
returns table (conversation_id uuid, peer_id uuid, name_enc text, house_key text, i_blocked boolean, received boolean)
language sql
stable
security definer
set search_path = ''
as $$
  select c.conversation_id, p.id, p.display_name_enc, h.house_key,
    exists (select 1 from public.message_blocks as b where b.blocker_id = (select auth.uid()) and b.blocked_id = p.id),
    exists (select 1 from public.messages as m
            where m.conversation_id = c.conversation_id and m.sender_id = p.id and m.created_at > app.message_cutoff()
              and not exists (select 1 from public.message_hidden as x
                              where x.message_id = m.id and x.profile_id = (select auth.uid())))
  from public.profiles as p
  left join public.house_members as h on h.profile_id = p.id and h.left_at is null and h.accepted_at is not null
  left join lateral (
    select q.conversation_id from public.conversation_participants as q
    where q.profile_id = (select auth.uid()) and q.peer_id = p.id
    order by q.last_message_at desc
    limit 1
  ) as c on true
  where p.id = p_member and p.id <> (select auth.uid()) and (select app.is_active_member())
    and (c.conversation_id is not null
      or (p.access_status = 'active' and p.profile_completed_at is not null and h.profile_id is not null
        and exists (select 1 from public.consent_acceptances as a
                    where a.user_id = p.id and a.version = app.current_consent_version())));
$$;

-- Conta → Pessoas bloqueadas.
create function public.blocked_members()
returns table (id uuid, name_enc text, created_at timestamptz)
language sql
stable
security definer
set search_path = ''
as $$
  select p.id, p.display_name_enc, b.created_at
  from public.message_blocks as b
  join public.profiles as p on p.id = b.blocked_id
  where b.blocker_id = (select auth.uid()) and (select app.is_active_member())
  order by b.created_at desc, p.id
  limit 500;
$$;

revoke execute on function public.message_peer(uuid), public.blocked_members() from public, anon;
grant execute on function public.message_peer(uuid), public.blocked_members() to authenticated;

-- A busca devolve um valor só: a API corta conjuntos em 1000 linhas (`max_rows`) e a lista sairia incompleta, sem erro
-- (como na busca da coordenação, #420). Tuplas [id, nome cifrado, casa].
drop function public.message_recipients(bigint, text);
create function public.message_recipients(p_issued_at bigint, p_signature text)
returns jsonb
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

  return (
    select coalesce(jsonb_agg(jsonb_build_array(p.id, p.display_name_enc, h.house_key)), '[]'::jsonb)
    from public.profiles as p
    join public.house_members as h on h.profile_id = p.id and h.left_at is null and h.accepted_at is not null
    where p.id <> caller and p.access_status = 'active' and p.profile_completed_at is not null
      and exists (select 1 from public.consent_acceptances as c where c.user_id = p.id and c.version = app.current_consent_version())
      and not exists (select 1 from public.message_blocks as b where b.blocker_id = caller and b.blocked_id = p.id)
  );
end;
$$;
revoke execute on function public.message_recipients(bigint, text) from public, anon;
grant execute on function public.message_recipients(bigint, text) to authenticated;

create or replace function app.messages_enabled()
returns boolean
language sql
stable
set search_path = ''
as $$ select true $$;

notify pgrst, 'reload schema';
