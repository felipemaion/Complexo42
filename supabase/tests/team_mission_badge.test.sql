-- Medalha automática por missão de equipe concluída (#434, ADR 0019 §8): quem recebe, uma vez só, nunca na mão, e o
-- que não conta. Pessoas e árvore fictícias, só nesta transação.
begin;
create extension if not exists pgtap with schema extensions;

select plan(18);

truncate public.badge_images, public.profile_badges, public.badges, public.questionnaire_data_grants, public.role_assignments, public.unit_members, public.contact_requests, public.team_swap_requests, public.house_members, public.news_reads, public.news,
  public.mission_template_items, public.mission_template_dependencies, public.mission_template_tasks, public.mission_template_spheres, public.mission_templates, public.team_task_items, public.team_task_dependencies, public.team_tasks, public.team_missions, public.unit_coverage, public.profile_region_overrides, public.relocation_requests, public.activity_link_checks, public.activity_response_links, public.activity_courses, public.activity_responses, public.activities, public.units, public.series_events, public.series_trail_items, public.series_trail_links, public.series_trail_videos;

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

create temp table unit_ids (slug text primary key, id uuid not null);
insert into unit_ids select slug, id from public.units;
grant select on unit_ids to authenticated;
create function pg_temp.unit(p_slug text) returns uuid language sql stable as $$ select id from unit_ids where slug = p_slug $$;

create temp table people (name text primary key, id uuid not null unique);
insert into people values
  ('nat',  '00000000-0000-0000-0000-000000000440'),  -- gestor nacional
  ('mon',  '00000000-0000-0000-0000-000000000441'),  -- coordenador da equipe
  ('lead', '00000000-0000-0000-0000-000000000442'),  -- líder (quem conclui)
  ('m1',   '00000000-0000-0000-0000-000000000443'),  -- membro com tarefa aprovada
  ('m2',   '00000000-0000-0000-0000-000000000444'),  -- membro que recusa
  ('out',  '00000000-0000-0000-0000-000000000445');  -- tarefa aprovada, mas deixa de ser membro antes da conclusão
insert into auth.users (id, email) select id, name || '.434@exemplo.org' from people;
create function pg_temp.person(p_name text) returns uuid language sql stable as $$ select id from people where name = p_name $$;
create function pg_temp.login(p_name text) returns void language sql security definer as $$
  select set_config('request.jwt.claims', json_build_object('sub', pg_temp.person(p_name), 'role', 'authenticated')::text, true);
$$;
grant select on people to authenticated;

insert into public.profiles (id, display_name_enc, municipality_code, state_code, consent_version)
select id, 'v1.AAAAAAAAAAAAAAAA.BBBBBBBBBBBBBBBBBBBBBB', 3550308, 'SP', 'v1' from people;
insert into public.consent_acceptances (user_id, version) select id, 'v1' from public.profiles on conflict do nothing;
update public.profiles set access_status = 'active', status = 'active' where id in (select id from people);
insert into public.houses (key, active) select 'g-' || id::text, true from people on conflict do nothing;
insert into public.house_members (profile_id, house_key, join_method, joined_at, accepted_at)
select id, 'g-' || id::text, 'self', now() - interval '2 days', now() - interval '1 day' from people on conflict do nothing;
delete from public.unit_members where profile_id in (select id from people);
insert into public.unit_members (unit_id, profile_id, member_role)
select pg_temp.unit('eq1'), pg_temp.person(n), case when n = 'lead' then 'lead' else 'member' end
from unnest(array['lead', 'm1', 'm2', 'out']) as n;
insert into public.role_assignments (profile_id, role, unit_id) values
  (pg_temp.person('nat'), 'manager', pg_temp.unit('br')),
  (pg_temp.person('mon'), 'monitor', pg_temp.unit('eq1'));

create temp table ids (name text primary key, id uuid not null);
grant select, insert on ids to authenticated;
create function pg_temp.id(p_name text) returns uuid language sql stable as $$ select id from ids where name = p_name $$;
-- Missão do líder, e tarefa que vai até a aprovação de `p_by`.
create function pg_temp.mission(p_name text) returns void language plpgsql as $$
begin
  perform pg_temp.login('lead');
  insert into ids values (p_name, public.create_team_mission(pg_temp.unit('eq1'), 'Segredo da equipe ' || p_name, '', pg_temp.person('lead'), current_date + 7));
end;
$$;
create function pg_temp.approved(p_mission text, p_name text, p_who text, p_by text default 'lead') returns void language plpgsql as $$
begin
  perform pg_temp.login('lead');
  insert into ids values (p_name, public.create_team_task(pg_temp.id(p_mission), 'Tarefa ' || p_name, '', pg_temp.person(p_who), current_date + 7));
  perform pg_temp.login(p_who);
  perform public.start_team_task(pg_temp.id(p_name));
  perform public.deliver_team_task(pg_temp.id(p_name));
  perform pg_temp.login(p_by);
  perform public.approve_team_task(pg_temp.id(p_name));
end;
$$;
create function pg_temp.holders() returns text language sql stable security definer as $$
  select coalesce(string_agg(p.name, ',' order by p.name), '')
  from public.profile_badges as a join public.badges as b on b.id = a.badge_id join people as p on p.id = a.profile_id
  where b.rule_type = 'team_mission_completed' and a.revoked_at is null
$$;

select ok(not has_function_privilege('authenticated', 'app.award_team_mission_badge(uuid)', 'execute'), 'ninguém chama a concessão automática direto');

set local role authenticated;
-- Missão 1: m1 e quem conclui (aprovada pelo coordenador) recebem; m2 recusa; `out` deixa de ser membro.
select pg_temp.mission('a');
select pg_temp.approved('a', 'a1', 'm1');
select pg_temp.approved('a', 'a2', 'lead', 'mon');
select pg_temp.approved('a', 'a3', 'out');
select pg_temp.login('lead');
insert into ids values ('a4', public.create_team_task(pg_temp.id('a'), 'Tarefa recusada', '', pg_temp.person('m2'), current_date + 7));
select pg_temp.login('m2');
select public.refuse_team_task(pg_temp.id('a4'), 'no_time');
select pg_temp.login('lead');
select public.cancel_team_task(pg_temp.id('a4'));
select is(pg_temp.holders(), '', 'aprovar a tarefa ainda não concede');
reset role;
delete from public.consent_acceptances where user_id = pg_temp.person('out');
set local role authenticated;
select pg_temp.login('lead');
select lives_ok($$ select public.complete_team_mission(pg_temp.id('a')) $$, 'concluir não falha por quem deixou de ser membro');
select is(pg_temp.holders(), 'lead,m1', 'recebe quem teve tarefa aprovada, inclusive quem conclui; recusa e não membro ficam de fora');
select throws_ok($$ select public.complete_team_mission(pg_temp.id('a')) $$, '22023', null, 'concluída não se conclui de novo');

reset role;
select results_eq(
  $$ select b.name, u.parent_id is null, b.created_by from public.badges as b join public.units as u on u.id = b.scope_unit_id where b.rule_type = 'team_mission_completed' $$,
  $$ values ('Missão de equipe concluída', true, null::uuid) $$,
  'uma medalha só, nacional, sem criador');
select results_eq(
  $$ select a.seq, a.awarded_by, a.reason from public.profile_badges as a order by a.seq $$,
  $$ values (1, null::uuid, 'Teve tarefa aprovada numa missão de equipe concluída.'), (2, null::uuid, 'Teve tarefa aprovada numa missão de equipe concluída.') $$,
  'sem quem concedeu, justificativa fixa e número de ordem');
select results_eq(
  $$ select count(*)::int, count(actor_id)::int from public.audit_log where event = 'badge_granted' $$,
  $$ values (2, 0) $$, 'audit por pessoa, sem ator');

-- Missão 2: quem já tem não ganha outra.
set local role authenticated;
select pg_temp.mission('b');
select pg_temp.approved('b', 'b1', 'm1');
select pg_temp.approved('b', 'b2', 'm2');
select pg_temp.login('lead');
select public.complete_team_mission(pg_temp.id('b'));
select is(pg_temp.holders(), 'lead,m1,m2', 'só quem ainda não tinha recebe');
reset role;
select is((select count(*)::int from public.profile_badges), 3, 'sem concessão repetida');

-- Nunca na mão; revogada pela coordenação nacional não volta.
create temp table auto as select b.id as badge, a.id as award from public.badges as b join public.profile_badges as a on a.badge_id = b.id where a.profile_id = pg_temp.person('m2');
grant select on auto to authenticated;
set local role authenticated;
select pg_temp.login('nat');
select throws_ok($$ select public.grant_badge((select badge from auto), pg_temp.person('mon'), 'Na mão') $$, '22023', null, 'a automática não se concede na mão');
select lives_ok($$ select public.revoke_badge((select award from auto), 'Concedida por engano') $$, 'o gestor nacional revoga');
select pg_temp.mission('c');
select pg_temp.approved('c', 'c1', 'm2');
select pg_temp.login('lead');
select public.complete_team_mission(pg_temp.id('c'));
select is(pg_temp.holders(), 'lead,m1', 'a revogada não é refeita');

-- Missão cancelada não dá nada.
reset role;
delete from public.profile_badges;
set local role authenticated;
select pg_temp.mission('d');
select pg_temp.approved('d', 'd1', 'm1');
select pg_temp.login('lead');
select public.cancel_team_mission(pg_temp.id('d'));
reset role;
select is((select count(*)::int from public.profile_badges), 0, 'cancelada não concede');

-- Nome ocupado por uma manual na raiz: a automática ganha o sufixo.
update public.badges set rule_type = 'manual' where rule_type = 'team_mission_completed';
set local role authenticated;
select pg_temp.mission('e');
select pg_temp.approved('e', 'e1', 'm1');
select pg_temp.login('lead');
select public.complete_team_mission(pg_temp.id('e'));
reset role;
select is((select name from public.badges where rule_type = 'team_mission_completed'), 'Missão de equipe concluída (automática)', 'não colide com a manual');
select is(pg_temp.holders(), 'm1', 'e é concedida');

-- Sem unidade nacional (não deveria acontecer): a medalha fica de fora e a missão conclui mesmo assim.
update public.badges set rule_type = 'manual' where rule_type = 'team_mission_completed';
set local role authenticated;
select pg_temp.mission('f');
select pg_temp.approved('f', 'f1', 'm1');
reset role;
alter table public.units disable trigger user;
update public.units set parent_id = pg_temp.unit('sp') where id = pg_temp.unit('br');
set local role authenticated;
select pg_temp.login('lead');
select lives_ok($$ select public.complete_team_mission(pg_temp.id('f')) $$, 'a medalha nunca trava a conclusão');
reset role;
select is((select count(*)::int from public.badges where rule_type = 'team_mission_completed'), 0, 'e nada é criado');

select * from finish();
rollback;
