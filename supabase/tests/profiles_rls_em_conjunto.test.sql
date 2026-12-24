-- Leitura de perfis em conjunto (#414): a política de `profiles` e a de `profile_skills` conferem a linha contra
-- `app.visible_profile_ids()`, calculado uma vez por consulta, em vez de chamar `can_view_profile` linha a linha. A regra
-- NÃO muda: para cada pessoa que lê (membro, gestores, monitor, coordenador de casa, quem está na espera, suspensa), o
-- conjunto é exatamente o de `can_view_profile`, e o que a RLS devolve é esse conjunto. Pessoas fictícias.
begin;
create extension if not exists pgtap with schema extensions;

select plan(48);

create temp table unit_ids (slug text primary key, id uuid not null);
insert into unit_ids select path::text, id from public.units where path::text in ('br', 'br.sp', 'br.mg');
create function pg_temp.unit(p_path text) returns uuid language sql stable as $$ select id from unit_ids where slug = p_path $$;

create temp table people (name text primary key, id uuid not null unique, mun int not null);
insert into people values
  ('root_mgr', '00000000-0000-0000-0000-000000000a01', 3550308),
  ('sp_mgr',   '00000000-0000-0000-0000-000000000a02', 3550308),
  ('sp_mon',   '00000000-0000-0000-0000-000000000a03', 3550308),
  ('plain',    '00000000-0000-0000-0000-000000000a04', 3550308),
  ('sp1',      '00000000-0000-0000-0000-000000000a05', 3550308),
  ('mg1',      '00000000-0000-0000-0000-000000000a06', 3106200),
  ('sp_susp',  '00000000-0000-0000-0000-000000000a07', 3550308),
  ('p_wait',   '00000000-0000-0000-0000-000000000a08', 3550308),
  ('hc',       '00000000-0000-0000-0000-000000000a09', 3550308);
insert into auth.users (id, email) select id, name || '.conjunto@exemplo.invalid' from people;
create function pg_temp.person(p_name text) returns uuid language sql stable as $$ select id from people where name = p_name $$;
create function pg_temp.login(p_name text) returns void language sql as $$
  select set_config('request.jwt.claims', json_build_object('sub', pg_temp.person(p_name), 'role', 'authenticated')::text, true);
$$;

insert into public.municipalities (code, name, state_code) values (3106200, 'Belo Horizonte', 'MG') on conflict (code) do nothing;
insert into public.profiles (id, display_name_enc, municipality_code, consent_version)
select id, 'v1.AAAAAAAAAAAAAAAA.BBBBBBBBBBBBBBBBBBBBBB', mun, 'v1' from people;
insert into public.consent_acceptances (user_id, version) select id, app.current_consent_version() from people on conflict do nothing;
update public.profiles set access_status = 'active', status = 'active', profile_completed_at = now()
where id in (select id from people) and id <> pg_temp.person('p_wait');
update public.profiles set access_status = 'waitlisted' where id = pg_temp.person('p_wait');
update public.profiles set status = 'suspended' where id = pg_temp.person('sp_susp');
insert into public.role_assignments (profile_id, role, unit_id) values
  (pg_temp.person('root_mgr'), 'manager', pg_temp.unit('br')),
  (pg_temp.person('sp_mgr'), 'manager', pg_temp.unit('br.sp')),
  (pg_temp.person('sp_mon'), 'monitor', pg_temp.unit('br.sp'));
insert into public.houses (key, active) select 'c-' || id::text, true from people on conflict do nothing;
insert into public.house_members (profile_id, house_key, join_method, accepted_at)
select id, 'c-' || id::text, 'self', now() from people where name <> 'p_wait' on conflict do nothing;
-- Coordenador da casa de mg1, com território em MG.
insert into public.role_assignments (profile_id, role, unit_id, house_key)
values (pg_temp.person('hc'), 'house_coordinator', pg_temp.unit('br.mg'), 'c-' || pg_temp.person('mg1')::text);

create temp table sk (id uuid not null);
with ins as (insert into public.skills (name, category) values ('Conjunto teste', 'Grupo conjunto') returning id) insert into sk select id from ins;
insert into public.profile_skills (profile_id, skill_id) select p.id, sk.id from people as p cross join sk;

-- Todos os perfis do banco (lidos como postgres, sem RLS): a base para comparar.
create temp table all_profiles as select id from public.profiles;
-- Vínculos de unidade (#418): o que a política antiga daria (calculado sem RLS).
create function pg_temp.expected_links() returns setof uuid language sql stable security definer set search_path = '' as $$
  select m.id from public.unit_members as m
  where (m.profile_id = (select auth.uid()) and app.is_active_member())
     or (app.can_manage_unit(m.unit_id) and app.is_active_profile(m.profile_id))
$$;
create function pg_temp.links_diff() returns integer language sql as $$
  with a as (select pg_temp.expected_links() as id), b as (select id from public.unit_members)
  select ((select count(*) from (select * from a except select * from b) as x)
        + (select count(*) from (select * from b except select * from a) as y))::integer
$$;
grant execute on function pg_temp.expected_links() to authenticated;
grant select on people, unit_ids, sk, all_profiles to authenticated;

-- Diferença entre o conjunto de `can_view_profile` e o de `visible_profile_ids`, sobre todos os perfis.
create function pg_temp.set_differences() returns integer language sql as $$
  with a as (select id from all_profiles where app.can_view_profile(id)),
       b as (select id from all_profiles where id in (select app.visible_profile_ids()))
  select ((select count(*) from (select * from a except select * from b) as x)
        + (select count(*) from (select * from b except select * from a) as y))::integer
$$;
-- Diferença entre o que a RLS devolve (em profiles e em profile_skills) e o conjunto de `can_view_profile`.
create function pg_temp.rls_differences() returns integer language sql as $$
  with a as (select id from all_profiles where app.can_view_profile(id)),
       p as (select id from public.profiles),
       s as (select distinct profile_id as id from public.profile_skills where skill_id in (select id from sk)),
       a_sk as (select id from a where id in (select id from people))
  select ((select count(*) from (select * from a except select * from p) as x)
        + (select count(*) from (select * from p except select * from a) as y)
        + (select count(*) from (select * from a_sk except select * from s) as z)
        + (select count(*) from (select * from s except select * from a_sk) as w))::integer
$$;

set local role authenticated;

select pg_temp.login('root_mgr');
select ok(cardinality(array(select pg_temp.expected_links())) > 0, 'vínculos em conjunto: a regra dá linhas (a comparação não é entre dois vazios)');
select is(pg_temp.links_diff(), 0, 'vínculos em conjunto, nacional: a RLS devolve o conjunto da regra antiga');
select is(pg_temp.set_differences(), 0, 'nacional: visible_profile_ids é o conjunto de can_view_profile');
select is(pg_temp.rls_differences(), 0, 'nacional: a RLS de profiles e de profile_skills devolve esse conjunto');
select pg_temp.login('sp_mgr');
select ok(cardinality(array(select pg_temp.expected_links())) > 0, 'vínculos em conjunto: a regra dá linhas (a comparação não é entre dois vazios)');
select is(pg_temp.links_diff(), 0, 'vínculos em conjunto, gestor de SP: a RLS devolve o conjunto da regra antiga');
select is(pg_temp.set_differences(), 0, 'gestor de SP: mesmo conjunto');
select is(pg_temp.rls_differences(), 0, 'gestor de SP: a RLS devolve esse conjunto');
select pg_temp.login('sp_mon');
select ok(cardinality(array(select pg_temp.expected_links())) > 0, 'vínculos em conjunto: a regra dá linhas (a comparação não é entre dois vazios)');
select is(pg_temp.links_diff(), 0, 'vínculos em conjunto, monitor de SP: a RLS devolve o conjunto da regra antiga');
select is(pg_temp.set_differences(), 0, 'monitor de SP: mesmo conjunto');
select is(pg_temp.rls_differences(), 0, 'monitor de SP: a RLS devolve esse conjunto');
select pg_temp.login('hc');
select ok(cardinality(array(select pg_temp.expected_links())) > 0, 'vínculos em conjunto: a regra dá linhas (a comparação não é entre dois vazios)');
select is(pg_temp.links_diff(), 0, 'vínculos em conjunto, coordenador de casa: a RLS devolve o conjunto da regra antiga');
select is(pg_temp.set_differences(), 0, 'coordenador de casa: mesmo conjunto');
select is(pg_temp.rls_differences(), 0, 'coordenador de casa: a RLS devolve esse conjunto');
select pg_temp.login('plain');
select ok(cardinality(array(select pg_temp.expected_links())) > 0, 'vínculos em conjunto: a regra dá linhas (a comparação não é entre dois vazios)');
select is(pg_temp.links_diff(), 0, 'vínculos em conjunto, membro sem papel: a RLS devolve o conjunto da regra antiga');
select is(pg_temp.set_differences(), 0, 'membro sem papel: mesmo conjunto');
select is(pg_temp.rls_differences(), 0, 'membro sem papel: a RLS devolve esse conjunto');
select pg_temp.login('p_wait');
select is_empty($$ select pg_temp.expected_links() $$, 'vínculos em conjunto: vazio é o certo, pela regra (quem não é membro ativo não lê nem o próprio)');
select is(pg_temp.links_diff(), 0, 'vínculos em conjunto, pessoa na espera: a RLS devolve o conjunto da regra antiga');
select is(pg_temp.set_differences(), 0, 'pessoa na espera: mesmo conjunto');
select is(pg_temp.rls_differences(), 0, 'pessoa na espera: a RLS devolve esse conjunto');
select pg_temp.login('sp_susp');
select is_empty($$ select pg_temp.expected_links() $$, 'vínculos em conjunto: vazio é o certo, pela regra (quem não é membro ativo não lê nem o próprio)');
select is(pg_temp.links_diff(), 0, 'vínculos em conjunto, pessoa suspensa: a RLS devolve o conjunto da regra antiga');
select is(pg_temp.set_differences(), 0, 'pessoa suspensa: mesmo conjunto');
select is(pg_temp.rls_differences(), 0, 'pessoa suspensa: a RLS devolve esse conjunto');

-- O que cada um vê, de fato (casos negados inclusive).
select pg_temp.login('plain');
select is((select array_agg(id) from public.profiles), array[pg_temp.person('plain')], 'o membro sem papel vê só a si mesmo');
select pg_temp.login('p_wait');
select is((select array_agg(id) from public.profiles), array[pg_temp.person('p_wait')], 'quem está na espera vê só a si mesmo');
select pg_temp.login('sp_mgr');
select is((select count(*) from public.profiles where id = pg_temp.person('mg1'))::integer, 0, 'o gestor de SP não vê quem é de MG');
select is((select count(*) from public.profiles where id = pg_temp.person('sp_susp'))::integer, 0, 'nem a pessoa suspensa do próprio escopo');
select pg_temp.login('hc');
select is((select count(*) from public.profiles where id = pg_temp.person('mg1'))::integer, 1, 'o coordenador vê a pessoa da casa no território');
select pg_temp.login(null);
select is((select count(*) from public.profiles)::integer, 0, 'sem login (sub vazio), nenhuma linha');

-- Bordas, no nível da política (o que o `select` devolve como authenticated). O gatilho do perfil abre o vínculo no
-- estado: o fixture o fecha ou apaga depois.
reset role;
insert into people values
  ('spk',      '00000000-0000-0000-0000-000000000b01', 3550308), -- porta-voz de SP
  ('sp_ended', '00000000-0000-0000-0000-000000000b02', 3550308), -- vínculo de unidade encerrado
  ('nounit',   '00000000-0000-0000-0000-000000000b03', 3550308), -- sem vínculo de unidade
  ('hc2',      '00000000-0000-0000-0000-000000000b04', 3550308), -- coordenador de casa com território em MG
  ('mg_ok',    '00000000-0000-0000-0000-000000000b05', 3106200), -- casa coordenada, dentro do território
  ('sp_out',   '00000000-0000-0000-0000-000000000b06', 3550308); -- casa coordenada, fora do território (SP)
insert into auth.users (id, email) select id, name || '.conjunto@exemplo.invalid' from people where id::text like '%-000000000b0%';
insert into public.profiles (id, display_name_enc, municipality_code, consent_version)
select id, 'v1.AAAAAAAAAAAAAAAA.BBBBBBBBBBBBBBBBBBBBBB', mun, 'v1' from people where id::text like '%-000000000b0%';
insert into public.consent_acceptances (user_id, version) select id, app.current_consent_version() from people where id::text like '%-000000000b0%' on conflict do nothing;
update public.profiles set access_status = 'active', status = 'active', profile_completed_at = now()
where id in (select id from people where id::text like '%-000000000b0%');
insert into public.houses (key, active) select 'c-' || id::text, true from people where id::text like '%-000000000b0%' on conflict do nothing;
insert into public.house_members (profile_id, house_key, join_method, accepted_at)
select id, 'c-' || id::text, 'self', now() from people where id::text like '%-000000000b0%' on conflict do nothing;
insert into public.profile_skills (profile_id, skill_id) select p.id, sk.id from people as p cross join sk where p.id::text like '%-000000000b0%';
update public.unit_members set left_at = now() where profile_id = pg_temp.person('sp_ended') and left_at is null;
delete from public.unit_members where profile_id = pg_temp.person('nounit');
insert into public.role_assignments (profile_id, role, unit_id) values (pg_temp.person('spk'), 'spokesperson', pg_temp.unit('br.sp'));
insert into public.role_assignments (profile_id, role, unit_id, house_key)
select pg_temp.person('hc2'), 'house_coordinator', pg_temp.unit('br.mg'), 'c-' || pg_temp.person(t)::text from unnest(array['mg_ok', 'sp_out']) as t;
insert into all_profiles select id from people where id::text like '%-000000000b0%';
set local role authenticated;

select pg_temp.login('spk');
select ok(cardinality(array(select pg_temp.expected_links())) > 0, 'vínculos em conjunto: a regra dá linhas (a comparação não é entre dois vazios)');
select is(pg_temp.links_diff(), 0, 'vínculos em conjunto, porta-voz: a RLS devolve o conjunto da regra antiga');
select is(pg_temp.rls_differences(), 0, 'porta-voz: a RLS devolve o conjunto de can_view_profile');
select is((select count(*) from public.profiles where id = pg_temp.person('sp1'))::integer, 1, 'o porta-voz de SP vê quem é de SP');
select pg_temp.login('sp_mgr');
select ok(cardinality(array(select pg_temp.expected_links())) > 0, 'vínculos em conjunto: a regra dá linhas (a comparação não é entre dois vazios)');
select is(pg_temp.links_diff(), 0, 'vínculos em conjunto, gestor de SP com vínculo encerrado e pessoa sem unidade: mesmo conjunto');
select is(pg_temp.rls_differences(), 0, 'gestor de SP com vínculo encerrado e pessoa sem unidade: a RLS devolve o conjunto');
select is((select count(*) from public.profiles where id = pg_temp.person('sp_ended'))::integer, 0, 'vínculo de unidade encerrado não conta');
select is((select count(*) from public.profile_skills where profile_id = pg_temp.person('nounit'))::integer, 0, 'pessoa sem unidade não aparece (nem as habilidades) para o gestor de estado');
select pg_temp.login('hc2');
select ok(cardinality(array(select pg_temp.expected_links())) > 0, 'vínculos em conjunto: a regra dá linhas (a comparação não é entre dois vazios)');
select is(pg_temp.links_diff(), 0, 'vínculos em conjunto, coordenador de casa nas bordas: a RLS devolve o conjunto da regra antiga');
select is(pg_temp.rls_differences(), 0, 'coordenador de casa nas bordas: a RLS devolve o conjunto');
select is((select count(*) from public.profiles where id = pg_temp.person('mg_ok'))::integer, 1, 'a casa coordenada dentro do território aparece');
select is((select count(*) from public.profiles where id = pg_temp.person('sp_out'))::integer, 0, 'a casa coordenada fora do território não aparece');

reset role;
select * from finish();
rollback;
