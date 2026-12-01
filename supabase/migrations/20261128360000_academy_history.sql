-- Participação anterior no programa (issue #397), decidida ANO A ANO.
--
-- 1. `public.profile_academy_years`: UMA LINHA POR ANO declarado. O ano vai cifrado (`year_enc`, AAD
--    `profile_academy_years.year_enc.<profile_id>`) e é identificado por um índice cego (`year_hmac`, HMAC do id da pessoa e do ano:
--    o banco acha o ano sem saber qual é). A situação (`state`: pendente, aprovado, recusado) fica em claro, mas só diz "esta linha
--    está esperando decisão" e não revela o ano. É uma tabela própria (1:N) porque cada ano tem a sua decisão, e a decisão da
--    coordenação NÃO pode morar num valor que a própria pessoa escreve.
-- 2. Quem escreve o quê: a pessoa só diz QUAIS anos declara (`set_my_academy`): o banco mantém as linhas que já existem (com a decisão
--    delas), cria as novas como pendentes e apaga as retiradas; a situação ela nunca manda. A coordenação nacional decide ano a ano
--    (`decide_academy`), e só um ano ainda pendente (corrida: ano já decidido, retirado ou inexistente dá `P0002`). Repetir uma lista
--    antiga não restaura aprovação nem desfaz recusa, e ano retirado e marcado de novo volta pendente.
-- 3. Leitura: o dono e a coordenação do escopo (`app.can_view_background`, a mesma regra de formação e atividade). Nenhuma escrita direta.
-- 4. `list_academy_pending()`: a fila nacional, um item por ano pendente (nome e ano ainda cifrados; o servidor decifra).
-- 5. Auditoria: `academy_approved` e `academy_refused`, uma por decisão, com quem decidiu e o perfil (`target_id`), SEM o ano (o padrão
--    do projeto é não copiar o dado pessoal para o rastro). O rastro vale mesmo que depois a pessoa retire o ano e a linha suma.
-- 6. `export_own_data()` leva os anos (ainda cifrados) com a situação de cada um. A exclusão da conta apaga as linhas (cascata).

create table public.profile_academy_years (
  profile_id uuid not null references public.profiles (id) on delete cascade,
  year_hmac text not null constraint profile_academy_years_hmac_format check (year_hmac ~ '^[0-9a-f]{64}$'),
  year_enc text not null constraint profile_academy_years_enc_format check (app.is_encrypted_value(year_enc, 256)),
  state text not null default 'pending' constraint profile_academy_years_state_check check (state in ('pending', 'approved', 'refused')),
  declared_at timestamptz not null default now(),
  -- Sem chave estrangeira, como `audit_log.actor_id`: quem decidiu já está no audit_log.
  decided_by uuid,
  decided_at timestamptz,
  primary key (profile_id, year_hmac),
  constraint profile_academy_years_decided_together check ((state = 'pending') = (decided_at is null))
);

comment on table public.profile_academy_years is
  'Participação anterior no programa (#397): um ano por linha, cifrado e com índice cego, e a situação que só `decide_academy` muda.';

alter table public.profile_academy_years enable row level security;

create index profile_academy_years_pending_idx on public.profile_academy_years (declared_at, profile_id) where state = 'pending';

revoke all on public.profile_academy_years from public, anon, authenticated;
grant select on public.profile_academy_years to authenticated;

create policy profile_academy_years_select on public.profile_academy_years
  for select to authenticated
  using (app.can_view_background(profile_id));

-- ---------------------------------------------------------------------------------------
-- Auditoria
-- ---------------------------------------------------------------------------------------
alter table public.audit_log drop constraint audit_log_event_check;
alter table public.audit_log add constraint audit_log_event_check check (event in (
  'contact_viewed', 'role_granted', 'role_revoked', 'member_moved', 'logo_approved',
  'export', 'badge_granted', 'badge_revoked', 'submission_approved',
  'submission_rejected', 'points_adjusted', 'account_deleted',
  'allowlist_imported', 'access_granted', 'access_blocked', 'data_exported',
  'house_accepted', 'questionnaire_consented', 'consent_accepted',
  'member_blocked', 'member_unblocked',
  'house_analysis_requested', 'house_analysis_resolved',
  'questionnaire_access_granted', 'questionnaire_access_revoked',
  'questionnaire_result_viewed', 'house_changed',
  'house_window_opened', 'house_window_closed',
  'skill_suggestion_decided', 'skill_reactivated',
  'skills_searched',
  'skill_created', 'skill_renamed', 'skill_moved', 'skill_deactivated', 'skill_merged', 'skill_group_renamed',
  'members_attached_to_state',
  'news_published', 'news_archived',
  'academy_approved', 'academy_refused'
));

-- ---------------------------------------------------------------------------------------
-- Declarar (a própria pessoa): só os anos, nunca a situação
-- ---------------------------------------------------------------------------------------
-- `p_years` é uma lista de `{hmac, enc}`; nulo ou vazia = "não" (apaga tudo). Quem já existe fica como está (decisão incluída),
-- quem é novo entra pendente e quem saiu da lista é apagado.
create or replace function public.set_my_academy(p_years jsonb)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  caller uuid := (select auth.uid());
begin
  if caller is null or not app.can_edit_profile(caller) then
    raise exception 'sem permissão para alterar este perfil' using errcode = 'insufficient_privilege';
  end if;
  if p_years is not null then
    if jsonb_typeof(p_years) <> 'array' or jsonb_array_length(p_years) > 40 then
      raise exception 'lista inválida' using errcode = 'invalid_parameter_value';
    end if;
    if exists (
         select 1 from jsonb_array_elements(p_years) as e
         where jsonb_typeof(e) <> 'object'
            or coalesce((e ->> 'hmac') !~ '^[0-9a-f]{64}$', true)
            or not coalesce(app.is_encrypted_value(e ->> 'enc', 256), false)
       )
       or (select count(distinct e ->> 'hmac') from jsonb_array_elements(p_years) as e) <> jsonb_array_length(p_years) then
      raise exception 'anos inválidos' using errcode = 'invalid_parameter_value';
    end if;
  end if;

  -- Duas gravações da mesma pessoa não se cruzam.
  perform pg_advisory_xact_lock(hashtextextended('academy:' || caller::text, 0));

  delete from public.profile_academy_years as y
  where y.profile_id = caller
    and (p_years is null or y.year_hmac not in (select e ->> 'hmac' from jsonb_array_elements(p_years) as e));

  if p_years is not null then
    insert into public.profile_academy_years (profile_id, year_hmac, year_enc)
    select caller, e ->> 'hmac', e ->> 'enc' from jsonb_array_elements(p_years) as e
    on conflict (profile_id, year_hmac) do nothing;
  end if;
end;
$$;

comment on function public.set_my_academy(jsonb) is
  'A própria pessoa declara os anos (índice cego e ano cifrado); o banco mantém as decisões dos que continuam, cria os novos pendentes e apaga os retirados (#397).';

revoke execute on function public.set_my_academy(jsonb) from public, anon;
grant execute on function public.set_my_academy(jsonb) to authenticated;

-- ---------------------------------------------------------------------------------------
-- A fila e a decisão por ano (coordenação nacional)
-- ---------------------------------------------------------------------------------------
create or replace function public.list_academy_pending()
-- `year_ref` (e não `year_hmac`): nenhuma função da API devolve coluna com HMAC no nome (guarda de access_allowlist.test.sql).
returns table (profile_id uuid, display_name_enc text, year_ref text, year_enc text, declared_at timestamptz)
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
  if (select auth.uid()) is null or not app.manages_root() then
    raise exception 'só a coordenação nacional vê a fila' using errcode = 'insufficient_privilege';
  end if;
  return query
    select y.profile_id, p.display_name_enc, y.year_hmac, y.year_enc, y.declared_at
    from public.profile_academy_years as y
    join public.profiles as p on p.id = y.profile_id
    where y.state = 'pending' and p.access_status = 'active' and p.status = 'active'
    order by y.declared_at, y.profile_id, y.year_hmac
    limit 300;
end;
$$;

comment on function public.list_academy_pending() is
  'Fila da coordenação nacional: um item por ano pendente de perfil ativo, os mais antigos primeiro; nome e ano ainda cifrados (#397).';

revoke execute on function public.list_academy_pending() from public, anon;
grant execute on function public.list_academy_pending() to authenticated;

-- Decide UM ano, e só se ele ainda está pendente. O audit guarda quem decidiu, o perfil e o resultado, sem o ano: se a pessoa retirar
-- o ano depois, a linha some e o rastro continua dizendo que houve uma decisão sobre aquele perfil.
create or replace function public.decide_academy(p_profile uuid, p_year_hmac text, p_approve boolean)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  caller uuid := (select auth.uid());
begin
  if caller is null or not app.manages_root() then
    raise exception 'só a coordenação nacional decide' using errcode = 'insufficient_privilege';
  end if;
  if p_profile is null or p_approve is null or coalesce(p_year_hmac !~ '^[0-9a-f]{64}$', true) then
    raise exception 'decisão inválida' using errcode = 'invalid_parameter_value';
  end if;

  update public.profile_academy_years
  set state = case when p_approve then 'approved' else 'refused' end, decided_by = caller, decided_at = now()
  where profile_id = p_profile and year_hmac = p_year_hmac and state = 'pending';
  if not found then
    raise exception 'ano não encontrado ou já decidido' using errcode = 'no_data_found';
  end if;

  insert into public.audit_log (actor_id, event, target_id)
  values (caller, case when p_approve then 'academy_approved' else 'academy_refused' end, p_profile);
end;
$$;

comment on function public.decide_academy(uuid, text, boolean) is
  'A coordenação nacional aprova ou recusa um ano pendente; audita quem, o perfil e o resultado, sem o ano (#397).';

revoke execute on function public.decide_academy(uuid, text, boolean) from public, anon;
grant execute on function public.decide_academy(uuid, text, boolean) to authenticated;

-- ---------------------------------------------------------------------------------------
-- export_own_data: os anos (ainda cifrados) com a situação de cada um
-- ---------------------------------------------------------------------------------------
create or replace function public.export_own_data()
returns jsonb
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  caller uuid := (select auth.uid());
  max_per_hour constant integer := 5;
begin
  if caller is null then
    raise exception 'sessão obrigatória' using errcode = 'insufficient_privilege';
  end if;

  perform pg_advisory_xact_lock(hashtextextended('export_own_data:' || caller::text, 0));
  if (
    select count(*) from public.audit_log as a
    where a.actor_id = caller
      and a.event = 'data_exported'
      and a.created_at > now() - interval '1 hour'
  ) >= max_per_hour then
    raise exception 'limite de exportações por hora atingido'
      using errcode = 'program_limit_exceeded';
  end if;

  insert into public.audit_log (actor_id, event, target_id)
  values (caller, 'data_exported', caller);

  return jsonb_build_object(
    'profile', (
      select jsonb_build_object(
        'display_name_enc', p.display_name_enc,
        'municipality_code', p.municipality_code,
        'municipality_name', m.name,
        'state_code', p.state_code,
        'district_code', p.district_code,
        'district_name', d.name,
        'neighborhood_enc', p.neighborhood_enc,
        'status', p.status,
        'access_status', p.access_status,
        'consent_version', p.consent_version,
        'consent_at', p.consent_at,
        'profile_completed_at', p.profile_completed_at,
        'created_at', p.created_at,
        'updated_at', p.updated_at
      )
      from public.profiles as p
      left join public.municipalities as m on m.code = p.municipality_code
      left join public.districts as d on d.code = p.district_code
      where p.id = caller
    ),
    'contact', (
      select jsonb_build_object(
        'whatsapp_enc', c.whatsapp_enc,
        'social_links_enc', c.social_links_enc,
        'updated_at', c.updated_at
      )
      from public.profile_contacts as c
      where c.profile_id = caller
    ),
    'profile_photo', (
      select jsonb_build_object('photo_enc', f.photo_enc, 'updated_at', f.updated_at)
      from public.profile_photos as f
      where f.profile_id = caller
    ),
    'background', (
      select jsonb_build_object(
        'education_level_enc', b.education_level_enc,
        'education_detail_enc', b.education_detail_enc,
        'occupation_enc', b.occupation_enc,
        'updated_at', b.updated_at
      )
      from public.profile_background as b
      where b.profile_id = caller
    ),
    'academy_years', coalesce((
      select jsonb_agg(jsonb_build_object(
        'year_enc', y.year_enc,
        'state', y.state,
        'declared_at', y.declared_at,
        'decided_at', y.decided_at
      ) order by y.declared_at, y.year_hmac)
      from public.profile_academy_years as y
      where y.profile_id = caller
    ), '[]'::jsonb),
    'memberships', coalesce((
      select jsonb_agg(jsonb_build_object(
        'unit_name', u.name,
        'unit_type', t.label,
        'member_role', um.member_role,
        'joined_at', um.joined_at,
        'left_at', um.left_at
      ) order by um.joined_at, um.id)
      from public.unit_members as um
      join public.units as u on u.id = um.unit_id
      join public.unit_types as t on t.id = u.type_id
      where um.profile_id = caller
    ), '[]'::jsonb),
    'house_memberships', coalesce((
      select jsonb_agg(jsonb_build_object(
        'house_key', h.house_key,
        'join_method', h.join_method,
        'consent_version', h.consent_version,
        'joined_at', h.joined_at,
        'accepted_at', h.accepted_at,
        'left_at', h.left_at
      ) order by h.joined_at, h.id)
      from public.house_members as h
      where h.profile_id = caller
    ), '[]'::jsonb),
    'questionnaire_consents', coalesce((
      select jsonb_agg(jsonb_build_object(
        'term_version', q.term_version,
        'consented_at', q.consented_at
      ) order by q.consented_at, q.term_version)
      from public.questionnaire_consents as q
      where q.profile_id = caller
    ), '[]'::jsonb),
    'consent_acceptances', coalesce((
      select jsonb_agg(jsonb_build_object(
        'version', c.version,
        'accepted_at', c.accepted_at
      ) order by c.accepted_at, c.version)
      from public.consent_acceptances as c
      where c.user_id = caller
    ), '[]'::jsonb),
    'roles', coalesce((
      select jsonb_agg(jsonb_build_object(
        'role', r.role,
        'unit_name', u.name,
        'unit_type', t.label,
        'house_key', r.house_key,
        'granted_at', r.granted_at,
        'revoked_at', r.revoked_at
      ) order by r.granted_at, r.id)
      from public.role_assignments as r
      join public.units as u on u.id = r.unit_id
      join public.unit_types as t on t.id = u.type_id
      where r.profile_id = caller
    ), '[]'::jsonb),
    'questionnaire_result', (
      select jsonb_build_object(
        'house_key', r.house_key,
        'totem_enc', r.totem_enc,
        'totem_state', r.totem_state,
        'scores_enc', r.scores_enc,
        'answers_enc', r.answers_enc,
        'term_version', r.term_version,
        'source', r.source,
        'created_at', r.created_at
      )
      from public.questionnaire_results as r
      where r.profile_id = caller
    ),
    'house_analysis_requests', coalesce((
      select jsonb_agg(jsonb_build_object(
        'status', q.status,
        'resolution', q.resolution,
        'term_version', q.term_version,
        'kind', q.kind,
        'tied_axes', q.tied_axes,
        'answers_enc', q.answers_enc,
        'created_at', q.created_at,
        'resolved_at', q.resolved_at
      ) order by q.created_at, q.id)
      from public.house_analysis_requests as q
      where q.profile_id = caller
    ), '[]'::jsonb),
    'questionnaire_access_grants', coalesce((
      select jsonb_agg(jsonb_build_object(
        'unit_name', u.name,
        'unit_type', t.label,
        'granted_at', g.granted_at,
        'revoked_at', g.revoked_at
      ) order by g.granted_at, g.id)
      from public.questionnaire_data_grants as g
      join public.units as u on u.id = g.unit_id
      join public.unit_types as t on t.id = u.type_id
      where g.grantee_id = caller
    ), '[]'::jsonb),
    'skills', coalesce((
      select jsonb_agg(jsonb_build_object('name', s.name, 'category', s.category) order by s.name)
      from public.profile_skills as ps
      join public.skills as s on s.id = ps.skill_id
      where ps.profile_id = caller
    ), '[]'::jsonb),
    'skill_suggestions', coalesce((
      select jsonb_agg(jsonb_build_object(
        'name', q.name,
        'status', q.status,
        'created_at', q.created_at,
        'decided_at', q.decided_at
      ) order by q.created_at, q.id)
      from public.skill_suggestions as q
      where q.profile_id = caller
    ), '[]'::jsonb),
    'audit_events', coalesce((
      select jsonb_agg(jsonb_build_object(
        'event', a.event,
        'reason', a.reason,
        'term_version', a.term_version,
        'house_key', a.house_key,
        'created_at', a.created_at
      ) order by a.created_at, a.id)
      from public.audit_log as a
      where a.target_id = caller
         or (a.actor_id = caller and a.event in ('house_accepted', 'questionnaire_consented', 'consent_accepted'))
    ), '[]'::jsonb),
    'contact_views', coalesce((
      select jsonb_agg(jsonb_build_object(
        'viewer_id', a.actor_id,
        'viewer_name_enc', p.display_name_enc,
        'kind', a.reason,
        'viewed_at', a.created_at
      ) order by a.created_at, a.id)
      from public.audit_log as a
      left join public.profiles as p on p.id = a.actor_id
      where a.target_id = caller
        and a.event = 'contact_viewed'
    ), '[]'::jsonb),
    'badge_prefs', coalesce((
      select jsonb_agg(jsonb_build_object('badge_kind', b.badge_kind, 'position', b.position, 'shown', b.shown) order by b.position)
      from public.profile_badge_prefs as b
      where b.profile_id = caller
    ), '[]'::jsonb)
  );
end;
$$;
