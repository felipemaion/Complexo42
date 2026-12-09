-- Regiões não atravessam estado (#528, revisão do #531): a decisão sobre equipe mista só vale para uma região do mesmo
-- estado, mesmo que uma integrante tenha se mudado para outro; a equipe de região ainda sem áreas só aceita gente do
-- estado dela. E as funções de equipe tomam a trava compartilhada do estado da pessoa (a mesma da gravação da
-- cobertura). Pessoas e regiões fictícias, só nesta transação.
begin;
create extension if not exists pgtap with schema extensions;

select plan(7);

insert into public.units (type_id, parent_id, slug, name, path)
select t.id, u.id, v.slug, v.slug, v.slug::extensions.ltree
from (values ('region', 'SP', 'sa528'), ('region', 'SP', 'sn528'), ('region', 'MG', 'sm528')) as v (type_key, state, slug)
join public.unit_types t on t.key = v.type_key
join public.units u on u.state_code = v.state;

create temp table people (name text primary key, id uuid not null unique, municipality integer not null);
insert into people values
  ('spm', '00000000-0000-0000-0000-000000528301', 3106200),  -- manager de SP
  ('y1',  '00000000-0000-0000-0000-000000528302', 3547809),  -- coberto por A (SP)
  ('y2',  '00000000-0000-0000-0000-000000528303', 3547809),  -- vai se mudar para MG
  ('y3',  '00000000-0000-0000-0000-000000528304', 3106200),  -- MG
  ('y4',  '00000000-0000-0000-0000-000000528305', 3550308);  -- SP, sem cobertura
grant select on people to authenticated;

create function pg_temp.person(p_name text) returns uuid language sql stable as $$ select id from people where name = p_name $$;
create function pg_temp.unit(p_code text) returns uuid language sql stable as $$
  select id from public.units where state_code = p_code or slug = p_code order by path limit 1
$$;
create function pg_temp.login(p_name text) returns void language sql as $$
  select set_config('request.jwt.claims', json_build_object('sub', pg_temp.person(p_name), 'role', 'authenticated')::text, true)
$$;
create function pg_temp.added(p_team uuid, p_name text) returns boolean language sql as $$
  select added from public.add_team_members(p_team, array[pg_temp.person(p_name)])
$$;

insert into public.unit_coverage (unit_id, municipality_code) values
  (pg_temp.unit('sa528'), 3547809), (pg_temp.unit('sm528'), 3106200);
insert into auth.users (id, email) select id, name || '528@exemplo.org' from people;
insert into public.profiles (id, display_name_enc, municipality_code, consent_version)
select id, 'v1.AAAAAAAAAAAAAAAA.' || rpad(name, 22, 'x'), municipality, 'v1' from people;
update public.profiles set access_status = 'active', status = 'active' where id in (select id from people);
insert into public.consent_acceptances (user_id, version) select id, app.current_consent_version() from people;
insert into public.house_members (profile_id, house_key, join_method, joined_at, accepted_at)
select id, 'esparta', 'self', now() - interval '8 days', now() - interval '8 days' from people;
insert into public.role_assignments (profile_id, role, unit_id) values (pg_temp.person('spm'), 'manager', pg_temp.unit('SP'));

create temp table teams (key text primary key, id uuid not null);
grant select, insert on teams to authenticated;
create function pg_temp.team(p_key text) returns uuid language sql stable as $$ select id from teams where key = p_key $$;

set local role authenticated;
select pg_temp.login('spm');
insert into teams select 'ta', public.create_team(pg_temp.unit('sa528'), 'Equipe A');
select public.add_team_members(pg_temp.team('ta'), array[pg_temp.person('y1'), pg_temp.person('y2')]);
reset role;
select ok(exists (select 1 from pg_locks where locktype = 'advisory' and pid = pg_backend_pid() and mode = 'ShareLock'
                  and ((classid::bigint << 32) | objid::bigint) = hashtext('region_coverage:SP')::bigint),
  'add_team_members toma a trava compartilhada do estado da pessoa');

-- 1. Uma integrante se muda para MG (continua na equipe): a região de MG não vira decisão válida.
update public.profiles set municipality_code = 3106200 where id = pg_temp.person('y2');
set local role authenticated;
select pg_temp.login('spm');
select throws_ok(
  $$ select public.set_region_coverage(pg_temp.unit('sa528'), array[3547809], array[]::integer[],
       jsonb_build_object(pg_temp.team('ta'), pg_temp.unit('sm528'))) $$,
  'PT422', null, 'decisão por região de outro estado (mesmo cobrindo uma integrante): recusada');
select lives_ok(
  $$ select public.set_region_coverage(pg_temp.unit('sa528'), array[3547809], array[]::integer[],
       jsonb_build_object(pg_temp.team('ta'), pg_temp.unit('SP'))) $$,
  'decisão pelo estado da equipe: aceita');

-- 2. Região ainda sem áreas: só gente do estado dela.
insert into teams select 'tn', public.create_team(pg_temp.unit('sn528'), 'Equipe sem desenho');
select ok(pg_temp.added(pg_temp.team('tn'), 'y4'), 'região sem áreas aceita gente do seu estado');
select ok(not pg_temp.added(pg_temp.team('tn'), 'y3'), 'e recusa gente de outro estado');

-- 3. remove_team_member também espera a gravação da cobertura.
select ok(public.remove_team_member(pg_temp.team('tn'), pg_temp.person('y4')), 'a coordenação tira da equipe');
reset role;
select is((select unit_id from public.unit_members where profile_id = pg_temp.person('y4') and left_at is null),
  pg_temp.unit('SP'), 'e a pessoa volta para o estado (sem cobertura)');

select * from finish();
rollback;
