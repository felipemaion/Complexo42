-- Onde a equipe fica (#528, ADR 0020 §6): a equipe regional só aceita quem a região cobre; a estadual só o gestor do
-- estado cria, com gente do estado; a nacional só o gestor nacional. Quem sai da equipe volta para a unidade da sua área.
-- Também: a decisão sobre a equipe mista só vale para o estado ou uma região de algum integrante, o gatilho do perfil
-- respeita a trava do estado e a prévia não grava no audit_log. Pessoas e regiões fictícias, só nesta transação.
begin;
create extension if not exists pgtap with schema extensions;

select plan(25);

insert into public.units (type_id, parent_id, slug, name, path)
select t.id, u.id, v.slug, v.slug, v.slug::extensions.ltree
from (values ('region', 'SP', 'qa528'), ('region', 'SP', 'qb528'), ('region', 'SP', 'qc528'), ('region', 'SP', 'qd528'))
  as v (type_key, state, slug)
join public.unit_types t on t.key = v.type_key
join public.units u on u.state_code = v.state;

create temp table people (name text primary key, id uuid not null unique, municipality integer not null);
insert into people values
  ('nat',   '00000000-0000-0000-0000-000000528201', 3106200),  -- manager nacional
  ('spm',   '00000000-0000-0000-0000-000000528202', 3106200),  -- manager de SP
  ('spmon', '00000000-0000-0000-0000-000000528203', 3106200),  -- monitor de SP
  ('am',    '00000000-0000-0000-0000-000000528204', 3106200),  -- manager da região A
  ('x1',    '00000000-0000-0000-0000-000000528205', 3547809),  -- coberto por A
  ('x2',    '00000000-0000-0000-0000-000000528206', 3548708),  -- coberto por B
  ('x3',    '00000000-0000-0000-0000-000000528207', 3106200),  -- MG
  ('x4',    '00000000-0000-0000-0000-000000528208', 3547809),
  ('x5',    '00000000-0000-0000-0000-000000528209', 3548708),
  ('x6',    '00000000-0000-0000-0000-000000528210', 3547809),
  ('x7',    '00000000-0000-0000-0000-000000528211', 3550308);  -- sem cobertura (estado)
grant select on people to authenticated;

create function pg_temp.person(p_name text) returns uuid language sql stable as $$ select id from people where name = p_name $$;
create function pg_temp.unit(p_code text) returns uuid language sql stable as $$
  select id from public.units where state_code = p_code or slug = p_code or (p_code = 'br' and parent_id is null) order by path limit 1
$$;
create function pg_temp.login(p_name text) returns void language sql as $$
  select set_config('request.jwt.claims', json_build_object('sub', pg_temp.person(p_name), 'role', 'authenticated')::text, true)
$$;
create function pg_temp.open_unit(p_name text) returns uuid language sql stable as $$
  select unit_id from public.unit_members where profile_id = pg_temp.person(p_name) and left_at is null
$$;
create function pg_temp.added(p_team uuid, p_name text) returns boolean language sql as $$
  select added from public.add_team_members(p_team, array[pg_temp.person(p_name)])
$$;
-- Põe a pessoa na equipe direto no banco (como uma troca de cidade de quem já estava nela).
create function pg_temp.put_in_team(p_name text, p_team uuid) returns void language sql as $$
  update public.unit_members set left_at = now(), left_reason = 'moved' where profile_id = pg_temp.person(p_name) and left_at is null;
  insert into public.unit_members (unit_id, profile_id) values (p_team, pg_temp.person(p_name));
$$;

-- A cobertura vem antes das pessoas: o cadastro já as aloca.
insert into public.unit_coverage (unit_id, municipality_code) values
  (pg_temp.unit('qa528'), 3547809), (pg_temp.unit('qb528'), 3548708), (pg_temp.unit('qd528'), 3534401);

insert into auth.users (id, email) select id, name || '528@exemplo.org' from people;
insert into public.profiles (id, display_name_enc, municipality_code, consent_version)
select id, 'v1.AAAAAAAAAAAAAAAA.' || rpad(name, 22, 'x'), municipality, 'v1' from people;
update public.profiles set access_status = 'active', status = 'active' where id in (select id from people);
insert into public.consent_acceptances (user_id, version) select id, app.current_consent_version() from people;
insert into public.house_members (profile_id, house_key, join_method, joined_at, accepted_at)
select id, 'esparta', 'self', now() - interval '8 days', now() - interval '8 days' from people;
insert into public.role_assignments (profile_id, role, unit_id) values
  (pg_temp.person('nat'), 'manager', pg_temp.unit('br')),
  (pg_temp.person('spm'), 'manager', pg_temp.unit('SP')),
  (pg_temp.person('spmon'), 'monitor', pg_temp.unit('SP')),
  (pg_temp.person('am'), 'manager', pg_temp.unit('qa528'));

create temp table teams (key text primary key, id uuid not null);
grant select, insert on teams to authenticated;
create function pg_temp.team(p_key text) returns uuid language sql stable as $$ select id from teams where key = p_key $$;

set local role authenticated;

-- 1. Equipe regional: só quem a região cobre.
select pg_temp.login('am');
insert into teams select 'ta', public.create_team(pg_temp.unit('qa528'), 'Equipe regional');
select ok(pg_temp.added(pg_temp.team('ta'), 'x1'), 'a equipe regional aceita quem a região cobre');
select ok(not pg_temp.added(pg_temp.team('ta'), 'x2'), 'e recusa quem é de outra região');

-- 2. Equipe estadual: só o gestor do estado cria, com gente do estado.
select pg_temp.login('spmon');
select throws_ok($$ select public.create_team(pg_temp.unit('SP'), 'Equipe do estado') $$,
  '42501', null, 'monitor do estado NÃO cria equipe estadual');
select pg_temp.login('am');
select throws_ok($$ select public.create_team(pg_temp.unit('SP'), 'Equipe do estado') $$,
  '42501', null, 'gestor regional NÃO cria equipe estadual');
select pg_temp.login('spm');
insert into teams select 'ts', public.create_team(pg_temp.unit('SP'), 'Equipe do estado');
select ok(pg_temp.team('ts') is not null, 'o gestor estadual cria equipe estadual');
select ok(pg_temp.added(pg_temp.team('ts'), 'x4'), 'a equipe estadual aceita gente de uma região');
select ok(pg_temp.added(pg_temp.team('ts'), 'x5'), 'e de outra região do mesmo estado');
select ok(not pg_temp.added(pg_temp.team('ts'), 'x3'), 'e recusa gente de outro estado');

-- 3. Equipe nacional: só o gestor nacional.
select throws_ok($$ select public.create_team(pg_temp.unit('br'), 'Equipe nacional') $$,
  '42501', null, 'gestor estadual NÃO cria equipe nacional');
select pg_temp.login('nat');
insert into teams select 'tn', public.create_team(pg_temp.unit('br'), 'Equipe nacional');
select ok(pg_temp.added(pg_temp.team('tn'), 'x3'), 'a equipe nacional aceita gente de qualquer estado');
select ok(pg_temp.added(pg_temp.team('tn'), 'x2'), 'idem');

-- 4. Quem sai da equipe volta para a unidade da sua área (a região, não o estado).
select pg_temp.login('am');
select ok(public.remove_team_member(pg_temp.team('ta'), pg_temp.person('x1')), 'a coordenação tira da equipe');
reset role;
select is(pg_temp.open_unit('x1'), pg_temp.unit('qa528'), 'quem sai da equipe regional volta para a região da sua área');
set local role authenticated;

-- 5. Região ainda sem áreas não restringe (regiões anteriores à cobertura).
select pg_temp.login('spm');
insert into teams select 'tc', public.create_team(pg_temp.unit('qc528'), 'Equipe sem desenho');
select ok(pg_temp.added(pg_temp.team('tc'), 'x6'), 'região sem áreas desenhadas ainda aceita gente do estado');

-- 6. Decisão sobre equipe mista: só o estado ou uma região de algum integrante.
select ok(pg_temp.added(pg_temp.team('ta'), 'x1'), 'x1 volta para a equipe regional');
reset role;
update public.profiles set municipality_code = 3548708 where id = pg_temp.person('x1');  -- continua na equipe
select pg_temp.put_in_team('x6', pg_temp.team('ta'));                                     -- a equipe fica mista
set local role authenticated;
select pg_temp.login('spm');
select throws_ok(
  $$ select public.set_region_coverage(pg_temp.unit('qa528'), array[3547809], array[]::integer[],
       jsonb_build_object(pg_temp.team('ta'), pg_temp.unit('qd528'))) $$,
  'PT422', null, 'manter numa região que não cobre nenhum integrante: recusado');
select lives_ok(
  $$ select public.set_region_coverage(pg_temp.unit('qa528'), array[3547809], array[]::integer[],
       jsonb_build_object(pg_temp.team('ta'), pg_temp.unit('qb528'))) $$,
  'manter na região de um integrante: aceito');
reset role;
select is((select parent_id from public.units where id = pg_temp.team('ta')), pg_temp.unit('qb528'),
  'a equipe passa para a região escolhida');
select is(pg_temp.open_unit('x1'), pg_temp.team('ta'), 'quem a região escolhida cobre fica');
select is(pg_temp.open_unit('x6'), pg_temp.unit('qa528'), 'quem ela não cobre volta para a região da sua área');

-- 7. O gatilho do perfil espera a gravação da cobertura do estado (trava compartilhada).
update public.profiles set municipality_code = 3534401 where id = pg_temp.person('x7');
select ok(exists (select 1 from pg_locks where locktype = 'advisory' and pid = pg_backend_pid() and mode = 'ShareLock'
                  and ((classid::bigint << 32) | objid::bigint) = hashtext('region_coverage:SP')::bigint),
  'a alocação no perfil toma a trava compartilhada do estado');
select is(pg_temp.open_unit('x7'), pg_temp.unit('qd528'), 'e aloca pela cobertura vigente');

-- 8. A prévia não grava no audit_log.
create temp table before_preview as select count(*)::int as n from public.audit_log;
set local role authenticated;
select pg_temp.login('spm');
select public.set_region_coverage(pg_temp.unit('qd528'), array[]::integer[], array[]::integer[], p_dry_run => true);
reset role;
select is((select count(*)::int from public.audit_log), (select n from before_preview), 'a prévia não deixa nada no audit_log');
select is(pg_temp.open_unit('x7'), pg_temp.unit('qd528'), 'nem move ninguém');

-- 9. Fora do escopo continua negado.
set local role authenticated;
select pg_temp.login('am');
select throws_ok($$ select public.create_team(pg_temp.unit('qb528'), 'Outra região') $$,
  '42501', null, 'gestor regional NÃO cria equipe em outra região');

reset role;
select * from finish();
rollback;
