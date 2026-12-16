-- Recorte por coordenação (#661): `p_unit` em `list_waitlist` e `member_map` estreita o resultado a uma unidade em que
-- quem chama tem papel; sem ele, como antes (o app anterior continua funcionando). As funções são recriadas porque o
-- parâmetro novo criaria uma segunda assinatura, e o PostgREST não saberia qual chamar.
--
-- Para desfazer: dropar estas duas e recriar `list_waitlist` de 20261204020000 e `member_map` de 20261212080000.

drop function public.list_waitlist(integer, timestamptz, uuid);
create function public.list_waitlist(
  p_limit integer default 50,
  p_after_created_at timestamptz default null,
  p_after_id uuid default null,
  p_unit uuid default null
)
returns table (profile_id uuid, display_name_enc text, municipality_code integer, state_code character, created_at timestamptz)
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  caller uuid := (select auth.uid());
  manager_paths extensions.ltree[];
  is_root boolean;
  target extensions.ltree;
begin
  if p_limit is null or p_limit < 1 or p_limit > 200 then
    raise exception 'limite precisa ser de 1 a 200' using errcode = 'invalid_parameter_value';
  end if;
  if (p_after_created_at is null) <> (p_after_id is null) then
    raise exception 'cursor incompleto' using errcode = 'invalid_parameter_value';
  end if;

  -- O que só depende de quem chama, uma vez. `my_scopes` já exige membro ativo.
  if caller is null or not app.is_active_member() then
    return;
  end if;
  select coalesce(array_agg(s.unit_path), '{}') into manager_paths from app.my_scopes() as s where s.role = 'manager';
  if cardinality(manager_paths) = 0 then
    return;
  end if;
  is_root := app.manages_root();
  if p_unit is not null then
    -- Só uma unidade em que quem chama é gestor (#661); quem ainda não tem unidade só aparece no recorte da raiz.
    select s.unit_path into target
    from app.my_scopes() as s join public.units as u on u.path operator(extensions.=) s.unit_path
    where s.role = 'manager' and u.id = p_unit
    limit 1;
    if target is null then
      return;
    end if;
    manager_paths := array[target];
    is_root := is_root and extensions.nlevel(target) = 1;
  end if;

  return query
  select p.id, p.display_name_enc, p.municipality_code, p.state_code, p.created_at
  from public.profiles as p
  where p.access_status = 'waitlisted'
    and p.id <> caller
    and (p_after_created_at is null or (p.created_at, p.id) > (p_after_created_at, p_after_id))
    and (
      exists (
        select 1
        from public.unit_members as m
        join public.units as u on u.id = m.unit_id
        where m.profile_id = p.id
          and m.left_at is null
          and u.path operator(extensions.<@) any (manager_paths)
      )
      or (
        is_root
        and not exists (select 1 from public.unit_members as m where m.profile_id = p.id and m.left_at is null)
      )
    )
  order by p.created_at, p.id
  limit p_limit;
end;
$$;

revoke execute on function public.list_waitlist(integer, timestamptz, uuid, uuid) from public, anon;
grant execute on function public.list_waitlist(integer, timestamptz, uuid, uuid) to authenticated;
comment on function public.list_waitlist(integer, timestamptz, uuid, uuid) is
  'Fila de espera do gestor, paginada: só quem está em waitlisted dentro do escopo de quem chama.';

drop function public.member_map(text);
create function public.member_map(p_map text, p_unit uuid default null)
returns table (area_code integer, band text)
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  day date;
  kind text;
  target extensions.ltree;
begin
  if coalesce(current_setting('request.method', true), '') in ('GET', 'HEAD') then
    raise exception 'use POST' using errcode = 'insufficient_privilege';
  end if;
  if (select auth.uid()) is null or not app.is_active_member() then
    raise exception 'sem permissão' using errcode = 'insufficient_privilege';
  end if;
  if not exists (
    select 1 from app.my_scopes() as s where s.role in ('monitor', 'manager')
  ) then
    raise exception 'sem permissão' using errcode = 'insufficient_privilege';
  end if;
  if p_map is null or p_map not in ('rmsp', 'sp') then
    raise exception 'mapa inválido' using errcode = 'invalid_parameter_value';
  end if;
  if p_unit is not null then
    -- Só uma unidade em que quem chama tem papel (#661): recortar não pode abrir contagem por unidade menor.
    select s.unit_path into target
    from app.my_scopes() as s join public.units as u on u.path operator(extensions.=) s.unit_path
    where s.role in ('monitor', 'manager') and u.id = p_unit
    limit 1;
    if target is null then
      raise exception 'sem permissão' using errcode = 'insufficient_privilege';
    end if;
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
    select u.id from public.units as u where app.has_scope_over(u.path, array['monitor', 'manager']) and (target is null or u.path operator(extensions.<@) target)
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

revoke execute on function public.member_map(text, uuid) from public, anon;
grant execute on function public.member_map(text, uuid) to authenticated;
comment on function public.member_map(text, uuid) is
  'Mapa dos membros (#24): por área do mapa (rmsp ou sp), a faixa de pessoas ativas no escopo de quem vê. Nunca número exato. Só monitor ou gestor.';
