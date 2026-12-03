-- Fila de espera sem `can_decide_access` pessoa a pessoa (#417). A `list_waitlist` chamava a função para cada pessoa em
-- espera antes do `limit`: SQL `security definer`, não embutida, que refazia o escopo de quem chama a cada linha. Com
-- 5% dos perfis na fila, 1,2 s com 50 mil e ~12 s com 500 mil (#411), em todos os papéis (o membro sem papel recebia 0
-- linhas e pagava o mesmo).
--
-- A regra NÃO muda: é `can_decide_access` = `manages_member(alvo)` e alvo em espera, com
--   manages_member(alvo) = sou membro ativo, alvo não sou eu e (alvo tem vínculo aberto numa unidade abaixo de um
--                          escopo meu de gestor, OU alvo não tem vínculo aberto e sou da gestão nacional).
-- O escopo de quem chama é calculado uma vez, no começo; quem não gere nada recebe a lista vazia sem varrer a fila. Por
-- pessoa sobra uma busca no índice de vínculos. O índice parcial abaixo serve a ordem e o cursor (created_at, id).

create index profiles_waitlist_idx on public.profiles (created_at, id) where access_status = 'waitlisted';

create or replace function public.list_waitlist(
  p_limit integer default 50,
  p_after_created_at timestamptz default null,
  p_after_id uuid default null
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
