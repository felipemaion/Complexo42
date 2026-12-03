-- Nomes cifrados de uma lista de pessoas, para as telas da coordenação (#414, revisão). Ler `profiles` pela tabela com
-- `.in("id", ...)` monta o conjunto visível inteiro a cada consulta (a política da #414): com 500 mil perfis, ~0,5 s por
-- lote de 50 nomes. Aqui a regra é a mesma (`can_view_profile`), mas só para os ids pedidos: alguns µs por id, numa
-- chamada só (POST, sem o limite de tamanho da URL que obrigava os lotes).
create function public.profile_names(p_ids uuid[])
returns table (id uuid, display_name_enc text)
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
  if cardinality(p_ids) > 1000 then
    raise exception 'profile_names: até 1000 ids por chamada' using errcode = '22023';
  end if;
  return query
    select p.id, p.display_name_enc
    from public.profiles as p
    where p.id = any (p_ids) and app.can_view_profile(p.id);
end;
$$;

comment on function public.profile_names(uuid[]) is
  'Nome cifrado de cada id que a pessoa logada pode ver (a mesma regra da RLS de profiles), até 1000 por chamada.';

revoke execute on function public.profile_names(uuid[]) from public, anon;
grant execute on function public.profile_names(uuid[]) to authenticated;
