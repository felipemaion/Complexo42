-- Papéis na equipe pela casa e líder de casa pela incubadora (#526). Esparta cumpre o coordenador da equipe, Atenas o
-- porta-voz, Alexandria o pesquisador e Siracusa o mediador (config/instance.ts → `houses.team_role`). Nomeação nova só
-- da casa certa; quem já ocupava o cargo fora da regra fica até ser trocado. Um porta-voz por equipe, sem ciclo. O
-- coordenador regional nomeia e revoga o líder de casa só na própria incubadora. Pessoas fictícias, só nesta transação.
begin;
create extension if not exists pgtap with schema extensions;

select plan(49);

-- Duas regiões abaixo de SP (os estados vêm da migration) e uma equipe na primeira.
insert into public.units (type_id, parent_id, slug, name, path)
select t.id, u.id, v.slug, v.slug, v.slug::extensions.ltree
from public.unit_types as t, public.units as u, (values ('abc26'), ('zl26')) as v (slug)
where t.key = 'region' and u.state_code = 'SP';
insert into public.units (type_id, parent_id, slug, name, path)
select t.id, u.id, 'eq26', 'eq26', 'eq26'::extensions.ltree
from public.unit_types as t, public.units as u where t.key = 'team' and u.slug = 'abc26';

create temp table people (name text primary key, id uuid not null unique, house text);
insert into people values
  ('spm',   '00000000-0000-0000-0000-000000526001', null),          -- manager de SP
  ('rmgr',  '00000000-0000-0000-0000-000000526002', null),          -- coordenador regional (manager NA região abc26)
  ('zmgr',  '00000000-0000-0000-0000-000000526003', null),          -- coordenador regional de outra região (zl26)
  ('rmon',  '00000000-0000-0000-0000-000000526004', null),          -- monitor da região abc26
  ('esp1',  '00000000-0000-0000-0000-000000526005', 'esparta'),     -- membros da equipe
  ('esp2',  '00000000-0000-0000-0000-000000526006', 'esparta'),
  ('ate1',  '00000000-0000-0000-0000-000000526007', 'atenas'),
  ('ate2',  '00000000-0000-0000-0000-000000526008', 'atenas'),
  ('alex',  '00000000-0000-0000-0000-000000526009', 'alexandria'),
  ('sira',  '00000000-0000-0000-0000-00000052600a', 'siracusa'),
  ('semc',  '00000000-0000-0000-0000-00000052600b', null),          -- membro sem casa aceita
  ('velho', '00000000-0000-0000-0000-00000052600c', 'siracusa'),    -- líder de antes da regra (fora da casa certa)
  ('cand',  '00000000-0000-0000-0000-00000052600d', 'alexandria'),  -- candidata a líder de casa (na região, fora da equipe)
  ('zcand', '00000000-0000-0000-0000-00000052600e', 'alexandria');  -- da mesma casa, mas de outra região (zl26)
grant select on people to authenticated;

insert into auth.users (id, email) select id, name || '526@exemplo.org' from people;
insert into public.profiles (id, display_name_enc, municipality_code, consent_version)
select id, 'v1.AAAAAAAAAAAAAAAA.' || rpad(name, 22, 'x'), 3550308, 'v1' from people;
update public.profiles set access_status = 'active', status = 'active' where id in (select id from people);
insert into public.consent_acceptances (user_id, version) select id, app.current_consent_version() from people;
-- Quem coordena tem casa (membro ativo exige casa aceita); a casa dos coordenadores não importa aqui.
insert into public.house_members (profile_id, house_key, join_method, joined_at, accepted_at)
select id, coalesce(house, 'esparta'), 'self', now() - interval '8 days', now() - interval '8 days'
from people where name <> 'semc';
-- `semc`: a casa escolhida, mas ainda sem aceite (não conta).
insert into public.house_members (profile_id, house_key, join_method, joined_at)
select id, 'atenas', 'self', now() from people where name = 'semc';

create function pg_temp.person(p_name text) returns uuid language sql stable as $$ select id from people where name = p_name $$;
create function pg_temp.unit(p_slug text) returns uuid language sql stable as $$
  select id from public.units where slug = p_slug or state_code = p_slug limit 1
$$;
create function pg_temp.login(p_name text) returns void language sql as $$
  select set_config('request.jwt.claims', json_build_object('sub', pg_temp.person(p_name), 'role', 'authenticated')::text, true)
$$;
create function pg_temp.spokespeople() returns text[] language sql stable security definer as $$
  select coalesce(array_agg(p.name order by p.name), '{}') from public.role_assignments as r join people as p on p.id = r.profile_id
  where r.unit_id = pg_temp.unit('eq26') and r.role = 'spokesperson' and r.revoked_at is null
$$;
create function pg_temp.lead() returns text language sql stable security definer as $$
  select p.name from public.unit_members as m join people as p on p.id = m.profile_id
  where m.unit_id = pg_temp.unit('eq26') and m.left_at is null and m.member_role = 'lead'
$$;
create function pg_temp.leaders(p_region text) returns text[] language sql stable security definer as $$
  select coalesce(array_agg(p.name || ':' || r.house_key order by p.name), '{}')
  from public.role_assignments as r join people as p on p.id = r.profile_id
  where r.unit_id = pg_temp.unit(p_region) and r.role = 'house_coordinator' and r.revoked_at is null
$$;

insert into public.role_assignments (profile_id, role, unit_id) values
  (pg_temp.person('spm'), 'manager', pg_temp.unit('SP')),
  (pg_temp.person('rmgr'), 'manager', pg_temp.unit('abc26')),
  (pg_temp.person('zmgr'), 'manager', pg_temp.unit('zl26')),
  (pg_temp.person('rmon'), 'monitor', pg_temp.unit('abc26'));
delete from public.unit_members where profile_id in (select id from people);
insert into public.unit_members (unit_id, profile_id, member_role)
select pg_temp.unit('eq26'), id, case when name = 'velho' then 'lead' else 'member' end
from people where name in ('esp1', 'esp2', 'ate1', 'ate2', 'alex', 'sira', 'semc', 'velho');
-- O território das candidatas a líder de casa: `cand` na região abc26, `zcand` na zl26.
insert into public.unit_members (unit_id, profile_id, member_role) values
  (pg_temp.unit('abc26'), pg_temp.person('cand'), 'member'),
  (pg_temp.unit('zl26'), pg_temp.person('zcand'), 'member');

-- ---------------------------------------------------------------------------------------
-- A casa e o papel (catálogo da instância)
-- ---------------------------------------------------------------------------------------
select results_eq($$ select key, team_role from public.houses where key in ('esparta', 'atenas', 'alexandria', 'siracusa') order by key $$,
  $$ values ('alexandria', 'researcher'), ('atenas', 'spokesperson'), ('esparta', 'lead'), ('siracusa', 'mediator') $$,
  'cada casa cumpre o seu papel na equipe (da config)');
select throws_ok($$ insert into public.houses (key, team_role) values ('outra-526', 'lead') $$, '23505', null,
  'só uma casa cumpre o coordenador da equipe');
select throws_ok($$ insert into public.houses (key, team_role) values ('outra-526', 'chefe') $$, '23514', null,
  'papel fora da lista é recusado');

set local role authenticated;

-- ---------------------------------------------------------------------------------------
-- O papel de cada membro: o líder de antes da regra continua, marcado como fora da regra
-- ---------------------------------------------------------------------------------------
select pg_temp.login('rmon');
select results_eq(
  $$ select p.name, r.team_role, r.house_fits from public.team_member_roles(pg_temp.unit('eq26')) as r
     join people as p on p.id = r.profile_id order by p.name $$,
  $$ values ('alex', 'researcher', true), ('ate1', 'militant', true), ('ate2', 'militant', true), ('esp1', 'militant', true),
            ('esp2', 'militant', true), ('semc', 'militant', true), ('sira', 'mediator', true), ('velho', 'lead', false) $$,
  'pesquisador e mediador pela casa; sem papel é militante; o líder de antes da regra fica, fora da regra da casa');
select pg_temp.login('esp1');
select pg_temp.login('rmon');
select results_eq(
  $$ select p.name, r.house_role from public.team_member_roles(pg_temp.unit('eq26')) as r
     join people as p on p.id = r.profile_id where p.name in ('esp2', 'ate2', 'semc') order by p.name $$,
  $$ values ('ate2', 'spokesperson'), ('esp2', 'lead'), ('semc', null::text) $$,
  'o papel que a casa de cada um cumpre, para a tela oferecer só quem pode');
select pg_temp.login('esp1');
select throws_ok($$ select * from public.team_member_roles(pg_temp.unit('eq26')) $$, '42501', null,
  'quem não coordena a equipe não lê os papéis');

-- ---------------------------------------------------------------------------------------
-- Coordenador da equipe: nomeação nova só de Esparta
-- ---------------------------------------------------------------------------------------
select pg_temp.login('rmon');
select lives_ok($$ select public.set_team_lead(pg_temp.unit('eq26'), pg_temp.person('velho')) $$,
  'manter o líder de antes da regra não é nomeação nova: passa');
select is(pg_temp.lead(), 'velho', '... e ele continua líder');
select throws_ok($$ select public.set_team_lead(pg_temp.unit('eq26'), pg_temp.person('alex')) $$, 'PT422', 'team_lead_wrong_house',
  'Alexandria não vira coordenador da equipe');
select throws_ok($$ select public.set_team_lead(pg_temp.unit('eq26'), pg_temp.person('semc')) $$, 'PT422', 'team_lead_wrong_house',
  'sem casa aceita não vira coordenador');
select is(pg_temp.lead(), 'velho', 'a recusa não mexe no líder atual');
select lives_ok($$ select public.set_team_lead(pg_temp.unit('eq26'), pg_temp.person('esp1')) $$, 'Esparta vira coordenador');
select is(pg_temp.lead(), 'esp1', 'um líder só: o de antes deixa de ser');
select throws_ok($$ select public.set_team_lead(pg_temp.unit('eq26'), pg_temp.person('velho')) $$, 'PT422', 'team_lead_wrong_house',
  'trocado, o líder de antes da regra não volta: agora seria nomeação nova');
select lives_ok($$ select public.set_team_lead(pg_temp.unit('eq26'), null) $$, 'tirar o líder (nulo) continua possível');
select lives_ok($$ select public.set_team_lead(pg_temp.unit('eq26'), pg_temp.person('esp1')) $$, '... e nomear de novo');

-- ---------------------------------------------------------------------------------------
-- Porta-voz: só de Atenas, um por equipe, trocado numa operação
-- ---------------------------------------------------------------------------------------
select pg_temp.login('rmon');
select throws_ok($$ select public.set_team_spokesperson(pg_temp.unit('eq26'), pg_temp.person('ate1')) $$, '42501', null,
  'o monitor não nomeia o porta-voz (só o manager acima, como o papel)');
select pg_temp.login('rmgr');
select throws_ok($$ select public.set_team_spokesperson(pg_temp.unit('eq26'), pg_temp.person('esp2')) $$, 'PT422',
  'team_spokesperson_wrong_house', 'Esparta não vira porta-voz');
select throws_ok($$ select public.set_team_spokesperson(pg_temp.unit('eq26'), pg_temp.person('cand')) $$, 'P0002', null,
  'quem não está na equipe não vira porta-voz');
select lives_ok($$ select public.set_team_spokesperson(pg_temp.unit('eq26'), pg_temp.person('ate1')) $$, 'Atenas vira porta-voz');
select lives_ok($$ select public.set_team_spokesperson(pg_temp.unit('eq26'), pg_temp.person('ate2')) $$, 'trocar de porta-voz');
reset role;
update public.profiles set access_status = 'blocked' where id = pg_temp.person('ate1');
set local role authenticated;
select pg_temp.login('rmgr');
select throws_ok($$ select public.set_team_spokesperson(pg_temp.unit('eq26'), pg_temp.person('ate1')) $$, 'P0002', null,
  'perfil inativo não vira porta-voz');
reset role;
update public.profiles set access_status = 'active' where id = pg_temp.person('ate1');
set local role authenticated;
select pg_temp.login('rmgr');
select is(pg_temp.spokespeople(), array['ate2'], 'um porta-voz por equipe: o anterior foi revogado');
select ok(not app.can_grant_role('spokesperson', pg_temp.unit('eq26'), pg_temp.person('ate1')),
  'com porta-voz na equipe, conceder outro (sem trocar) é recusado');
select throws_ok(
  $$ insert into public.role_assignments (profile_id, role, unit_id, granted_by)
     values (pg_temp.person('ate1'), 'spokesperson', pg_temp.unit('eq26'), pg_temp.person('rmgr')) $$,
  '42501', null, 'pela API direta (RLS), também não');
select lives_ok($$ select public.set_team_spokesperson(pg_temp.unit('eq26'), null) $$, 'tirar o porta-voz');
select is(pg_temp.spokespeople(), '{}'::text[], '... e a equipe fica sem');
select lives_ok($$ select public.grant_role_by_email('esp2526@exemplo.org', 'spokesperson', pg_temp.unit('eq26')) $$,
  'pelo e-mail, a resposta é neutra');
select is(pg_temp.spokespeople(), '{}'::text[], '... e Esparta não vira porta-voz por esse caminho');
select lives_ok($$ select public.grant_role_by_email('ate1526@exemplo.org', 'spokesperson', pg_temp.unit('eq26')) $$,
  'pelo e-mail, Atenas vira porta-voz');
select pg_temp.login('rmon');
select results_eq(
  $$ select p.name, r.team_role, r.house_fits from public.team_member_roles(pg_temp.unit('eq26')) as r
     join people as p on p.id = r.profile_id where p.name in ('esp1', 'esp2', 'ate1', 'ate2') order by p.name $$,
  $$ values ('ate1', 'spokesperson', true), ('ate2', 'militant', true), ('esp1', 'lead', true), ('esp2', 'militant', true) $$,
  'o segundo de Esparta e o segundo de Atenas são militantes');

-- ---------------------------------------------------------------------------------------
-- Líder de casa: o coordenador regional, só na própria incubadora
-- ---------------------------------------------------------------------------------------
select pg_temp.login('rmgr');
-- O motivo só sai para quem já gere a pessoa; conta que não existe e pessoa de fora dão a mesma resposta.
select is((select public.grant_house_leader_by_email('ninguem526@exemplo.org', pg_temp.unit('abc26'), 'alexandria')), 'not_confirmed',
  'e-mail sem conta: não confirmado');
select is(pg_temp.leaders('abc26'), '{}'::text[], '... e ninguém é nomeado');
select is((select public.grant_house_leader_by_email('zcand526@exemplo.org', pg_temp.unit('abc26'), 'alexandria')), 'not_confirmed',
  'da casa, mas de outra região, fora do alcance: a mesma resposta');
select is(pg_temp.leaders('abc26'), '{}'::text[], '... e não é nomeada');
select is((select public.grant_house_leader_by_email('sira526@exemplo.org', pg_temp.unit('abc26'), 'alexandria')), 'other_house',
  'da região, mas de outra casa: diz que é a casa');
select is(pg_temp.leaders('abc26'), '{}'::text[], '... e não é nomeada');
select throws_ok(
  $$ insert into public.role_assignments (profile_id, role, unit_id, house_key, granted_by)
     values (pg_temp.person('zcand'), 'house_coordinator', pg_temp.unit('abc26'), 'alexandria', pg_temp.person('rmgr')) $$,
  '42501', null, 'pela API direta (RLS), fora da região também não');
select is((select public.grant_house_leader_by_email('cand526@exemplo.org', pg_temp.unit('abc26'), 'alexandria')), 'named',
  'o coordenador regional nomeia o líder de casa da incubadora');
select is(pg_temp.leaders('abc26'), array['cand:alexandria'], '... e o papel foi concedido');
select ok(not app.can_grant_role('monitor', pg_temp.unit('abc26'), pg_temp.person('cand')),
  'no mesmo nível, nenhum outro papel (monitor)');
select ok(not app.can_grant_role('house_coordinator', pg_temp.unit('zl26'), pg_temp.person('cand')),
  'em outra região, não');
select ok(not app.can_grant_role('house_coordinator', pg_temp.unit('SP'), pg_temp.person('cand')), 'acima (no estado), não');
select pg_temp.login('rmon');
select ok(not app.can_grant_role('house_coordinator', pg_temp.unit('abc26'), pg_temp.person('cand')),
  'o monitor da região não nomeia líder de casa');
select is((select public.grant_house_leader_by_email('alex526@exemplo.org', pg_temp.unit('abc26'), 'alexandria')), 'not_confirmed',
  'chamador sem permissão: não confirmado');
select is(pg_temp.leaders('abc26'), array['cand:alexandria'], '... e nada muda');

-- Revogar: o coordenador regional revoga o líder de casa da incubadora, mesmo nomeado pelo estado; o de outra região não.
select pg_temp.login('spm');
insert into public.role_assignments (profile_id, role, unit_id, house_key, granted_by)
values (pg_temp.person('sira'), 'house_coordinator', pg_temp.unit('abc26'), 'siracusa', pg_temp.person('spm'));
select pg_temp.login('zmgr');
update public.role_assignments set revoked_at = now()
where role = 'house_coordinator' and unit_id = pg_temp.unit('abc26') and house_key = 'siracusa';
reset role;
select is(pg_temp.leaders('abc26'), array['cand:alexandria', 'sira:siracusa'], 'o de outra região não revoga');
set local role authenticated;
select pg_temp.login('rmgr');
update public.role_assignments set revoked_at = now()
where role = 'house_coordinator' and unit_id = pg_temp.unit('abc26') and house_key = 'siracusa';
reset role;
select is(pg_temp.leaders('abc26'), array['cand:alexandria'], 'o coordenador regional revoga o nomeado pelo estado');

-- Um porta-voz vigente por unidade também no banco (o índice fecha a corrida entre duas nomeações).
select throws_ok(
  $$ insert into public.role_assignments (profile_id, role, unit_id) values (pg_temp.person('ate2'), 'spokesperson', pg_temp.unit('eq26')) $$,
  '23505', null, 'o banco recusa um segundo porta-voz vigente');

select * from finish();
rollback;
