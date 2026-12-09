-- Alocação pela cobertura e movimentação em lote (#528, ADR 0020 §4, §5 e §7). Quem conclui o perfil entra na região
-- que cobre o seu distrito ou município (sem cobertura, no estado) e muda junto quando troca de cidade. Quem está em
-- equipe não sai dela. Quando a cobertura muda, membros e equipes regionais passam para a nova região, com histórico e
-- `audit_log`. A equipe que ficaria mista exige a decisão da coordenação estadual, que a prévia (`p_dry_run`) mostra
-- antes. Pessoas e regiões fictícias, só dentro desta transação.
begin;
create extension if not exists pgtap with schema extensions;

select plan(38);

insert into public.units (type_id, parent_id, slug, name, path)
select t.id, u.id, v.slug, v.slug, v.slug::extensions.ltree
from (values ('region', 'SP', 'ra528'), ('region', 'SP', 'rb528'), ('region', 'MG', 'rm528')) as v (type_key, state, slug)
join public.unit_types t on t.key = v.type_key
join public.units u on u.state_code = v.state;

create temp table people (name text primary key, id uuid not null unique);
insert into people values
  ('spm', '00000000-0000-0000-0000-000000528101'),
  ('p1',  '00000000-0000-0000-0000-000000528102'),
  ('p2',  '00000000-0000-0000-0000-000000528103'),
  ('p3',  '00000000-0000-0000-0000-000000528104'),
  ('p4',  '00000000-0000-0000-0000-000000528105'),
  ('p5',  '00000000-0000-0000-0000-000000528106'),
  ('p6',  '00000000-0000-0000-0000-000000528107');
grant select on people to authenticated;

create function pg_temp.person(p_name text) returns uuid language sql stable as $$ select id from people where name = p_name $$;
create function pg_temp.unit(p_code text) returns uuid language sql stable as $$
  select id from public.units where state_code = p_code or slug = p_code order by path limit 1
$$;
create function pg_temp.login(p_name text) returns void language sql as $$
  select set_config('request.jwt.claims', json_build_object('sub', pg_temp.person(p_name), 'role', 'authenticated')::text, true)
$$;
-- Cria a pessoa já com o perfil (o gatilho do perfil faz a alocação).
create function pg_temp.add_person(p_name text, p_municipality integer, p_district integer default null)
returns void language sql as $$
  insert into auth.users (id, email) values (pg_temp.person(p_name), p_name || '528@exemplo.org');
  insert into public.profiles (id, display_name_enc, municipality_code, district_code, consent_version)
  values (pg_temp.person(p_name), 'v1.AAAAAAAAAAAAAAAA.' || rpad(p_name, 22, 'x'), p_municipality, p_district, 'v1');
$$;
create function pg_temp.open_unit(p_name text) returns uuid language sql stable as $$
  select unit_id from public.unit_members where profile_id = pg_temp.person(p_name) and left_at is null
$$;
-- Põe a pessoa numa equipe (como fariam as funções de equipe): encerra o vínculo e abre o da equipe.
create function pg_temp.put_in_team(p_name text, p_team text) returns void language sql as $$
  update public.unit_members set left_at = now(), left_reason = 'moved' where profile_id = pg_temp.person(p_name) and left_at is null;
  insert into public.unit_members (unit_id, profile_id) values (pg_temp.unit(p_team), pg_temp.person(p_name));
$$;
create function pg_temp.add_team(p_slug text, p_parent text) returns void language sql as $$
  insert into public.units (type_id, parent_id, slug, name, path)
  select t.id, pg_temp.unit(p_parent), p_slug, p_slug, p_slug::extensions.ltree from public.unit_types t where t.key = 'team'
$$;
create function pg_temp.moves(p_name text) returns int language sql stable as $$
  select count(*)::int from public.audit_log where event = 'member_moved' and target_id = pg_temp.person(p_name)
$$;

-- O gestor de SP desenha: A cobre dois municípios; B, um distrito da capital.
insert into auth.users (id, email) values (pg_temp.person('spm'), 'spm528@exemplo.org');
insert into public.profiles (id, display_name_enc, municipality_code, consent_version)
values (pg_temp.person('spm'), 'v1.AAAAAAAAAAAAAAAA.' || rpad('spm', 22, 'x'), 3106200, 'v1');
update public.profiles set access_status = 'active', status = 'active' where id = pg_temp.person('spm');
insert into public.consent_acceptances (user_id, version) values (pg_temp.person('spm'), app.current_consent_version());
insert into public.house_members (profile_id, house_key, join_method, joined_at, accepted_at)
values (pg_temp.person('spm'), 'esparta', 'self', now() - interval '8 days', now() - interval '8 days');
insert into public.role_assignments (profile_id, role, unit_id) values (pg_temp.person('spm'), 'manager', pg_temp.unit('SP'));

set local role authenticated;
select pg_temp.login('spm');
select public.set_region_coverage(pg_temp.unit('ra528'), array[3547809, 3548708], array[]::integer[]);
select public.set_region_coverage(pg_temp.unit('rb528'), array[]::integer[], array[355030801]);
reset role;
select ok(exists (select 1 from pg_locks where locktype = 'advisory' and pid = pg_backend_pid()
                  and ((classid::bigint << 32) | objid::bigint) = hashtext('region_coverage:SP')::bigint),
  'a gravação trava o estado (pg_advisory_xact_lock): duas gravações no mesmo estado entram em fila');

-- 1. Alocação ao concluir o perfil.
select pg_temp.add_person('p1', 3547809);
select pg_temp.add_person('p2', 3550308);
select pg_temp.add_person('p3', 3550308, 355030801);
select is(pg_temp.open_unit('p1'), pg_temp.unit('ra528'), 'município coberto: entra na região');
select is(pg_temp.open_unit('p2'), pg_temp.unit('SP'), 'município sem cobertura: fica no estado');
select is(pg_temp.open_unit('p3'), pg_temp.unit('rb528'), 'distrito coberto: entra na região do distrito');

-- 2. Trocar de cidade move a pessoa, com histórico e auditoria.
update public.profiles set municipality_code = 3548708, district_code = null where id = pg_temp.person('p2');
select is(pg_temp.open_unit('p2'), pg_temp.unit('ra528'), 'trocou para cidade coberta: vai para a região');
select is((select left_reason from public.unit_members where profile_id = pg_temp.person('p2') and unit_id = pg_temp.unit('SP')),
  'moved', 'o vínculo com o estado fica no histórico como movido');
select is(pg_temp.moves('p2'), 1, 'a troca grava member_moved');
update public.profiles set district_code = 355030802 where id = pg_temp.person('p3');
select is(pg_temp.open_unit('p3'), pg_temp.unit('SP'), 'trocou para distrito sem cobertura: volta ao estado');
update public.profiles set municipality_code = 3106200, district_code = null where id = pg_temp.person('p3');
select is(pg_temp.open_unit('p3'), pg_temp.unit('MG'), 'trocou de estado: vai para o novo estado');
select is((select count(*)::int from public.unit_members where profile_id = pg_temp.person('p3') and left_at is null), 1,
  'continua com um vínculo aberto só');

-- 3. Quem está em equipe não sai dela ao trocar de cidade.
select pg_temp.add_team('ta528', 'ra528');
select pg_temp.add_person('p4', 3547809);
select pg_temp.put_in_team('p4', 'ta528');
update public.profiles set municipality_code = 3550308, district_code = 355030801 where id = pg_temp.person('p4');
select is(pg_temp.open_unit('p4'), pg_temp.unit('ta528'), 'membro de equipe que troca de cidade continua na equipe');

-- 4. Mudança de cobertura move os membros da região (não os de equipe). A prévia não muda nada.
set local role authenticated;
select pg_temp.login('spm');
select is((public.set_region_coverage(pg_temp.unit('rb528'), array[3547809], array[355030801], p_dry_run => true) ->> 'members_moved')::int,
  1, 'a prévia conta quem muda de região');
reset role;
select is(pg_temp.open_unit('p1'), pg_temp.unit('ra528'), 'a prévia não move ninguém');
set local role authenticated;
select pg_temp.login('spm');
select is((select count(*)::int from public.unit_coverage where unit_id = pg_temp.unit('rb528')), 1, 'nem muda a cobertura');
select lives_ok($$ select public.set_region_coverage(pg_temp.unit('rb528'), array[3547809], array[355030801]) $$,
  'a coordenação estadual passa o município para a outra região');
reset role;
select is(pg_temp.open_unit('p1'), pg_temp.unit('rb528'), 'o membro da região passa junto');
select is((select left_reason from public.unit_members where profile_id = pg_temp.person('p1') and unit_id = pg_temp.unit('ra528')),
  'moved', 'o vínculo antigo fica no histórico');
select is((select actor_id from public.audit_log where event = 'member_moved' and target_id = pg_temp.person('p1')),
  pg_temp.person('spm'), 'a movimentação em lote grava member_moved com quem mudou a cobertura');
select is(pg_temp.open_unit('p2'), pg_temp.unit('ra528'), 'quem mora em área que não mudou fica onde está');
select is(pg_temp.open_unit('p4'), pg_temp.unit('ta528'), 'membro de equipe não é tirado dela');

-- 5. Equipe regional cujos membros passam todos para a outra região: a equipe vai junto.
select pg_temp.add_team('tb528', 'rb528');
select pg_temp.add_person('p5', 3548708);
select pg_temp.put_in_team('p1', 'tb528');
select pg_temp.put_in_team('p5', 'tb528');
set local role authenticated;
select pg_temp.login('spm');
select is((public.set_region_coverage(pg_temp.unit('ra528'), array[3547809, 3548708], array[]::integer[]) ->> 'teams_moved')::int,
  1, 'a equipe toda coberta pela outra região passa junto');
reset role;
select is((select parent_id from public.units where slug = 'tb528'), pg_temp.unit('ra528'), 'a equipe fica sob a nova região');
select is(pg_temp.open_unit('p5'), pg_temp.unit('tb528'), 'os membros continuam na equipe');
select is((select count(*)::int from public.audit_log where event = 'team_moved' and target_id = pg_temp.unit('tb528')),
  1, 'a mudança da equipe fica no audit_log');

-- 6. Equipe que ficaria mista: sem decisão, recusa; a prévia aponta a equipe.
set local role authenticated;
select pg_temp.login('spm');
select throws_ok(
  $$ select public.set_region_coverage(pg_temp.unit('rb528'), array[3548708], array[355030801]) $$,
  'PT409', null, 'equipe que ficaria mista sem decisão: recusa salvar');
select is(
  (public.set_region_coverage(pg_temp.unit('rb528'), array[3548708], array[355030801], p_dry_run => true)
     -> 'mixed_teams' -> 0 ->> 'team')::uuid,
  pg_temp.unit('tb528'), 'a prévia mostra a equipe que ficaria mista');
select ok(
  (public.set_region_coverage(pg_temp.unit('rb528'), array[3548708], array[355030801], p_dry_run => true)
     -> 'mixed_teams' -> 0 ->> 'decision_required')::boolean,
  'e diz que ela pede decisão');
select throws_ok(
  $$ select public.set_region_coverage(pg_temp.unit('rb528'), array[3548708], array[355030801],
       jsonb_build_object(pg_temp.unit('tb528'), pg_temp.unit('rm528'))) $$,
  'PT422', null, 'decisão por unidade fora do estado: recusada');

-- 6a. Decisão "manter na região": quem não é coberto por ela sai da equipe e vai para a região da sua área.
select lives_ok(
  $$ select public.set_region_coverage(pg_temp.unit('rb528'), array[3548708], array[355030801],
       jsonb_build_object(pg_temp.unit('tb528'), pg_temp.unit('ra528'))) $$,
  'com a decisão de manter na região, salva');
reset role;
select is(pg_temp.open_unit('p1'), pg_temp.unit('tb528'), 'quem é coberto pela região escolhida fica na equipe');
select is(pg_temp.open_unit('p5'), pg_temp.unit('rb528'), 'quem não é sai da equipe e vai para a região da sua área');

-- 6b. Decisão "subir para o estado": a equipe passa a ser estadual e ninguém sai.
select pg_temp.put_in_team('p2', 'tb528');
set local role authenticated;
select pg_temp.login('spm');
select lives_ok(
  $$ select public.set_region_coverage(pg_temp.unit('rb528'), array[3548708], array[355030801],
       jsonb_build_object(pg_temp.unit('tb528'), pg_temp.unit('SP'))) $$,
  'com a decisão de subir a equipe, salva');
reset role;
select is((select parent_id from public.units where slug = 'tb528'), pg_temp.unit('SP'), 'a equipe sobe para o estado');
select is(pg_temp.open_unit('p2'), pg_temp.unit('tb528'), 'e ninguém sai dela');

-- 7. Equipe que já era mista (troca de cidade, ADR 0020 §7) não trava outra mudança: só aparece no aviso.
select pg_temp.add_person('p6', 3547809);
select pg_temp.put_in_team('p6', 'ta528');
set local role authenticated;
select pg_temp.login('spm');
select lives_ok($$ select public.set_region_coverage(pg_temp.unit('ra528'), array[3547809], array[]::integer[]) $$,
  'equipe que já era mista não trava outra mudança');
reset role;
select is((select count(*)::int from public.audit_log where event = 'region_coverage_changed' and to_unit_id = pg_temp.unit('ra528')
           and from_unit_id is null),
  2, 'salvar a mesma lista de áreas não grava evento');
set local role authenticated;
select pg_temp.login('spm');
select ok(
  (select bool_and(not (t ->> 'decision_required')::boolean) and count(*) = 1
   from jsonb_array_elements(public.set_region_coverage(pg_temp.unit('ra528'), array[3547809], array[]::integer[],
                             p_dry_run => true) -> 'mixed_teams') as t),
  'ela aparece no aviso sem pedir decisão');

-- 8. Os eventos guardam só ids e contagens.
reset role;
select is((select count(*)::int from public.audit_log where event in ('member_moved', 'team_moved', 'region_coverage_changed')
           and reason is not null), 0, 'os eventos não guardam texto');

select * from finish();
rollback;
