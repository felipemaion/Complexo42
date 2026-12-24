-- Quem não tem líder da casa acima (#828, ADR 0029 §2 e §5): a Nacional confere, e o envio só sai depois de alguém ter podido
-- conferir, com limite de 90 dias. Dados fictícios.
begin;
create extension if not exists pgtap with schema extensions;

select plan(46);

truncate public.badge_images, public.profile_badges, public.badges, public.questionnaire_data_grants, public.role_assignments, public.unit_members, public.series_trail_items, public.series_trail_links, public.series_trail_videos, public.series_events, public.house_members, public.news_reads, public.news,
  public.mission_template_items, public.mission_template_dependencies, public.mission_template_tasks, public.mission_template_spheres, public.mission_templates, public.team_task_items, public.team_task_dependencies, public.team_tasks, public.team_missions, public.unit_coverage, public.contact_requests, public.team_swap_requests, public.profile_region_overrides, public.relocation_requests, public.activity_link_checks, public.activity_response_links, public.activity_courses, public.activity_responses, public.activities, public.units;
delete from public.cycles;

create function pg_temp.add_unit(p_type text, p_parent text, p_slug text, p_state char(2) default null)
returns void language sql as $$
  insert into public.units (type_id, parent_id, slug, name, state_code, path)
  select t.id, (select u.id from public.units as u where u.slug = p_parent), p_slug, p_slug, p_state, p_slug::extensions.ltree
  from public.unit_types as t where t.key = p_type
$$;
select pg_temp.add_unit('national', null, 'br');
select pg_temp.add_unit('state', 'br', 'sp', 'SP');
select pg_temp.add_unit('region', 'sp', 'abc');
select pg_temp.add_unit('team', 'abc', 'eq1');
select pg_temp.add_unit('region', 'sp', 'zl');
select pg_temp.add_unit('team', 'zl', 'eqz');

create temp table unit_ids (slug text primary key, id uuid not null);
insert into unit_ids select slug, id from public.units;
grant select on unit_ids to authenticated;
create function pg_temp.unit(p_slug text) returns uuid language sql stable as $$ select id from unit_ids where slug = p_slug $$;

create temp table people (name text primary key, id uuid not null unique);
insert into people values
  ('nat',   '00000000-0000-0000-0000-000000082801'),  -- gestora da Nacional, membro da casa com séries
  ('nat2',  '00000000-0000-0000-0000-000000082802'),  -- quem vira o segundo gestor da Nacional
  ('spm',   '00000000-0000-0000-0000-000000082803'),  -- gestor de SP
  ('mon',   '00000000-0000-0000-0000-000000082804'),  -- monitor do ABC
  ('ana',   '00000000-0000-0000-0000-000000082805'),  -- membro numa região sem líder da casa
  ('lider', '00000000-0000-0000-0000-000000082806'),  -- membro em outra região; vira líder em SP
  ('rui',   '00000000-0000-0000-0000-000000082807');  -- membro de casa sem séries  -- membro da casa, sem papel  -- membro, casa sem séries, ABC
insert into auth.users (id, email) select id, name || '.605@exemplo.org' from people;
create function pg_temp.person(p_name text) returns uuid language sql stable as $$ select id from people where name = p_name $$;
create function pg_temp.login(p_name text) returns void language sql security definer as $$
  select set_config('request.jwt.claims', json_build_object('sub', pg_temp.person(p_name), 'role', 'authenticated')::text, true);
$$;
grant select on people to authenticated;

insert into public.profiles (id, display_name_enc, municipality_code, state_code, consent_version)
select id, 'v1.AAAAAAAAAAAAAAAA.BBBBBBBBBBBBBBBBBBBBBB', 3550308, 'SP', 'v1' from people;
insert into public.consent_acceptances (user_id, version) select id, app.current_consent_version() from public.profiles on conflict do nothing;
update public.profiles set access_status = 'active', status = 'active' where id in (select id from people);
insert into public.houses (key, active) values ('atenas', true), ('casa-x605', true) on conflict (key) do nothing;
insert into public.houses (key, active) select 'g-' || id::text, true from people on conflict do nothing;
insert into public.house_members (profile_id, house_key, join_method, joined_at, accepted_at)
select p.id,
       case when p.name in ('nat', 'ana', 'lider') then 'atenas' when p.name = 'rui' then 'casa-x605' else 'g-' || p.id::text end,
       'self', now() - interval '2 years', now() - interval '2 years'
from people as p on conflict do nothing;
delete from public.unit_members where profile_id in (select id from people);
insert into public.unit_members (unit_id, profile_id) select pg_temp.unit(case when name = 'lider' then 'eqz' else 'eq1' end), id from people;
insert into public.role_assignments (profile_id, role, unit_id) values
  (pg_temp.person('nat'), 'manager', pg_temp.unit('br')),
  (pg_temp.person('spm'), 'manager', pg_temp.unit('sp')),
  (pg_temp.person('mon'), 'monitor', pg_temp.unit('abc'));

insert into public.series_trail_houses (house_key, active_since) values ('atenas', now() - interval '2 years')
on conflict (house_key) do update set active_since = excluded.active_since;
-- O prazo final de todos já passou há muito: a guarda conta do envio, que cada caso ajusta.
create function pg_temp.enc() returns text language sql immutable as $$ select 'v1.AAAAAAAAAAAAAAAA.BBBBBBBBBBBBBBBBBBBBBB' $$;
create function pg_temp.sent(p_days integer) returns void language sql as $$
  delete from public.series_trail_items;
  insert into public.series_trail_items (house_member_id, item, status, analysis_enc, delivered_at)
  select h.id, 'analysis', 'delivered', pg_temp.enc(), now() - make_interval(days => p_days)
  from public.house_members as h where h.profile_id = pg_temp.person('ana') and h.left_at is null;
$$;
create function pg_temp.after_purge(p_days integer) returns integer language plpgsql as $$
begin
  perform pg_temp.sent(p_days);
  perform app.purge_series_trail();
  return (select count(*) from public.series_trail_items);
end;
$$;
create function pg_temp.keep_days() returns numeric language sql as $$
  select extract(epoch from app.series_item_keep_until(i) - now()) / 86400 from public.series_trail_items as i
$$;
-- O tempo passa: o envio e a anotação ficam mais velhos, e a limpeza roda.
create function pg_temp.pass_days(p_days integer) returns integer language plpgsql as $$
begin
  update public.series_trail_items set delivered_at = delivered_at - make_interval(days => p_days),
    unreviewable_at = unreviewable_at - make_interval(days => p_days);
  perform app.purge_series_trail();
  return (select count(*) from public.series_trail_items);
end;
$$;
create function pg_temp.national(p_on boolean) returns void language sql as $$
  update public.role_assignments set revoked_at = case when p_on then null else now() end where profile_id = pg_temp.person('nat');
$$;
create function pg_temp.listed() returns text language sql as $$
  select coalesce(string_agg(p.name, ',' order by p.name), '')
  from public.series_without_house_leader() as l join people as p on p.id = l.profile_id
$$;
create function pg_temp.waiting() returns integer language sql as $$
  select coalesce((select total from public.coordination_pending() where queue = 'series'), 0)
$$;
grant execute on function pg_temp.listed(), pg_temp.waiting() to authenticated;

select ok(not has_function_privilege('anon', 'public.series_without_house_leader()', 'execute'), 'anônimo não lê a lista');
select ok(not has_function_privilege('anon', 'public.my_series_without_reviewer()', 'execute'), 'nem o aviso');
select ok(not has_function_privilege('authenticated', 'app.series_reviewable(uuid)', 'execute'), 'a regra interna não se chama pela API');

-- 1. A lista: o membro sem líder da casa
select pg_temp.sent(1);
set local role authenticated;
select pg_temp.login('nat');
select is(pg_temp.listed(), 'ana,lider', 'a Nacional vê os membros sem líder da casa; nem ela mesma, nem quem é de casa sem séries');
select is((select unit_name || ':' || leads::text from public.series_without_house_leader() where profile_id = pg_temp.person('ana')), 'eq1:false', 'com a unidade, sem dizer que lidera');
select is((select profile_id from public.series_without_house_leader() limit 1), pg_temp.person('ana'), 'quem espera conferência vem primeiro');
select is(pg_temp.waiting(), 1, 'e conta em "Para fazer agora"');
select pg_temp.login('spm');
select is(pg_temp.listed() || pg_temp.waiting()::text, '0', 'gestor de estado não vê nem conta');
select pg_temp.login('mon');
select is(pg_temp.listed() || pg_temp.waiting()::text, '0', 'monitor também não');
select pg_temp.login('ana');
select is(pg_temp.listed(), '', 'nem a própria pessoa');

-- 2. Com líder em qualquer nível acima, é ele quem confere
reset role;
insert into public.role_assignments (profile_id, role, unit_id, house_key) values (pg_temp.person('lider'), 'house_coordinator', pg_temp.unit('sp'), 'atenas');
set local role authenticated;
select pg_temp.login('lider');
select is((select delivered from public.series_trail_pending_in('atenas', pg_temp.unit('sp')) where profile_id = pg_temp.person('ana')), 1, 'o líder do estado vê quem é da região');
select pg_temp.login('nat');
select is(pg_temp.listed(), 'lider', 'e a Nacional fica só com o líder');
select is(pg_temp.waiting(), 0, 'sem nada à espera dela');
reset role;
update public.role_assignments set revoked_at = now() where profile_id = pg_temp.person('lider');
set local role authenticated;
select is(pg_temp.listed(), 'ana,lider', 'se o líder perde o papel, quem dependia dele volta para a Nacional');
select is(pg_temp.waiting(), 1, 'com o que espera');
select lives_ok(format($$ select public.review_series_item(%L, 'analysis', 'incomplete') $$, pg_temp.person('ana')), 'e ela confere');

-- 3. Guarda, com alguém que pode conferir: 30 dias, como antes
reset role;
select is(pg_temp.after_purge(29), 1, 'com quem confira, no dia 29 o envio ainda está');
select is(pg_temp.after_purge(30), 0, 'e no dia 30 sai');

-- 4. Ninguém pode conferir: espera, até o dia 90
select pg_temp.national(false);
select is(pg_temp.after_purge(30), 1, 'sem ninguém que possa conferir, no dia 30 o envio fica');
select is((select unreviewable_at from public.series_trail_items), now(), 'e a limpeza anota');
select is(round(pg_temp.keep_days()), 60::numeric, 'a data mostrada é a do limite');
select is(pg_temp.after_purge(89), 1, 'no dia 89 ainda fica');
select is(pg_temp.after_purge(90), 0, 'no dia 90 sai, mesmo sem ninguém ter podido conferir');

-- 5. Alguém passa a poder: 30 dias a partir daí, sem passar do limite
select is(pg_temp.after_purge(45), 1, 'dia 45, ninguém');
select pg_temp.national(true);
select ok(pg_temp.keep_days() between 31 and 31.1, 'quem passa a poder tem 30 dias, mais um: a anotação é diária');
select is(pg_temp.pass_days(30), 1, 'quem entrou logo depois da limpeza ainda tem o envio 30 dias depois dela');
select is(pg_temp.pass_days(2), 0, 'passado o dia a mais, sai');
select pg_temp.national(false);
select is(pg_temp.after_purge(80), 1, 'dia 80, ninguém');
select pg_temp.national(true);
select is(round(pg_temp.keep_days()), 10::numeric, 'perto do limite, só o que falta para o dia 90');

-- Teve quem conferisse, ficou sem e voltou a ter: os 30 dias recomeçam.
select is(pg_temp.after_purge(28), 1, 'dia 28, com quem confira');
select ok((select unreviewable_at is null from public.series_trail_items), 'sem anotação');
select pg_temp.national(false);
select is(pg_temp.pass_days(11), 1, 'dia 39, sem ninguém: passa do dia 30 e fica');
select pg_temp.national(true);
select ok(pg_temp.keep_days() between 31 and 31.1, 'dia 39, com alguém de novo: os 30 dias recomeçam');
select is(pg_temp.pass_days(32), 0, 'e no dia 71 sai');

-- A anotação começa na véspera: alguém pode entrar entre o prazo e a limpeza seguinte.
select pg_temp.national(false);
select pg_temp.after_purge(-2);
select ok((select unreviewable_at is null from public.series_trail_items), 'dois dias antes do prazo, nada a anotar');
update public.series_trail_items set delivered_at = now() + interval '12 hours';
select app.purge_series_trail();
select ok((select unreviewable_at = now() from public.series_trail_items), 'na véspera, anota');
select pg_temp.national(true);
update public.series_trail_items set unreviewable_at = now() - interval '23 hours', delivered_at = now() - interval '11 hours';
select ok(pg_temp.keep_days() > 30, 'quem entra depois do prazo e antes da limpeza seguinte tem os 30 dias inteiros');

-- 6. Sem o aceite vigente ninguém lê a trilha da pessoa: o prazo também espera
delete from public.consent_acceptances where user_id = pg_temp.person('ana');
select is(pg_temp.after_purge(45), 1, 'sem o aceite do termo vigente, espera');
select is(pg_temp.after_purge(90), 0, 'até o mesmo limite');
insert into public.consent_acceptances (user_id, version) values (pg_temp.person('ana'), app.current_consent_version());

-- 7. A gestora única da Nacional não confere a própria trilha
set local role authenticated;
select pg_temp.login('nat');
select ok(public.my_series_without_reviewer(), 'gestora única: ninguém confere a dela, e a tela avisa');
select throws_ok(format($$ select public.set_series(%L, 'b', 'direct_entry') $$, pg_temp.person('nat')), '42501', null, 'nem ela mesma');
select pg_temp.login('ana');
select ok(not public.my_series_without_reviewer(), 'quem a Nacional confere não recebe o aviso');
reset role;
update public.role_assignments set revoked_at = null where profile_id = pg_temp.person('lider');
set local role authenticated;
select pg_temp.login('nat');
select ok(not public.my_series_without_reviewer(), 'com um líder da casa acima dela, o aviso some');
reset role;
update public.role_assignments set revoked_at = now() where profile_id = pg_temp.person('lider');
-- Outro gestor na raiz só pelo operador, sem sessão.
select set_config('request.jwt.claims', '', true);
insert into public.role_assignments (profile_id, role, unit_id) values (pg_temp.person('nat2'), 'manager', pg_temp.unit('br'));
set local role authenticated;
select pg_temp.login('nat');
select ok(not public.my_series_without_reviewer(), 'e com outro gestor nacional também');
select pg_temp.login('nat2');
select ok(pg_temp.listed() like '%nat%', 'e ele vê a primeira na lista');
select ok(app.can_manage_series(pg_temp.person('nat')), 'e pode conferi-la');

select * from finish();
rollback;
