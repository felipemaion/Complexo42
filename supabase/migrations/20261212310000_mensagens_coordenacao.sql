-- Mensagens diretas (ADR 0023), parte 3: a coordenação abre a conversa denunciada, e o banco passa a aceitar mensagens,
-- junto do termo que as descreve (config/consent.ts).

-- Um valor só, e não linhas: a API corta funções de várias linhas em 1000 (max_rows), e a conversa vai inteira até a
-- denúncia. `about` é a mensagem denunciada (nulo na denúncia da conversa); cada mensagem é [id, quem mandou, texto, quando].
drop function public.open_reported_conversation(uuid, text);
create function public.open_reported_conversation(p_report uuid, p_reason text)
returns jsonb
language plpgsql
volatile
security definer
set search_path = ''
as $$
begin
  if p_reason is null or p_reason not in ('harassment', 'threat', 'spam', 'other') then
    raise exception 'motivo desconhecido' using errcode = 'invalid_parameter_value';
  end if;
  if not coalesce(app.can_open_message_report(p_report), false) then
    raise exception 'message_unavailable' using errcode = 'PT422';
  end if;
  insert into public.audit_log (actor_id, event, target_id, reason)
  values ((select auth.uid()), 'reported_conversation_opened', p_report, p_reason);
  return (
    select jsonb_build_object(
      'about', r.message_id,
      'messages', coalesce((
        select jsonb_agg(jsonb_build_array(m.id, m.sender_id, coalesce(m.body_enc, k.body_enc), m.created_at) order by m.created_at, m.id)
        from public.messages as m
        left join public.message_retained as k on k.message_id = m.id
        where m.conversation_id = r.conversation_id and m.created_at <= r.created_at
          and m.created_at > r.created_at - make_interval(days => app.message_retention_days())
      ), '[]'::jsonb))
    from public.message_reports as r
    where r.id = p_report
  );
end;
$$;
revoke execute on function public.open_reported_conversation(uuid, text) from public, anon;
grant execute on function public.open_reported_conversation(uuid, text) to authenticated;

create or replace function app.messages_enabled() returns boolean language sql stable set search_path = '' as 'select true';

notify pgrst, 'reload schema';
