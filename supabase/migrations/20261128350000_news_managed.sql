-- Novidades, parte 2 (#307): a auditoria passa a dizer QUAL novidade (o id vai em `audit_log.target_id`, que não tem chave
-- estrangeira; o texto continua fora), e a tela de gestão ganha a lista pelo ESCOPO DE GESTOR. A leitura dos membros
-- (`news_select`) mostra a novidade a quem é da unidade e das de baixo; o gestor da raiz não é membro da equipe onde
-- publicou, então não a veria para arquivar, e veria a de cima, que o banco o impede de arquivar.

-- ---------------------------------------------------------------------------------------
-- 1. A lista de gestão: o que está no ar e é da unidade do gestor ou de baixo
-- ---------------------------------------------------------------------------------------
create or replace function public.list_managed_news()
returns table (id uuid, unit_id uuid, unit_name text, title text, published_at timestamptz, expires_at timestamptz)
language sql
stable
security definer
set search_path = ''
as $$
  select n.id, n.unit_id, u.name, n.title, n.published_at, n.expires_at
  from public.news as n
  join public.units as u on u.id = n.unit_id
  where n.archived_at is null
    and (n.expires_at is null or n.expires_at > now())
    and app.has_scope_over(u.path, array['manager'])
  order by n.published_at desc, n.id
  limit 50;
$$;

comment on function public.list_managed_news() is
  'Novidades no ar (não arquivadas nem vencidas) da unidade do gestor e das de baixo, as mais novas primeiro; vazio para quem não é gestor (#307).';

revoke execute on function public.list_managed_news() from public, anon;
grant execute on function public.list_managed_news() to authenticated;

-- ---------------------------------------------------------------------------------------
-- 2. Publicar e arquivar, agora com o id da novidade na auditoria
-- ---------------------------------------------------------------------------------------
create or replace function public.publish_news(
  p_unit uuid, p_title text, p_body text, p_link text default null, p_expires_at timestamptz default null
)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  caller uuid := (select auth.uid());
  unit_path extensions.ltree;
  title_clean text := btrim(p_title);
  body_clean text := btrim(p_body);
  link_clean text := nullif(btrim(p_link), '');
  new_id uuid;
begin
  if caller is null then
    raise exception 'sem sessão' using errcode = 'insufficient_privilege';
  end if;
  select u.path into unit_path from public.units as u where u.id = p_unit and u.status = 'active';
  -- Unidade que não existe e unidade fora do escopo respondem igual: não revela a árvore.
  if unit_path is null or not app.has_scope_over(unit_path, array['manager']) then
    raise exception 'sem permissão para publicar nesta unidade' using errcode = 'insufficient_privilege';
  end if;
  if title_clean is null or char_length(title_clean) not between 1 and 80
     or body_clean is null or char_length(body_clean) not between 1 and 280
     or title_clean ~ '[<>]' or body_clean ~ '[<>]' then
    raise exception 'título ou texto inválido' using errcode = 'invalid_parameter_value';
  end if;
  if link_clean is not null and (
       char_length(link_clean) > 300
       or link_clean !~* '^https://([a-z0-9]([a-z0-9-]*[a-z0-9])?\.)+[a-z]{2,}(:[0-9]{1,5})?(/[^[:space:]<>"]*)?$'
     ) then
    raise exception 'link inválido: só https com domínio' using errcode = 'invalid_parameter_value';
  end if;
  if p_expires_at is not null and p_expires_at <= now() then
    raise exception 'a validade precisa estar no futuro' using errcode = 'invalid_parameter_value';
  end if;

  insert into public.news (unit_id, title, body, link, published_by, expires_at)
  values (p_unit, title_clean, body_clean, link_clean, caller, p_expires_at)
  returning id into new_id;
  insert into public.audit_log (actor_id, event, target_id) values (caller, 'news_published', new_id);
  return new_id;
end;
$$;

comment on function public.publish_news(uuid, text, text, text, timestamptz) is
  'Gestor com escopo sobre a unidade publica uma novidade (texto puro, link https opcional, validade opcional); grava news_published com o id da novidade no alvo, sem o texto (#307).';

revoke execute on function public.publish_news(uuid, text, text, text, timestamptz) from public, anon;
grant execute on function public.publish_news(uuid, text, text, text, timestamptz) to authenticated;

-- ---------------------------------------------------------------------------------------
-- 5. Arquivar
-- ---------------------------------------------------------------------------------------
-- Idempotente: arquivar de novo não muda nada nem grava de novo.
create or replace function public.archive_news(p_id uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  caller uuid := (select auth.uid());
  unit_path extensions.ltree;
  was_archived timestamptz;
begin
  if caller is null then
    raise exception 'sem sessão' using errcode = 'insufficient_privilege';
  end if;
  select u.path, n.archived_at into unit_path, was_archived
  from public.news as n join public.units as u on u.id = n.unit_id
  where n.id = p_id
  for update of n;
  if unit_path is null or not app.has_scope_over(unit_path, array['manager']) then
    raise exception 'sem permissão para arquivar esta novidade' using errcode = 'insufficient_privilege';
  end if;
  if was_archived is null then
    update public.news set archived_at = now(), archived_by = caller where id = p_id;
    insert into public.audit_log (actor_id, event, target_id) values (caller, 'news_archived', p_id);
  end if;
end;
$$;

comment on function public.archive_news(uuid) is
  'Gestor com escopo sobre a unidade arquiva a novidade (some da página inicial); grava news_archived com o id da novidade no alvo (#307).';

revoke execute on function public.archive_news(uuid) from public, anon;
grant execute on function public.archive_news(uuid) to authenticated;
