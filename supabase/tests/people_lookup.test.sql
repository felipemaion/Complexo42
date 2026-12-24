-- Busca de pessoas por nome e por e-mail (issue #420). O nome é cifrado: o banco só entrega os candidatos do escopo de
-- quem busca (o servidor decifra e filtra; o termo nunca chega aqui). O e-mail é exato, dentro do escopo, com a mesma
-- resposta vazia para fora do escopo e inexistente. Só gestor; auditado sem o termo; 60 buscas por hora. Pessoas fictícias.
begin;
create extension if not exists pgtap with schema extensions;

select plan(43);

create temp table unit_ids (slug text primary key, id uuid not null);
insert into unit_ids select path::text, id from public.units where path::text in ('br', 'br.sp', 'br.mg');
create function pg_temp.unit(p_path text) returns uuid language sql stable as $$ select id from unit_ids where slug = p_path $$;

create temp table people (name text primary key, id uuid not null unique, email text not null, mun int not null);
insert into people values
  ('root_mgr', '00000000-0000-0000-0000-0000000004f1', 'root.mgr@exemplo.org', 3550308),
  ('sp_mgr',   '00000000-0000-0000-0000-0000000004f2', 'sp.mgr@exemplo.org',   3550308),
  ('sp_mon',   '00000000-0000-0000-0000-0000000004f9', 'sp.mon@exemplo.org',   3550308), -- monitor, não é gestor
  ('plain',    '00000000-0000-0000-0000-0000000004f3', 'plain@exemplo.org',    3550308),
  ('sp1',      '00000000-0000-0000-0000-0000000004f4', 'sp1@exemplo.org',      3550308),
  ('mg1',      '00000000-0000-0000-0000-0000000004f6', 'mg1@exemplo.org',      3106200),
  ('sp_susp',  '00000000-0000-0000-0000-0000000004f7', 'sp.susp@exemplo.org',  3550308),
  ('p_wait',   '00000000-0000-0000-0000-0000000004f8', 'p.wait@exemplo.org',   3550308);
insert into auth.users (id, email) select id, email from people;
create function pg_temp.person(p_name text) returns uuid language sql stable as $$ select id from people where name = p_name $$;
create function pg_temp.login(p_name text) returns void language sql as $$
  select set_config('request.jwt.claims', json_build_object('sub', pg_temp.person(p_name), 'role', 'authenticated')::text, true);
$$;
grant select on people, unit_ids to authenticated;

insert into public.municipalities (code, name, state_code) values (3106200, 'Belo Horizonte', 'MG') on conflict (code) do nothing;
insert into public.profiles (id, display_name_enc, municipality_code, consent_version)
select id, 'v1.AAAAAAAAAAAAAAAA.BBBBBBBBBBBBBBBBBBBBBB', mun, 'v1' from people;
insert into public.consent_acceptances (user_id, version) select id, app.current_consent_version() from public.profiles on conflict do nothing;
update public.profiles set access_status = 'active', status = 'active' where id in (select id from people) and id <> pg_temp.person('p_wait');
update public.profiles set access_status = 'waitlisted' where id = pg_temp.person('p_wait');
update public.profiles set status = 'suspended' where id = pg_temp.person('sp_susp');
insert into public.role_assignments (profile_id, role, unit_id) values
  (pg_temp.person('root_mgr'), 'manager', pg_temp.unit('br')),
  (pg_temp.person('sp_mgr'), 'manager', pg_temp.unit('br.sp')),
  (pg_temp.person('sp_mon'), 'monitor', pg_temp.unit('br.sp'));
insert into public.houses (key, active) select 'g-' || id::text, true from people on conflict do nothing;
insert into public.house_members (profile_id, house_key, join_method, accepted_at)
select id, 'g-' || id::text, 'self', now() from people where name <> 'p_wait' on conflict do nothing;

create temp table sk (id uuid not null);
with ins as (insert into public.skills (name, category) values ('Busca nome teste', 'Grupo nome') returning id) insert into sk select id from ins;
grant select on sk to authenticated;
insert into public.profile_skills (profile_id, skill_id) select pg_temp.person('mg1'), id from sk;

create function pg_temp.candidates(p_skills uuid[] default null, p_state text default null) returns setof uuid language sql as $$
  select (c ->> 0)::uuid from jsonb_array_elements(public.search_people_name_candidates(p_skills, 'all', p_state)) as c
$$;

select ok(not has_function_privilege('anon', 'public.search_people_name_candidates(uuid[], text, text, integer, uuid, boolean, uuid[], uuid, text)', 'execute'), 'anon não busca por nome');
select ok(not has_function_privilege('anon', 'public.find_person_by_email(text)', 'execute'), 'anon não busca por e-mail');
select ok(not has_function_privilege('anon', 'public.people_cards(uuid[])', 'execute'), 'anon não lê cartões');

set local role authenticated;

-- Nome: candidatos só do escopo
select pg_temp.login('root_mgr');
select ok(pg_temp.person('mg1') in (select pg_temp.candidates()), 'a nacional recebe quem é de MG');
select ok(pg_temp.person('sp_susp') not in (select pg_temp.candidates()) and pg_temp.person('p_wait') not in (select pg_temp.candidates()), 'suspensa e na espera ficam de fora');
select pg_temp.login('sp_mgr');
select ok(pg_temp.person('sp1') in (select pg_temp.candidates()), 'o gestor de SP recebe quem é de SP');
select ok(pg_temp.person('mg1') not in (select pg_temp.candidates()), 'o gestor de br.sp NÃO recebe pessoa de fora');
select ok(pg_temp.person('mg1') not in (select pg_temp.candidates(null, 'MG')), 'nem filtrando por MG');
select pg_temp.login('root_mgr');
select is((select array_agg(x) from pg_temp.candidates((select array_agg(id) from sk)) as x), array[pg_temp.person('mg1')], 'combina com habilidade');
select ok(pg_temp.person('mg1') not in (select pg_temp.candidates(null, 'SP')), 'combina com UF');

-- O escopo em conjunto (rápido) é o MESMO de `can_view_profile`, ramo do coordenador de casa inclusive.
reset role;
create function pg_temp.differences() returns integer language sql as $$
  with a as (select id from public.profiles as p where app.is_active_profile(p.id) and app.can_view_profile(p.id)),
       b as (select p.id from public.profiles as p where app.is_active_profile(p.id) and p.id in (select app.visible_people()))
  select ((select count(*) from (select * from a except select * from b) as x) + (select count(*) from (select * from b except select * from a) as y))::integer
$$;
select pg_temp.login('sp_mgr');
select is(pg_temp.differences(), 0, 'gestor de SP: mesmo conjunto');
insert into public.role_assignments (profile_id, role, unit_id, house_key)
values (pg_temp.person('sp_mgr'), 'house_coordinator', pg_temp.unit('br.mg'), 'g-' || pg_temp.person('mg1')::text);
select ok(pg_temp.differences() = 0 and pg_temp.person('mg1') in (select app.visible_people()), 'coordenador de casa em MG: mesmo conjunto, com a pessoa da casa');
delete from public.role_assignments where role = 'house_coordinator' and profile_id = pg_temp.person('sp_mgr');
select pg_temp.login('sp_mon');
select is(pg_temp.differences(), 0, 'monitor: mesmo conjunto');

-- Casos de borda. O gatilho do perfil abre o vínculo no estado: o fixture o fecha ou apaga depois.
insert into people values
  ('spk',       '00000000-0000-0000-0000-000000000501', 'spk@exemplo.org',       3550308), -- porta-voz de SP
  ('sp_ended',  '00000000-0000-0000-0000-000000000502', 'sp.ended@exemplo.org',  3550308), -- vínculo encerrado
  ('nounit',    '00000000-0000-0000-0000-000000000503', 'nounit@exemplo.org',    3550308), -- sem vínculo nenhum
  ('hc',        '00000000-0000-0000-0000-000000000504', 'hc@exemplo.org',        3550308), -- só coordenador de casa
  ('mg_ok',     '00000000-0000-0000-0000-000000000505', 'mg.ok@exemplo.org',     3106200), -- casa coordenada em MG
  ('mg_pend',   '00000000-0000-0000-0000-000000000506', 'mg.pend@exemplo.org',   3106200), -- participação não aceita
  ('mg_left',   '00000000-0000-0000-0000-000000000507', 'mg.left@exemplo.org',   3106200); -- participação encerrada
insert into auth.users (id, email) select id, email from people where id::text like '%-0000000005%';
insert into public.profiles (id, display_name_enc, municipality_code, consent_version)
select id, 'v1.AAAAAAAAAAAAAAAA.BBBBBBBBBBBBBBBBBBBBBB', mun, 'v1' from people where id::text like '%-0000000005%';
insert into public.consent_acceptances (user_id, version) select id, app.current_consent_version() from people where id::text like '%-0000000005%' on conflict do nothing;
update public.profiles set access_status = 'active', status = 'active' where id in (select id from people where id::text like '%-0000000005%');
insert into public.houses (key, active) select 'g-' || id::text, true from people where id::text like '%-0000000005%' on conflict do nothing;
insert into public.house_members (profile_id, house_key, join_method, accepted_at)
select id, 'g-' || id::text, 'self', now() from people where id::text like '%-0000000005%' on conflict do nothing;
update public.unit_members set left_at = now() where profile_id = pg_temp.person('sp_ended') and left_at is null;
delete from public.unit_members where profile_id = pg_temp.person('nounit');
update public.house_members set accepted_at = null where profile_id = pg_temp.person('mg_pend');
update public.house_members set left_at = now() where profile_id = pg_temp.person('mg_left');
insert into public.role_assignments (profile_id, role, unit_id) values (pg_temp.person('spk'), 'spokesperson', pg_temp.unit('br.sp'));
-- Coordenador de casa: três casas em MG (uma válida) e a de mg1 com o papel em SP, fora do território dele.
insert into public.role_assignments (profile_id, role, unit_id, house_key)
select pg_temp.person('hc'), 'house_coordinator', pg_temp.unit(t.unit), 'g-' || pg_temp.person(t.target)::text
from (values ('mg_ok', 'br.mg'), ('mg_pend', 'br.mg'), ('mg_left', 'br.mg'), ('mg1', 'br.sp')) as t(target, unit);

select pg_temp.login('spk');
select is(pg_temp.differences(), 0, 'porta-voz: mesmo conjunto');
select ok(pg_temp.person('sp1') in (select app.visible_people()), 'o porta-voz de SP vê quem é de SP');
select pg_temp.login('sp_mgr');
select is(pg_temp.differences(), 0, 'gestor de SP com vínculo encerrado e pessoa sem unidade: mesmo conjunto');
select ok(pg_temp.person('sp_ended') not in (select app.visible_people()), 'vínculo encerrado não conta');
select ok(pg_temp.person('nounit') not in (select app.visible_people()), 'pessoa sem unidade não aparece para o gestor de estado');
select pg_temp.login('hc');
select is(pg_temp.differences(), 0, 'coordenador de casa nas bordas: mesmo conjunto');
select ok(pg_temp.person('mg_ok') in (select app.visible_people()), 'a casa coordenada dentro do território aparece');
select ok(pg_temp.person('mg1') not in (select app.visible_people()), 'alvo fora do território não aparece');
select ok(pg_temp.person('mg_pend') not in (select app.visible_people()), 'participação não aceita não aparece');
select ok(pg_temp.person('mg_left') not in (select app.visible_people()), 'participação encerrada não aparece');
select pg_temp.login('root_mgr');
select ok(pg_temp.person('nounit') in (select pg_temp.candidates()), 'só a nacional acha a pessoa sem unidade');
select pg_temp.login('sp_mgr');
select ok(pg_temp.person('nounit') not in (select pg_temp.candidates()), 'o gestor de SP não a recebe');
set local role authenticated;

-- Cartões: só do escopo, no máximo 50
select pg_temp.login('sp_mgr');
select is((select array_agg(profile_id) from public.people_cards(array[pg_temp.person('sp1'), pg_temp.person('mg1'), pg_temp.person('sp_susp')])), array[pg_temp.person('sp1')], 'cartões só de quem está no escopo e ativo');
select throws_ok($$ select * from public.people_cards(array(select gen_random_uuid() from generate_series(1, 51))) $$, '22023', null, 'no máximo 50 cartões');

-- E-mail exato, no escopo
select is((select profile_id from public.find_person_by_email('  SP1@Exemplo.org ')), pg_temp.person('sp1'), 'e-mail exato, sem caixa, no escopo');
select is((select count(*)::int from public.find_person_by_email('mg1@exemplo.org')), 0, 'fora do escopo: vazio');
select is((select count(*)::int from public.find_person_by_email('ninguem@exemplo.org')), 0, 'inexistente: a mesma resposta vazia');
select is((select count(*)::int from public.find_person_by_email('sp1@exemplo')), 0, 'parte do e-mail não acha');
select is((select count(*)::int from public.find_person_by_email('%@exemplo.org')), 0, 'curinga não acha');
select is((select count(*)::int from public.find_person_by_email('sp.susp@exemplo.org')), 0, 'conta suspensa não aparece');
select pg_temp.login('root_mgr');
select is((select profile_id from public.find_person_by_email('mg1@exemplo.org')), pg_temp.person('mg1'), 'a nacional acha em MG');

-- Só gestor
select pg_temp.login('sp_mon');
select throws_ok($$ select public.search_people_name_candidates() $$, '42501', null, 'monitor não busca por nome');
select throws_ok($$ select * from public.find_person_by_email('sp1@exemplo.org') $$, '42501', null, 'monitor não busca por e-mail');
select pg_temp.login('plain');
select throws_ok($$ select * from public.find_person_by_email('sp1@exemplo.org') $$, '42501', null, 'sem papel não busca por e-mail');
select throws_ok($$ select * from public.people_cards(array[pg_temp.person('sp1')]) $$, '42501', null, 'sem papel não lê cartões');

-- Auditoria sem o termo
reset role;
select ok((select count(*) from public.audit_log where actor_id = pg_temp.person('sp_mgr') and event = 'people_searched_by_name') = 4, 'cada busca por nome grava um evento');
select ok(
  not exists (select 1 from public.audit_log as a where a.event in ('people_searched_by_name', 'people_searched_by_email') and (a.target_id is not null or to_jsonb(a)::text ilike '%exemplo%')),
  'o evento não guarda alvo nem termo'
);
select is((select count(*)::int from public.audit_log where actor_id = pg_temp.person('sp_mgr') and event = 'people_searched_by_email'), 6, 'busca por e-mail sem resultado também é auditada');

-- Limite: 60 por hora, contando nome e e-mail juntos
insert into public.audit_log (actor_id, event) select pg_temp.person('sp_mgr'), 'people_searched_by_name' from generate_series(1, 50);
set local role authenticated;
select pg_temp.login('sp_mgr');
select throws_ok($$ select * from public.find_person_by_email('sp1@exemplo.org') $$, '54000', null, 'a 61ª busca por e-mail na hora é recusada');
select throws_ok($$ select public.search_people_name_candidates() $$, '54000', null, 'e a por nome também');

select * from finish();
rollback;
