-- Leitura de perfis sem `can_view_profile` linha a linha (#414). A política de `profiles` (e a de `profile_skills`)
-- chamava `app.can_view_profile(id)` para cada linha: a função é SQL `security definer`, que o Postgres não embute, e
-- cada chamada refazia as buscas de quem lê (`is_active_member`, `my_scopes`...). Listar ou contar perfis levava de
-- 20 a 30 s com 50 mil (#411), e qualquer pessoa logada podia disparar isso pelo PostgREST.
--
-- Agora o conjunto de quem a pessoa vê é calculado UMA vez por consulta (`app.visible_profile_ids`, o mesmo escopo em
-- conjunto da busca, #421/#424), e a política só confere se a linha está nele (SubPlan com hash). A regra não muda:
-- é exatamente a de `can_view_profile`, que continua existindo para as outras políticas e RPCs; o pgTAP
-- `profiles_rls_em_conjunto` confere que os dois dão o mesmo conjunto.

-- Quem a pessoa logada vê: ela mesma (sempre) e, se for membro ativo, as pessoas ATIVAS no seu escopo de unidade ou na
-- casa que coordena dentro do território. É `can_view_profile` em conjunto: `visible_people` (#421) mais o filtro de
-- pessoa ativa que `can_view_profile` faz no alvo.
-- `rows 100`: a estimativa baixa faz o planejador montar a tabela de hash uma vez, em vez de varrer a lista a cada
-- linha; a tabela cresce o quanto precisar (com 500 mil perfis, a gestão nacional vê todos).
create function app.visible_profile_ids()
returns setof uuid
language sql
stable
security definer
set search_path = ''
rows 100
as $$
  select (select auth.uid()) where (select auth.uid()) is not null
  union
  select v.id
  from app.visible_people() as v(id)
  join public.profiles as p on p.id = v.id
  where p.access_status = 'active' and p.status = 'active'
$$;

comment on function app.visible_profile_ids() is
  'Perfis que a pessoa logada pode ler: o mesmo que app.can_view_profile, em conjunto e calculado uma vez (#414).';

revoke execute on function app.visible_profile_ids() from public, anon;
grant execute on function app.visible_profile_ids() to authenticated;

-- O próprio perfil vem primeiro: lido em toda página, ele não monta o conjunto (o OR só chega ao SubPlan nas outras
-- linhas). Ler um perfil de outra pessoa pela tabela custa montar o conjunto (dezenas de ms com 50 mil); as telas
-- leem os dos outros por RPC.
alter policy profiles_select on public.profiles
  using (id = (select auth.uid()) or id in (select app.visible_profile_ids()));

alter policy profile_skills_select on public.profile_skills
  using (profile_id = (select auth.uid()) or profile_id in (select app.visible_profile_ids()));
