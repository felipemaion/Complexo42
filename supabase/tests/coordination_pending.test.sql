-- "Para fazer agora" (#678): `coordination_pending()` conta, por fila, só o que quem chama pode decidir, com o mesmo
-- recorte das próprias filas (nacional x estadual x região x casa). Pessoas e regiões fictícias, só nesta transação.
begin;
create extension if not exists pgtap with schema extensions;

select plan(11);

insert into public.units (type_id, parent_id, slug, name, path)
select t.id, u.id, v.slug, v.slug, v.slug::extensions.ltree
from (values ('region', 'SP', 'qa678'), ('region', 'SP', 'qb678')) as v (type_key, state, slug)
join public.unit_types t on t.key = v.type_key
join public.units u on u.state_code = v.state;

insert into public.units (type_id, parent_id, slug, name, path)
select t.id, r.id, 'ta678', 'Equipe 678', 'ta678'::extensions.ltree
from public.unit_types t, public.units r where t.key = 'team' and r.slug = 'qa678';

create temp table people (name text primary key, id uuid not null unique);
insert into people
select name, ('00000000-0000-0000-0000-000000678' || lpad(n::text, 3, '0'))::uuid
from unnest(array['nat', 'st', 'mon', 'far', 'house', 'lead', 'm1', 'm2', 'wa', 'w0']) with ordinality as x (name, n);
grant select on people to authenticated;

create function pg_temp.person(p_name text) returns uuid language sql stable as $$ select id from people where name = p_name $$;
create function pg_temp.unit(p_slug text) returns uuid language sql stable security definer as $$ select id from public.units where slug = p_slug $$;
create function pg_temp.state_unit(p_code text) returns uuid language sql stable security definer as $$ select id from public.units where state_code = p_code $$;
create function pg_temp.login(p_name text) returns void language sql as $$
  select set_config('request.jwt.claims', json_build_object('sub', pg_temp.person(p_name), 'role', 'authenticated')::text, true)
$$;
-- "fila=total", em ordem: uma linha legível por papel.
create function pg_temp.pending() returns text language sql as $$
  select coalesce(string_agg(queue || '=' || total, ' ' order by queue), '') from public.coordination_pending()
$$;

insert into auth.users (id, email) select id, name || '678@exemplo.org' from people;
insert into public.profiles (id, display_name_enc, municipality_code, consent_version)
select id, 'v1.AAAAAAAAAAAAAAAA.' || rpad(name, 22, 'x'), 3547809, 'v1' from people;
update public.profiles set access_status = 'active', status = 'active' where id in (select id from people);
update public.profiles set access_status = 'waitlisted' where id in (pg_temp.person('wa'), pg_temp.person('w0'));
insert into public.consent_acceptances (user_id, version) select id, app.current_consent_version() from people;
insert into public.house_members (profile_id, house_key, join_method, joined_at, accepted_at)
select id, 'esparta', 'self', now() - interval '8 days', now() - interval '8 days' from people;

update public.unit_members set left_at = now(), left_reason = 'moved' where profile_id in (select id from people) and left_at is null;
insert into public.unit_members (unit_id, profile_id)
values (pg_temp.unit('ta678'), pg_temp.person('lead')), (pg_temp.unit('ta678'), pg_temp.person('m1')),
       (pg_temp.unit('ta678'), pg_temp.person('m2')), (pg_temp.unit('qa678'), pg_temp.person('wa'));
update public.unit_members set member_role = 'lead' where profile_id = pg_temp.person('lead') and left_at is null;

insert into public.role_assignments (profile_id, role, unit_id, house_key) values
  (pg_temp.person('nat'), 'manager', (select id from public.units where parent_id is null), null),
  (pg_temp.person('st'), 'manager', pg_temp.state_unit('SP'), null),
  (pg_temp.person('mon'), 'monitor', pg_temp.unit('qa678'), null),
  (pg_temp.person('far'), 'manager', pg_temp.unit('qb678'), null),
  (pg_temp.person('house'), 'house_coordinator', pg_temp.state_unit('SP'), 'esparta');

-- Uma entrega de cada: a de um membro e a da própria líder (que ela não aprova); uma em andamento não conta.
insert into public.team_missions (id, unit_id, title, due_on)
values ('00000000-0000-0000-0000-000000678900', pg_temp.unit('ta678'), 'Missão 678', app.local_today() + 30);
insert into public.team_tasks (mission_id, unit_id, title, assignee_id, due_on, status)
select '00000000-0000-0000-0000-000000678900', pg_temp.unit('ta678'), v.title, pg_temp.person(v.who), app.local_today() + 10, v.status
from (values ('Entregue do membro', 'm1', 'delivered'), ('Entregue da líder', 'lead', 'delivered'), ('Em andamento', 'm2', 'doing'))
  as v (title, who, status);

insert into public.profile_academy_years (profile_id, year_hmac, year_enc)
values (pg_temp.person('m1'), repeat('a', 64), 'v1.AAAAAAAAAAAAAAAA.BBBBBBBBBBBBBBBBBBBBBB');
insert into public.skill_suggestions (profile_id, name) values (pg_temp.person('m1'), 'Tocar sanfona');

update public.cycle_windows set swap_mode = 'open', swap_opened_at = null where singleton;
insert into public.team_swap_requests (profile_id, from_team_id) values (pg_temp.person('m2'), pg_temp.unit('ta678'));

insert into public.conversations (id, started_by) values ('00000000-0000-0000-0000-000000678901', pg_temp.person('m1'));
insert into public.conversation_participants (conversation_id, profile_id, peer_id)
values ('00000000-0000-0000-0000-000000678901', pg_temp.person('m1'), pg_temp.person('m2')),
       ('00000000-0000-0000-0000-000000678901', pg_temp.person('m2'), pg_temp.person('m1'));
insert into public.message_reports (conversation_id, reporter_id, reported_id, reason)
values ('00000000-0000-0000-0000-000000678901', pg_temp.person('m1'), pg_temp.person('m2'), 'spam');

set local role authenticated;

select pg_temp.login('nat');
select is(pg_temp.pending(), 'academy=1 deliveries=2 reports=1 skills=1 swaps=1 waitlist=2', 'nacional: as seis filas, com quem espera sem unidade');
select pg_temp.login('st');
select is(pg_temp.pending(), 'deliveries=2 reports=1 swaps=1 waitlist=1', 'estadual: só o estado; turma e habilidade são da nacional');
select is((select count(*)::int from public.list_waitlist(200)), 1, 'a contagem da espera é a mesma da fila');
select is((select count(*)::int from public.message_reports_to_review()), 1, 'e a das denúncias também');
select is((select count(*)::int from public.team_swaps_to_decide()), 1, 'e a dos pedidos de troca');
select pg_temp.login('mon');
select is(pg_temp.pending(), 'deliveries=2', 'monitor: só as entregas do escopo dele');
select pg_temp.login('lead');
select is(pg_temp.pending(), 'deliveries=1', 'líder: as entregas da equipe, menos a própria');
select pg_temp.login('far');
select is(pg_temp.pending(), '', 'gestor de outra região não conta nada daqui');
select pg_temp.login('house');
select is(pg_temp.pending(), '', 'coordenação de casa não decide nenhuma destas filas');
select pg_temp.login('m1');
select is(pg_temp.pending(), '', 'membro comum: nada');

reset role;
set local role anon;
select throws_ok('select * from public.coordination_pending()', '42501', null, 'sem sessão não executa');

select * from finish();
rollback;
