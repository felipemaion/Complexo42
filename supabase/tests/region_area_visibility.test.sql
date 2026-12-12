-- Visibilidade pela área (#528, parte 3c; ADR 0020 §8). Quem está numa equipe estadual ou nacional continua visto e
-- acompanhado pela coordenação da sua área: a região que cobre o município dele ou, sem região, o estado. Só ver e
-- acompanhar; agir (bloquear, decidir acesso, conceder papel, mexer no vínculo de casa) fica com quem coordena a equipe.
-- Pessoas, regiões e equipes fictícias, só nesta transação.
begin;
create extension if not exists pgtap with schema extensions;

select plan(59);

insert into public.units (type_id, parent_id, slug, name, path)
select t.id, u.id, v.slug, v.slug, v.slug::extensions.ltree
from (values ('region', 'SP', 'ra528c'), ('region', 'SP', 'rb528c')) as v (type_key, state, slug)
join public.unit_types t on t.key = v.type_key
join public.units u on u.state_code = v.state;

create temp table people (name text primary key, id uuid not null unique, municipality integer not null);
insert into people values
  ('nat',   '00000000-0000-0000-0000-000000528301', 3106200),  -- manager nacional
  ('spm',   '00000000-0000-0000-0000-000000528302', 3550308),  -- manager de SP
  ('mgm',   '00000000-0000-0000-0000-000000528303', 3106200),  -- manager de MG (outro estado)
  ('am',    '00000000-0000-0000-0000-000000528304', 3547809),  -- manager da região A
  ('bm',    '00000000-0000-0000-0000-000000528305', 3548708),  -- manager da região B
  ('hc',    '00000000-0000-0000-0000-000000528306', 3547809),  -- coordenador de casa (esparta) na região A
  ('ts1',   '00000000-0000-0000-0000-000000528307', 3547809),  -- equipe estadual, área da região A
  ('tn1',   '00000000-0000-0000-0000-000000528308', 3547809),  -- equipe nacional, área da região A
  ('tb1',   '00000000-0000-0000-0000-000000528309', 3548708),  -- equipe estadual, área da região B
  ('tn2',   '00000000-0000-0000-0000-000000528310', 3550308),  -- equipe nacional, área de SP sem região
  ('tmg',   '00000000-0000-0000-0000-000000528311', 3106200),  -- equipe nacional, MG
  ('rb1',   '00000000-0000-0000-0000-000000528312', 3548708),  -- equipe regional da região B
  ('hx',    '00000000-0000-0000-0000-000000528313', 3547809),  -- equipe estadual, área A, outra casa
  ('ra1',   '00000000-0000-0000-0000-000000528314', 3547809),  -- na região A (sem equipe): controle
  ('wl',    '00000000-0000-0000-0000-000000528315', 3547809),  -- na espera, equipe estadual, área A
  ('wl_ra', '00000000-0000-0000-0000-000000528316', 3547809),  -- na espera, na região A: controle
  ('blk',   '00000000-0000-0000-0000-000000528317', 3547809);  -- bloqueada, equipe estadual, área A
grant select on people to authenticated;

create function pg_temp.person(p_name text) returns uuid language sql stable as $$ select id from people where name = p_name $$;
create function pg_temp.unit(p_code text) returns uuid language sql stable as $$
  select id from public.units where state_code = p_code or slug = p_code or (p_code = 'br' and parent_id is null) order by path limit 1
$$;
create function pg_temp.login(p_name text) returns void language sql as $$
  select set_config('request.jwt.claims', json_build_object('sub', pg_temp.person(p_name), 'role', 'authenticated')::text, true)
$$;
create function pg_temp.put_in(p_name text, p_unit uuid) returns void language sql as $$
  update public.unit_members set left_at = now(), left_reason = 'moved' where profile_id = pg_temp.person(p_name) and left_at is null;
  insert into public.unit_members (unit_id, profile_id) values (p_unit, pg_temp.person(p_name));
$$;
create function pg_temp.sees(p_name text) returns boolean language sql stable as $$
  select app.can_view_profile(pg_temp.person(p_name))
$$;
-- A RLS de `profiles` (visible_profile_ids, em conjunto) deixa ler a linha?
create function pg_temp.reads(p_name text) returns boolean language sql stable as $$
  select exists (select 1 from public.profiles where id = pg_temp.person(p_name))
$$;
create function pg_temp.has_role(p_name text) returns boolean language sql stable as $$
  select exists (select 1 from public.role_assignments where profile_id = pg_temp.person(p_name) and revoked_at is null)
$$;
-- `visible_people` é `can_view_profile` em conjunto: os dois dão o mesmo conjunto entre as pessoas deste teste.
create function pg_temp.same_set() returns boolean language sql stable as $$
  select not exists (
    (select id from people where app.is_active_profile(id) and app.can_view_profile(id)
     except select id from people where id in (select app.visible_people()) and app.is_active_profile(id))
    union all
    (select id from people where id in (select app.visible_people()) and app.is_active_profile(id)
     except select id from people where app.is_active_profile(id) and app.can_view_profile(id))
  )
$$;

-- A cobertura vem antes das pessoas: o cadastro já as aloca.
insert into public.unit_coverage (unit_id, municipality_code) values
  (pg_temp.unit('ra528c'), 3547809), (pg_temp.unit('rb528c'), 3548708);

insert into auth.users (id, email) select id, name || '528c@exemplo.org' from people;
insert into public.profiles (id, display_name_enc, municipality_code, consent_version)
select id, 'v1.AAAAAAAAAAAAAAAA.' || rpad(name, 22, 'x'), municipality, 'v1' from people;
update public.profiles set access_status = 'active', status = 'active' where id in (select id from people);
insert into public.consent_acceptances (user_id, version) select id, app.current_consent_version() from people;
insert into public.house_members (profile_id, house_key, join_method, joined_at, accepted_at)
select id, case when name = 'hx' then 'atenas' else 'esparta' end, 'self', now() - interval '8 days', now() - interval '8 days'
from people;
insert into public.role_assignments (profile_id, role, unit_id, house_key) values
  (pg_temp.person('nat'), 'manager', pg_temp.unit('br'), null),
  (pg_temp.person('spm'), 'manager', pg_temp.unit('SP'), null),
  (pg_temp.person('mgm'), 'manager', pg_temp.unit('MG'), null),
  (pg_temp.person('am'), 'manager', pg_temp.unit('ra528c'), null),
  (pg_temp.person('bm'), 'manager', pg_temp.unit('rb528c'), null),
  (pg_temp.person('hc'), 'house_coordinator', pg_temp.unit('ra528c'), 'esparta');

-- Equipes: estadual (sob SP), nacional (sob a raiz), regionais (sob A e sob B).
insert into public.units (type_id, parent_id, slug, name, path)
select (select id from public.unit_types where key = 'team'), pg_temp.unit(v.parent), v.slug, v.slug, v.slug::extensions.ltree
from (values ('SP', 'st528c'), ('br', 'nt528c'), ('ra528c', 'at528c'), ('rb528c', 'bt528c')) as v (parent, slug);
select pg_temp.put_in(n, pg_temp.unit('st528c')) from unnest(array['ts1', 'tb1', 'hx', 'wl', 'blk']) as n;
select pg_temp.put_in(n, pg_temp.unit('nt528c')) from unnest(array['tn1', 'tn2', 'tmg']) as n;
select pg_temp.put_in('rb1', pg_temp.unit('bt528c'));
update public.profiles set access_status = 'waitlisted' where id in (pg_temp.person('wl'), pg_temp.person('wl_ra'));
update public.profiles set access_status = 'blocked' where id = pg_temp.person('blk');

-- Anos aprovados, para a busca por turma.
insert into public.profile_academy_years (profile_id, year_hmac, year_enc, state, decided_at)
select pg_temp.person(n), repeat('a', 64), 'v1.AAAAAAAAAAAAAAAA.EEEEEEEEEEEEEEEEEEEEEE', 'approved', now()
from unnest(array['ts1', 'tb1']) as n;

-- 0. O helper: só para quem está em equipe estadual ou nacional; sem região, o estado.
select is(app.coverage_region_of(pg_temp.person('ts1')), pg_temp.unit('ra528c'), 'equipe estadual: a região que cobre a área');
select is(app.coverage_region_of(pg_temp.person('tn2')), pg_temp.unit('SP'), 'equipe nacional em área sem região: o estado');
select is(app.coverage_region_of(pg_temp.person('rb1')), null, 'equipe regional: nulo (o vínculo já basta)');
select is(app.coverage_region_of(pg_temp.person('ra1')), null, 'sem equipe: nulo');

set local role authenticated;

-- 1. O coordenador regional vê e acompanha a sua área.
select pg_temp.login('am');
select ok(pg_temp.sees('ts1'), 'o regional vê quem está numa equipe estadual na sua área');
select ok(pg_temp.sees('tn1'), 'e numa equipe nacional');
select ok(not pg_temp.sees('tb1'), 'NÃO vê quem está na equipe estadual mas é de outra região');
select ok(not pg_temp.sees('rb1'), 'NÃO vê o membro da equipe regional de outra região');
select ok(not pg_temp.sees('tn2'), 'NÃO vê quem é de área sem região (é do estado)');
select ok(pg_temp.reads('ts1') and pg_temp.reads('tn1'), 'a RLS de profiles (em conjunto) deixa ler os da área');
select ok(not pg_temp.reads('tb1') and not pg_temp.reads('rb1') and not pg_temp.reads('tn2'), 'e não os de fora');
reset role;  -- visible_people é interna; o JWT continua o mesmo
select ok(pg_temp.same_set(), 'visible_people é o mesmo conjunto de can_view_profile');
set local role authenticated;
select ok(app.can_view_contact(pg_temp.person('ts1'), 'whatsapp'), 'contato: vê o da área');
select ok(not app.can_view_contact(pg_temp.person('tb1'), 'whatsapp'), 'contato: NÃO vê o de outra região');
select ok((select whatsapp_ok and social_ok and login_ok from public.contact_access(pg_temp.person('ts1'))), 'contact_access: tudo do da área');
select ok((select not (whatsapp_ok or social_ok or login_ok) from public.contact_access(pg_temp.person('tb1'))), 'contact_access: nada do de outra região');
select ok(app.can_view_background(pg_temp.person('ts1')), 'formação: vê a do da área');
select ok(not app.can_view_background(pg_temp.person('tb1')), 'formação: NÃO vê a de outra região');
select ok(app.can_read_audit('member_moved', pg_temp.person('ts1')), 'audit_log: lê o rastro do da área');
select ok(not app.can_read_audit('member_moved', pg_temp.person('tb1')), 'audit_log: NÃO lê o de outra região');
select ok(public.academy_cohort_candidates('skills') @> jsonb_build_array(jsonb_build_array(pg_temp.person('ts1'), repeat('a', 64))),
  'busca por turma: acha o da área');
select ok(not public.academy_cohort_candidates('skills') @> jsonb_build_array(jsonb_build_array(pg_temp.person('tb1'), repeat('a', 64))),
  'busca por turma: NÃO acha o de outra região');

-- 2. ... mas não age: bloquear, desbloquear, decidir acesso e conceder papel ficam com quem coordena a equipe.
select ok(app.can_block_member(pg_temp.person('ra1')), 'controle: o regional bloqueia quem está na região');
select ok(not app.can_block_member(pg_temp.person('ts1')), 'o regional NÃO bloqueia quem está na equipe estadual');
select ok(not app.can_unblock_member(pg_temp.person('blk')), 'o regional NÃO desbloqueia quem está na equipe estadual');
select ok(app.can_decide_access(pg_temp.person('wl_ra')), 'controle: o regional decide o acesso de quem espera na região');
select ok(not app.can_decide_access(pg_temp.person('wl')), 'o regional NÃO decide o acesso de quem está na equipe estadual');
select public.grant_role_by_email('ra1528c@exemplo.org', 'monitor', pg_temp.unit('at528c'));
select public.grant_role_by_email('ts1528c@exemplo.org', 'monitor', pg_temp.unit('at528c'));
reset role;
select ok(pg_temp.has_role('ra1'), 'controle: o regional concede papel a quem está na região');
select ok(not pg_temp.has_role('ts1'), 'o regional NÃO concede papel a quem está na equipe estadual');
set local role authenticated;

-- 3. O coordenador de casa da região vê a área como monitor dela (#582), e não mexe no vínculo de casa.
select pg_temp.login('hc');
select ok(pg_temp.sees('ts1'), 'o coordenador de casa vê o membro da sua casa na equipe estadual');
select ok(pg_temp.sees('tn1'), 'e na equipe nacional');
select ok(pg_temp.sees('hx'), 'vê também quem é de outra casa na área: na região ele é monitor (#582)');
select ok(not pg_temp.sees('tb1'), 'NÃO vê quem é de outra região');
select ok(pg_temp.reads('ts1') and not pg_temp.reads('tb1'), 'a RLS de profiles segue o mesmo');
reset role;  -- visible_people é interna; o JWT continua o mesmo
select ok(pg_temp.same_set(), 'visible_people é o mesmo conjunto de can_view_profile');
set local role authenticated;
select ok(app.can_view_contact(pg_temp.person('ts1'), 'whatsapp'), 'contato do membro da casa na área');
select ok(app.can_read_audit('house_accepted', pg_temp.person('ts1'), null, 'esparta'), 'audit_log: lê o aceite na casa');
select ok(app.can_manage_house_member(pg_temp.person('ra1'), 'esparta'), 'controle: mexe no vínculo de casa de quem está na região');
select ok(not app.can_manage_house_member(pg_temp.person('ts1'), 'esparta'), 'NÃO mexe no vínculo de casa de quem está na equipe estadual');

-- 4. O gestor estadual vê quem está numa equipe nacional e é do seu estado, com ou sem região.
select pg_temp.login('spm');
select ok(pg_temp.sees('tn2'), 'o estadual vê o da equipe nacional em área sem região');
select ok(pg_temp.sees('tn1'), 'e em área de região');
select ok(not pg_temp.sees('tmg'), 'NÃO vê o da equipe nacional de outro estado');
select ok(pg_temp.reads('tn2') and not pg_temp.reads('tmg'), 'a RLS de profiles segue o mesmo');
reset role;  -- visible_people é interna; o JWT continua o mesmo
select ok(pg_temp.same_set(), 'visible_people é o mesmo conjunto de can_view_profile');
set local role authenticated;
select ok(app.can_view_contact(pg_temp.person('tn2'), 'email'), 'contato do da equipe nacional do seu estado');
select ok(app.can_read_audit('member_moved', pg_temp.person('tn2')), 'audit_log do da equipe nacional do seu estado');
select ok(not app.can_block_member(pg_temp.person('tn2')), 'o estadual NÃO bloqueia o da equipe nacional');
select public.grant_role_by_email('tn2528c@exemplo.org', 'monitor', pg_temp.unit('at528c'));
reset role;
select ok(not pg_temp.has_role('tn2'), 'o estadual NÃO concede papel ao da equipe nacional');
set local role authenticated;

-- 5. Sem região, a área é do estado: o regional não vê; o gestor de outro estado não vê.
select pg_temp.login('bm');
select ok(pg_temp.sees('tb1'), 'o regional B vê o da equipe estadual na sua área');
select ok(not pg_temp.sees('tn2'), 'o regional NÃO vê quem é de área sem região');
select ok(not pg_temp.sees('ts1'), 'nem o de outra região');
select pg_temp.login('mgm');
select ok(not pg_temp.sees('tn2'), 'o gestor de outro estado NÃO vê o da equipe nacional de SP');
select ok(not pg_temp.reads('tn2'), 'nem pela RLS de profiles');
select ok(not app.can_view_contact(pg_temp.person('tn2'), 'whatsapp'), 'nem o contato');
select ok(pg_temp.sees('tmg'), 'mas vê o da equipe nacional do seu estado');
reset role;  -- visible_people é interna; o JWT continua o mesmo
select ok(pg_temp.same_set(), 'visible_people é o mesmo conjunto de can_view_profile');
set local role authenticated;

-- 6. Quem sai da equipe estadual volta para a região: o regional segue vendo, agora pelo vínculo.
reset role;
select pg_temp.put_in('ts1', pg_temp.unit('ra528c'));
select is(app.coverage_region_of(pg_temp.person('ts1')), null, 'fora da equipe estadual, o helper volta a nulo');
set local role authenticated;
select pg_temp.login('am');
select ok(pg_temp.sees('ts1'), 'e o regional vê pelo vínculo');
select ok(app.can_block_member(pg_temp.person('ts1')), 'e agora age (bloquear) pelo vínculo');
reset role;

select * from finish();
rollback;
