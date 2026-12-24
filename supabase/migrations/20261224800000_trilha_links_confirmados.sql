-- Os links das redes que o líder confirma na trilha ficam guardados enquanto a pessoa estiver na casa (resposta 6.2 A de
-- 24/12, termo v2). Quem os lê é quem pode mudar a série, por `series_trail_for`, que registra cada leitura e limita.
-- Continuam apagando os links: encerrar o vínculo, voltar à primeira série (a trilha recomeça) e vencer sem conferência.

-- Ao sair da primeira série, a análise e o motivo somem, como antes; os links ficam só se a etapa foi confirmada.
create or replace function app.tg_series_trail_on_level()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if new.from_level = (app.series_levels())[1] then
    update public.series_trail_items set analysis_enc = null, profile_reason = null
    where house_member_id = new.house_member_id and (analysis_enc is not null or profile_reason is not null);
    delete from public.series_trail_links as l
    where l.house_member_id = new.house_member_id
      and not exists (
        select 1 from public.series_trail_items as i
        where i.house_member_id = l.house_member_id and i.item = 'networks' and i.status = 'approved');
  elsif new.to_level = (app.series_levels())[1] then
    -- Volta à D: a trilha recomeça vazia.
    delete from public.series_trail_links where house_member_id = new.house_member_id;
    delete from public.series_trail_items where house_member_id = new.house_member_id;
    delete from public.series_trail_videos where house_member_id = new.house_member_id;
  end if;
  return new;
end;
$$;

-- Confirmar (p_reason nulo) ou devolver um item entregue. Igual à versão da trilha (#762), sem apagar os links ao confirmar.
create or replace function public.review_series_item(p_person uuid, p_item text, p_reason text default null)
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
end;
$$;

comment on table public.series_trail_links is
  'Links das redes na trilha (ADR 0029 §4 e §5). Confirmados, ficam enquanto o vínculo com a casa estiver aberto ou até a trilha recomeçar; os outros, só enquanto há o que conferir.';
