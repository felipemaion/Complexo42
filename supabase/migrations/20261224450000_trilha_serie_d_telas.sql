-- O que a lista de membros do líder precisa da trilha da série inicial (#762, ADR 0029 §6), só de quem ele pode conferir:
-- quantas etapas esperam confirmação, se o prazo final passou, se falta o vídeo e quando o primeiro envio não conferido é
-- apagado. house_members_in já devolve vazio para quem não coordena a casa.

create function public.series_trail_pending_in(p_house text, p_unit uuid)
returns table (profile_id uuid, delivered integer, overdue boolean, has_video boolean, erase_at timestamptz)
language sql
stable
security definer
set search_path = ''
as $$
  select m.profile_id,
    -- O que já venceu e a limpeza ainda não apagou não conta.
    (count(i.item) filter (where coalesce(app.series_item_keep_until(i) > now(), true)))::integer,
    app.series_trail_start(h.id) + interval '4 months' <= now(),
    exists (select 1 from public.series_trail_videos as v where v.house_member_id = h.id),
    min(app.series_item_keep_until(i)) filter (where app.series_item_keep_until(i) > now())
  from public.house_members_in(p_house, p_unit) as m
  join public.house_members as h on h.profile_id = m.profile_id and h.left_at is null and h.accepted_at is not null
  join public.series_trail_houses as t on t.house_key = h.house_key
  left join public.series_trail_items as i on i.house_member_id = h.id and i.status = 'delivered'
  where app.series_of(h.id) = (app.series_levels())[1] and app.can_manage_series(m.profile_id)
  group by m.profile_id, h.id;
$$;

revoke execute on function public.series_trail_pending_in(text, uuid) from public, anon;
grant execute on function public.series_trail_pending_in(text, uuid) to authenticated;

notify pgrst, 'reload schema';
