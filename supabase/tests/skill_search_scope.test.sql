-- Busca por habilidade fora da gestão nacional (issue #415): o escopo passou de `can_view_profile` em cada candidato para
-- o conjunto `app.visible_people()`. Aqui o resultado NOVO é comparado com o ANTIGO (o corpo anterior, copiado abaixo, sem
-- a auditoria e o limite) nos mesmos papéis e casos de borda do #421, em todas as combinações de filtro e página a página.
-- Única diferença querida: quem não coordena nada recebe lista vazia sem que `profile_skills` seja lida. Pessoas fictícias.
begin;
create extension if not exists pgtap with schema extensions;

select plan(21);

create temp table unit_ids (slug text primary key, id uuid not null);
insert into unit_ids select path::text, id from public.units where path::text in ('br', 'br.sp', 'br.mg');
create function pg_temp.unit(p_path text) returns uuid language sql stable as $$ select id from unit_ids where slug = p_path $$;

create temp table people (name text primary key, id uuid not null unique, mun int not null);
insert into people select t.name, ('00000000-0000-0000-0000-000000004' || t.n)::uuid, t.mun
from (values
  ('root_mgr', '150', 3550308),
  ('sp_mgr',   '151', 3550308),
  ('sp_mon',   '152', 3550308),
  ('spk',      '153', 3550308), -- porta-voz de SP
  ('hc',       '154', 3550308), -- só coordenador de casa
  ('ex_mgr',   '155', 3550308), -- papel revogado
  ('susp_mgr', '156', 3550308), -- gestor com a conta suspensa
  ('plain',    '157', 3550308),
  ('sp1',      '158', 3550308), -- na equipe de SP
  ('sp2',      '159', 3550308),
  ('sp_ended', '160', 3550308), -- vínculo encerrado
  ('nounit',   '161', 3550308), -- sem vínculo nenhum
  ('sp_susp',  '162', 3550308),
  ('p_wait',   '163', 3550308),
  ('mg1',      '164', 3106200), -- casa coordenada com o papel em SP (fora do território)
  ('mg_ok',    '165', 3106200), -- casa coordenada em MG
  ('mg_pend',  '166', 3106200), -- participação não aceita
  ('mg_left',  '167', 3106200)  -- participação encerrada
) as t(name, n, mun);
create function pg_temp.person(p_name text) returns uuid language sql stable as $$ select id from people where name = p_name $$;
create function pg_temp.login(p_name text) returns void language sql as $$
  select set_config('request.jwt.claims', json_build_object('sub', pg_temp.person(p_name), 'role', 'authenticated')::text, true);
$$;

insert into auth.users (id, email) select id, name || '.415@exemplo.invalid' from people;
insert into public.municipalities (code, name, state_code) values (3106200, 'Belo Horizonte', 'MG') on conflict (code) do nothing;
insert into public.profiles (id, display_name_enc, municipality_code, consent_version)
select id, 'v1.AAAAAAAAAAAAAAAA.BBBBBBBBBBBBBBBBBBBBBB', mun, 'v1' from people;
insert into public.consent_acceptances (user_id, version) select id, app.current_consent_version() from people on conflict do nothing;
update public.profiles set access_status = 'active', status = 'active' where id in (select id from people);
insert into public.houses (key, active) select 'g-' || id::text, true from people on conflict do nothing;
insert into public.house_members (profile_id, house_key, join_method, accepted_at)
select id, 'g-' || id::text, 'self', now() from people on conflict do nothing;

insert into public.role_assignments (profile_id, role, unit_id) values
  (pg_temp.person('root_mgr'), 'manager', pg_temp.unit('br')),
  (pg_temp.person('sp_mgr'), 'manager', pg_temp.unit('br.sp')),
  (pg_temp.person('sp_mon'), 'monitor', pg_temp.unit('br.sp')),
  (pg_temp.person('spk'), 'spokesperson', pg_temp.unit('br.sp')),
  (pg_temp.person('ex_mgr'), 'manager', pg_temp.unit('br.sp')),
  (pg_temp.person('susp_mgr'), 'manager', pg_temp.unit('br.sp'));
insert into public.role_assignments (profile_id, role, unit_id, house_key)
select pg_temp.person('hc'), 'house_coordinator', pg_temp.unit(t.unit), 'g-' || pg_temp.person(t.target)::text
from (values ('mg_ok', 'br.mg'), ('mg_pend', 'br.mg'), ('mg_left', 'br.mg'), ('mg1', 'br.sp')) as t(target, unit);
update public.role_assignments set revoked_at = now() where profile_id = pg_temp.person('ex_mgr');
update public.profiles set status = 'suspended' where id in (pg_temp.person('sp_susp'), pg_temp.person('susp_mgr'));
update public.profiles set access_status = 'waitlisted' where id = pg_temp.person('p_wait');
update public.unit_members set left_at = now() where profile_id = pg_temp.person('sp_ended') and left_at is null;
delete from public.unit_members where profile_id = pg_temp.person('nounit');
update public.house_members set accepted_at = null where profile_id = pg_temp.person('mg_pend');
update public.house_members set left_at = now() where profile_id = pg_temp.person('mg_left');

-- Uma equipe em SP com sp1.
insert into public.units (type_id, parent_id, slug, name, state_code, path)
select t.id, pg_temp.unit('br.sp'), 'team_415', 'Equipe teste 415', null, 'br.sp.team_415'::extensions.ltree
from public.unit_types as t where t.key = 'team';
create temp table team (id uuid not null);
insert into team select id from public.units where slug = 'team_415';
update public.unit_members set left_at = now() where profile_id = pg_temp.person('sp1') and left_at is null;
insert into public.unit_members (unit_id, profile_id) select id, pg_temp.person('sp1') from team;

-- Todo mundo tem a habilidade 1; os de id par têm também a 2 (para o E e para a ordem por quantidade em comum).
create temp table sk (n int primary key, id uuid not null);
with ins as (
  insert into public.skills (name, category) select 'Escopo teste ' || g, 'Grupo escopo' from generate_series(1, 2) as g returning id, name
)
insert into sk select (regexp_replace(name, '\D', '', 'g'))::int, id from ins;
create function pg_temp.sk(p int) returns uuid language sql stable as $$ select id from sk where n = p $$;
insert into public.profile_skills (profile_id, skill_id) select id, pg_temp.sk(1) from people;
insert into public.profile_skills (profile_id, skill_id) select id, pg_temp.sk(2) from people where right(id::text, 1) in ('0', '2', '4', '6', '8');

-- A busca ANTIGA, como estava em 20261128120000_skill_search.sql (sem auditoria, trava e limite).
create function pg_temp.old_search(
  p_skill_ids uuid[], p_mode text, p_state text, p_municipality integer, p_district integer, p_unit uuid,
  p_no_team boolean, p_limit integer, p_after_common integer, p_after_id uuid
)
returns table (
  profile_id uuid, display_name_enc text, state_code text, municipality_code integer, team_name text,
  common_count integer, skill_ids uuid[]
)
language sql security definer set search_path = '' as $$
  with hits as (
    select ps.profile_id as pid, count(*)::integer as common
    from public.profile_skills as ps
    where ps.skill_id = any (p_skill_ids)
    group by ps.profile_id
    having p_mode = 'any' or count(*) = cardinality(p_skill_ids)
  )
  select p.id, p.display_name_enc, p.state_code::text, p.municipality_code, team.name, h.common,
    array(select s.skill_id from public.profile_skills as s where s.profile_id = p.id order by s.skill_id)
  from hits as h
  join public.profiles as p on p.id = h.pid
  left join lateral (
    select u.name
    from public.unit_members as m
    join public.units as u on u.id = m.unit_id
    join public.unit_types as t on t.id = u.type_id
    where m.profile_id = p.id and m.left_at is null and t.is_team
    limit 1
  ) as team on true
  where app.is_active_member()
    and app.is_active_profile(p.id)
    and (p_state is null or p.state_code = p_state)
    and (p_municipality is null or p.municipality_code = p_municipality)
    and (p_district is null or p.district_code = p_district)
    and (p_unit is null or exists (
      select 1 from public.unit_members as m where m.profile_id = p.id and m.left_at is null and m.unit_id = p_unit
    ))
    and (not coalesce(p_no_team, false) or team.name is null)
    and (p_after_common is null or p_after_id is null or h.common < p_after_common or (h.common = p_after_common and p.id > p_after_id))
    and (app.manages_root() or app.can_view_profile(p.id))
  order by h.common desc, p.id
  limit greatest(1, least(coalesce(p_limit, 20), 50)) + 1
$$;

-- A busca nova numa subtransação desfeita: devolve as linhas sem gastar o limite de 60 por hora (a auditoria só aceita
-- inserções, então não dá para esvaziá-la entre as combinações).
create function pg_temp.new_rows(
  p_ids uuid[], p_mode text, p_state text, p_mun integer, p_unit uuid, p_no_team boolean, p_limit integer,
  p_ac integer, p_ai uuid
) returns jsonb language plpgsql as $$
declare
  rows jsonb;
begin
  begin
    select coalesce(jsonb_agg(to_jsonb(r)), '[]') into rows
    from public.search_people_by_skills(p_ids, p_mode, p_state, p_mun, null, p_unit, p_no_team, p_limit, p_ac, p_ai) as r;
    raise exception 'desfaz' using errcode = 'P0415';
  exception when sqlstate 'P0415' then null;
  end;
  return rows;
end;
$$;

-- Compara nova e antiga em todas as combinações, com a ordem das linhas, e página a página (1 por página).
create function pg_temp.differences(p_login text) returns integer language plpgsql as $$
declare
  c record;
  old_rows jsonb;
  fresh jsonb;
  after_common integer;
  after_id uuid;
  bad integer := 0;
begin
  perform pg_temp.login(p_login);
  for c in
    select m.mode, m.ids, s.state, s.mun, u.unit, n.no_team
    from (values ('any', array[pg_temp.sk(1)]), ('any', array[pg_temp.sk(1), pg_temp.sk(2)]), ('all', array[pg_temp.sk(1), pg_temp.sk(2)])) as m(mode, ids)
    cross join (values (null::text, null::integer), ('SP', null), ('MG', 3106200), (null, 3106200)) as s(state, mun)
    cross join (select null::uuid as unit union all select id from team union all select pg_temp.unit('br.sp')) as u
    cross join (values (false), (true)) as n(no_team)
  loop
    select coalesce(jsonb_agg(to_jsonb(r)), '[]') into old_rows
    from pg_temp.old_search(c.ids, c.mode, c.state, c.mun, null, c.unit, c.no_team, 50, null, null) as r;
    fresh := pg_temp.new_rows(c.ids, c.mode, c.state, c.mun, c.unit, c.no_team, 50, null, null);
    if old_rows is distinct from fresh then bad := bad + 1; end if;
  end loop;

  after_common := null; after_id := null;
  for i in 1 .. 30 loop
    select coalesce(jsonb_agg(to_jsonb(r)), '[]') into old_rows
    from pg_temp.old_search(array[pg_temp.sk(1), pg_temp.sk(2)], 'any', null, null, null, null, false, 1, after_common, after_id) as r;
    fresh := pg_temp.new_rows(array[pg_temp.sk(1), pg_temp.sk(2)], 'any', null, null, null, false, 1, after_common, after_id);
    if old_rows is distinct from fresh then bad := bad + 1; end if;
    exit when jsonb_array_length(old_rows) < 2;
    after_common := (old_rows -> 0 ->> 'common_count')::integer;
    after_id := (old_rows -> 0 ->> 'profile_id')::uuid;
  end loop;
  return bad;
end;
$$;

-- Quem do fixture a busca (habilidade 1) devolve para esta pessoa.
create function pg_temp.sees(p_login text) returns text[] language plpgsql as $$
begin
  perform pg_temp.login(p_login);
  return coalesce((
    select array_agg(p.name order by p.name)
    from public.search_people_by_skills(array[pg_temp.sk(1)], 'any', null, null, null, null, false, 50) as r
    join people as p on p.id = r.profile_id
  ), '{}');
end;
$$;

-- ---------------------------------------------------------------------------------------
-- Equivalência com a busca antiga
-- ---------------------------------------------------------------------------------------
select is(pg_temp.differences('root_mgr'), 0, 'gestão nacional: mesmo resultado');
select is(pg_temp.differences('sp_mgr'), 0, 'gestor de SP: mesmo resultado');
select is(pg_temp.differences('sp_mon'), 0, 'monitor: mesmo resultado');
select is(pg_temp.differences('spk'), 0, 'porta-voz: mesmo resultado');
select is(pg_temp.differences('hc'), 0, 'coordenador de casa nas bordas: mesmo resultado');
select is(pg_temp.differences('susp_mgr'), 0, 'gestor suspenso: mesmo resultado (vazio)');
select is(pg_temp.differences('p_wait'), 0, 'na fila de espera: mesmo resultado (vazio)');
insert into public.role_assignments (profile_id, role, unit_id, house_key)
values (pg_temp.person('sp_mgr'), 'house_coordinator', pg_temp.unit('br.mg'), 'g-' || pg_temp.person('mg_ok')::text);
select is(pg_temp.differences('sp_mgr'), 0, 'gestor de SP que também coordena casa em MG: mesmo resultado');

-- A equivalência não é entre duas listas vazias: o que cada papel de fato acha.
select ok(pg_temp.sees('root_mgr') @> array['mg1', 'mg_pend', 'nounit', 'sp_ended'], 'a nacional acha inclusive quem não tem vínculo');
select ok(pg_temp.sees('sp_mgr') @> array['sp1', 'sp2', 'mg_ok'] and not pg_temp.sees('sp_mgr') && array['mg1', 'sp_ended', 'nounit', 'sp_susp', 'p_wait'],
  'gestor de SP: o território e a casa coordenada, sem encerrados, sem unidade, suspensos e espera');
select ok(pg_temp.sees('spk') @> array['sp1', 'sp2'], 'porta-voz de SP acha quem é de SP');
select ok(pg_temp.sees('hc') @> array['mg_ok'] and not pg_temp.sees('hc') && array['mg1', 'mg_pend', 'mg_left', 'sp2'],
  'coordenador de casa: só a casa dele, dentro do território, com participação aceita e aberta');
select is(pg_temp.sees('susp_mgr'), '{}'::text[], 'gestor suspenso não acha ninguém');

-- ---------------------------------------------------------------------------------------
-- Quem não coordena nada sai antes de buscar (a busca antiga devolvia a própria pessoa, depois de varrer todos)
-- ---------------------------------------------------------------------------------------
create function pg_temp.skill_reads() returns bigint language sql as $$
  select coalesce(sum(coalesce(seq_scan, 0) + coalesce(idx_scan, 0)), 0)::bigint
  from pg_stat_xact_user_tables where relid = 'public.profile_skills'::regclass
$$;
create temp table reads (before bigint);

insert into reads select pg_temp.skill_reads();
select is(pg_temp.sees('plain'), '{}'::text[], 'membro sem papel: lista vazia');
select is(pg_temp.skill_reads() - (select before from reads), 0::bigint, 'e sem ler profile_skills');
select is((select count(*)::int from public.audit_log where actor_id = pg_temp.person('plain') and event = 'skills_searched'), 1,
  'a tentativa continua auditada (e contada no limite por hora)');
update reads set before = pg_temp.skill_reads();
select is(pg_temp.sees('ex_mgr'), '{}'::text[], 'papel revogado: lista vazia');
select is(pg_temp.skill_reads() - (select before from reads), 0::bigint, 'também sem ler profile_skills');
update reads set before = pg_temp.skill_reads();
select ok(cardinality(pg_temp.sees('hc')) > 0, 'o coordenador de casa busca');
select ok(pg_temp.skill_reads() > (select before from reads), 'o contador de leituras funciona: quem coordena lê profile_skills');

-- O papel passa a valer na hora.
insert into public.role_assignments (profile_id, role, unit_id) values (pg_temp.person('plain'), 'monitor', pg_temp.unit('br.sp'));
select ok(pg_temp.sees('plain') @> array['sp2'], 'ao ganhar papel, a busca passa a achar');

select * from finish();
rollback;
