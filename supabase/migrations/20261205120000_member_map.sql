-- Mapa dos membros (#24): quantas pessoas ativas há em cada município da RMSP e em cada distrito da capital, para a
-- coordenação, SEM expor ninguém.
--
-- * Nunca sai número exato: `member_map` devolve, por área, só a FAIXA ("< 5", "5–9", "10–19", "20–49", "50–99",
--   "100–199", "200+"). Zero também é "< 5". Sem número e sem total, subtrair "o total menos as outras áreas" não revela
--   a área pequena, nem entre regiões nem entre o município de São Paulo e os seus distritos.
-- * Sem filtro: só "pessoas ativas no escopo de quem vê". Filtro novo (casa, período...) pede decisão própria.
-- * Contagem DIÁRIA: a primeira leitura do dia (horário de Brasília) grava a contagem do dia em `member_map_counts` e apaga a
--   de antes; as outras leituras do dia usam essa. Quem entra ou sai hoje não aparece como "+1" na hora, e não fica
--   histórico para comparar dias. Não precisa de cron nem de timer no servidor.
-- * Escopo: a contagem é guardada por unidade (o vínculo aberto da pessoa), e a leitura soma só as unidades em que quem vê
--   é monitor ou gestor (`app.has_scope_over`). Gestor de MG que pede a RMSP recebe tudo "< 5".
-- * `member_map_counts` tem RLS e nenhuma política nem permissão: ninguém lê direto, só pela função.

create table public.member_map_counts (
  counted_on date not null,
  -- Sem FK: é uma fotografia do dia, regravada todo dia, e a leitura só soma unidades que existem no escopo de quem vê.
  unit_id uuid not null,
  area_kind text not null constraint member_map_counts_area_kind_check check (area_kind in ('municipality', 'district')),
  area_code integer not null,
  people integer not null constraint member_map_counts_people_check check (people > 0),
  primary key (counted_on, area_kind, area_code, unit_id)
);

comment on table public.member_map_counts is
  'Mapa dos membros (#24): contagem do dia por unidade e área (município ou distrito da capital). Só leitura pela RPC member_map, que devolve faixas; nenhum select direto.';

alter table public.member_map_counts enable row level security;
revoke all on public.member_map_counts from public, anon, authenticated;

-- A faixa de um número. Única fonte da regra (o app só mostra o texto que vem daqui).
create function app.member_map_band(n bigint)
returns text
language sql
immutable
set search_path = ''
as $$
  select case
    when n < 5 then '< 5'
    when n < 10 then '5–9'
    when n < 20 then '10–19'
    when n < 50 then '20–49'
    when n < 100 then '50–99'
    when n < 200 then '100–199'
    else '200+'
  end;
$$;

revoke execute on function app.member_map_band(bigint) from public, anon, authenticated;

-- A contagem do dia: grava uma vez por dia (horário de Brasília) e devolve a data. Com a trava, duas leituras ao mesmo
-- tempo não contam duas vezes. Conta perfis liberados e ativos (a mesma regra de `app.is_active_profile`), uma vez cada
-- (um vínculo aberto por pessoa), pelo município do perfil e, na capital, também pelo distrito.
create function app.member_map_refresh()
returns date
language plpgsql
security definer
set search_path = ''
as $$
declare
  today date := (now() at time zone 'America/Sao_Paulo')::date;
begin
  if exists (select 1 from public.member_map_counts where counted_on = today) then
    return today;
  end if;
  perform pg_advisory_xact_lock(hashtextextended('member_map_refresh', 0));
  if exists (select 1 from public.member_map_counts where counted_on = today) then
    return today;
  end if;
  delete from public.member_map_counts where counted_on <> today;
  insert into public.member_map_counts (counted_on, unit_id, area_kind, area_code, people)
  select today, m.unit_id, 'municipality', p.municipality_code, count(*)
  from public.profiles as p
  join public.unit_members as m on m.profile_id = p.id and m.left_at is null
  where p.access_status = 'active' and p.status = 'active' and p.municipality_code is not null
  group by m.unit_id, p.municipality_code
  union all
  select today, m.unit_id, 'district', p.district_code, count(*)
  from public.profiles as p
  join public.unit_members as m on m.profile_id = p.id and m.left_at is null
  where p.access_status = 'active' and p.status = 'active' and p.municipality_code = 3550308 and p.district_code is not null
  group by m.unit_id, p.district_code;
  return today;
end;
$$;

revoke execute on function app.member_map_refresh() from public, anon, authenticated;

-- `volatile` de propósito: grava a contagem do dia (não troque para `stable`). E só por POST: o PostgREST aceita GET em
-- qualquer função (numa transação só leitura), e um GET fica em cache e em log de URL; a função recusa GET e HEAD pelo
-- `request.method` que o PostgREST informa.
-- O mapa: `rmsp` (os municípios da RMSP) ou `sp` (os distritos da capital). Devolve TODAS as áreas do mapa, cada uma com a
-- sua faixa: a lista não muda com o escopo, só as faixas. Só monitor ou gestor ativo; o resto recebe 42501.
create function public.member_map(p_map text)
returns table (area_code integer, band text)
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  day date;
  kind text;
begin
  if coalesce(current_setting('request.method', true), '') in ('GET', 'HEAD') then
    raise exception 'use POST' using errcode = 'insufficient_privilege';
  end if;
  if (select auth.uid()) is null or not app.is_active_member() then
    raise exception 'sem permissão' using errcode = 'insufficient_privilege';
  end if;
  if not exists (
    select 1 from public.role_assignments as r
    where r.profile_id = (select auth.uid()) and r.role in ('monitor', 'manager') and r.revoked_at is null
  ) then
    raise exception 'sem permissão' using errcode = 'insufficient_privilege';
  end if;
  if p_map is null or p_map not in ('rmsp', 'sp') then
    raise exception 'mapa inválido' using errcode = 'invalid_parameter_value';
  end if;
  kind := case p_map when 'rmsp' then 'municipality' else 'district' end;
  day := app.member_map_refresh();
  return query
  with areas as (
    select m.code as code from public.municipalities as m where p_map = 'rmsp' and m.metro_region = 'rmsp'
    union all
    select d.code from public.districts as d where p_map = 'sp' and d.municipality_code = 3550308
  ),
  scoped as (
    select u.id from public.units as u where app.has_scope_over(u.path, array['monitor', 'manager'])
  ),
  sums as (
    select c.area_code as code, sum(c.people) as n
    from public.member_map_counts as c
    where c.counted_on = day and c.area_kind = kind and c.unit_id in (select s.id from scoped as s)
    group by c.area_code
  )
  select a.code, app.member_map_band(coalesce(s.n, 0))
  from areas as a left join sums as s on s.code = a.code
  order by a.code;
end;
$$;

comment on function public.member_map(text) is
  'Mapa dos membros (#24): por área do mapa (rmsp ou sp), a faixa de pessoas ativas no escopo de quem vê. Nunca número exato. Só monitor ou gestor.';

revoke execute on function public.member_map(text) from public, anon;
grant execute on function public.member_map(text) to authenticated;
