-- Lista de gestão das novidades recortada no banco (#685, recorte por coordenação da #661).
-- `list_managed_news()` devolvia as 50 mais novas e a tela filtrava pelo escopo depois: com mais de 50 no ar, um escopo
-- aparecia com menos itens do que tinha, ou nenhum. Agora o recorte vem como argumento e entra antes do limite:
--   * sem unidade: tudo o que a pessoa pode arquivar (como antes);
--   * unidade sem casa: a unidade e as de baixo;
--   * unidade e casa: só as daquela casa naquela unidade.
-- O recorte só estreita: `app.manages_news` continua decidindo o que a pessoa pode ver aqui (R15).
-- Volta uma linha além das 50 para a tela saber que há mais e avisar.

drop function public.list_managed_news();
create function public.list_managed_news(p_unit uuid default null, p_house text default null)
returns table (
  id uuid, unit_id uuid, unit_name text, house_key text, title text, published_at timestamptz, expires_at timestamptz
)
language sql
stable
security definer
set search_path = ''
as $$
  select n.id, n.unit_id, u.name, n.house_key, n.title, n.published_at, n.expires_at
  from public.news as n
  join public.units as u on u.id = n.unit_id
  where n.archived_at is null
    and n.expires_at > now()
    and app.manages_news(u.path, n.unit_id, n.house_key)
    and (
      p_unit is null
      or (p_house is null and u.path operator(extensions.<@) (select s.path from public.units as s where s.id = p_unit))
      or (p_house is not null and n.unit_id = p_unit and n.house_key = p_house)
    )
  order by n.published_at desc, n.id
  limit 51;
$$;

comment on function public.list_managed_news(uuid, text) is
  'Novidades no ar que a pessoa pode arquivar (gestor da unidade ou de cima; líder da casa), as mais novas primeiro, '
  'recortadas pela unidade (e as de baixo) ou pela casa na unidade; até 51, para a tela saber que há mais (#307, #685, ADR 0022).';

revoke execute on function public.list_managed_news(uuid, text) from public, anon;
grant execute on function public.list_managed_news(uuid, text) to authenticated;
