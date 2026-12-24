-- Histórico de equipes e porta-vozes (#69, ADR 0007 §1 e §2): o motivo de cada vínculo encerrado, o histórico preservado
-- ao mover, `person_history` recortado pelo escopo de quem chama (o período fora do escopo vira "outra equipe"), as recusas
-- e o que o porta-voz vê (os membros da equipe que o apoia; nada de contato, de outra equipe nem depois de revogado).
-- Pessoas fictícias.
begin;
create extension if not exists pgtap with schema extensions;

select plan(38);

truncate public.badge_images, public.profile_badges, public.badges, public.questionnaire_data_grants, public.role_assignments, public.unit_members, public.contact_requests, public.team_swap_requests, public.house_members, public.news_reads, public.news,
  public.mission_template_items, public.mission_template_dependencies, public.mission_template_tasks, public.mission_template_spheres, public.mission_templates, public.team_task_items, public.team_task_dependencies, public.team_tasks, public.team_missions, public.member_map_counts, public.unit_coverage, public.profile_region_overrides, public.relocation_requests, public.activity_link_checks, public.activity_response_links, public.activity_courses, public.activity_responses, public.activities, public.units, public.series_events, public.series_trail_items, public.series_trail_links, public.series_trail_videos;

-- br ─┬─ sp ── abc ─┬─ eq_a
--     │             └─ eq_b
--     └─ mg ──────── eq_m
create function pg_temp.add_unit(p_type text, p_parent text, p_slug text, p_state char(2) default null)
returns void language sql as $$
  insert into public.units (type_id, parent_id, slug, name, state_code, path)
  select t.id, (select u.id from public.units as u where u.slug = p_parent), p_slug, 'Unidade ' || p_slug, p_state, p_slug::extensions.ltree
  from public.unit_types as t where t.key = p_type
$$;
select pg_temp.add_unit('national', null, 'br');
select pg_temp.add_unit('state', 'br', 'sp', 'SP');
select pg_temp.add_unit('region', 'sp', 'abc');
select pg_temp.add_unit('team', 'abc', 'eq_a');
select pg_temp.add_unit('team', 'abc', 'eq_b');
select pg_temp.add_unit('state', 'br', 'mg', 'MG');
select pg_temp.add_unit('team', 'mg', 'eq_m');

create temp table unit_ids (slug text primary key, id uuid not null);
insert into unit_ids select slug, id from public.units;
create function pg_temp.unit(p_slug text) returns uuid language sql stable as $$ select id from unit_ids where slug = p_slug $$;

create temp table people (name text primary key, id uuid not null unique);
insert into people values
  ('nat',     '00000000-0000-0000-0000-000000006901'),  -- gestor nacional
  ('abc_mgr', '00000000-0000-0000-0000-000000006902'),  -- gestor da região ABC (equipes A e B)
  ('mon_a',   '00000000-0000-0000-0000-000000006903'),  -- monitor da equipe A (a ANTIGA de p)
  ('mg_mgr',  '00000000-0000-0000-0000-000000006904'),  -- gestor de MG (a ATUAL de p)
  ('mon_b',   '00000000-0000-0000-0000-000000006905'),  -- monitor da equipe B (p nunca passou por lá)
  ('spk_a',   '00000000-0000-0000-0000-000000006906'),  -- porta-voz apoiado pela equipe A
  ('spk_old', '00000000-0000-0000-0000-000000006907'),  -- ex-porta-voz da equipe A (revogado antes de p chegar)
  ('spk_b',   '00000000-0000-0000-0000-000000006908'),  -- porta-voz apoiado pela equipe B
  ('hc',      '00000000-0000-0000-0000-000000006909'),  -- coordenador de casa no estado (sem monitoria, #582)
  ('plain',   '00000000-0000-0000-0000-00000000690a'),  -- membro da equipe A, sem papel
  ('p',       '00000000-0000-0000-0000-00000000690b'),  -- a pessoa do histórico: equipe A, depois equipe M (MG)
  ('q',       '00000000-0000-0000-0000-00000000690c'),  -- movida pelas funções do app (A → B → estado)
  ('b1',      '00000000-0000-0000-0000-00000000690d'),  -- membro da equipe B
  ('r1',      '00000000-0000-0000-0000-00000000690e'),  -- equipe A; vai para MG junto com r2 (mesmo instante)
  ('r2',      '00000000-0000-0000-0000-00000000690f');
insert into auth.users (id, email) select id, name || '.69@exemplo.invalid' from people;
create function pg_temp.person(p_name text) returns uuid language sql stable as $$ select id from people where name = p_name $$;
create function pg_temp.login(p_name text) returns void language sql security definer as $$
  select set_config('request.jwt.claims', json_build_object('sub', pg_temp.person(p_name), 'role', 'authenticated')::text, true);
$$;
grant select on people, unit_ids to authenticated;

insert into public.profiles (id, display_name_enc, municipality_code, state_code, consent_version)
select id, 'v1.AAAAAAAAAAAAAAAA.BBBBBBBBBBBBBBBBBBBBBB', 3550308, 'SP', 'v1' from people;
insert into public.consent_acceptances (user_id, version) select id, app.current_consent_version() from people on conflict do nothing;
update public.profiles set access_status = 'active', status = 'active', profile_completed_at = now() where id in (select id from people);
insert into public.houses (key, active) select 'h-' || id::text, true from people on conflict do nothing;
insert into public.house_members (profile_id, house_key, join_method, joined_at, accepted_at)
select id, 'h-' || id::text, 'self', now() - interval '60 days', now() - interval '60 days' from people on conflict do nothing;
delete from public.unit_members where profile_id in (select id from people);
insert into public.unit_members (unit_id, profile_id) values
  (pg_temp.unit('eq_a'), pg_temp.person('plain')),
  (pg_temp.unit('eq_a'), pg_temp.person('q')),
  (pg_temp.unit('eq_b'), pg_temp.person('b1')),
  (pg_temp.unit('eq_a'), pg_temp.person('r1')),
  (pg_temp.unit('eq_a'), pg_temp.person('r2')),
  (pg_temp.unit('sp'), pg_temp.person('nat')),
  (pg_temp.unit('abc'), pg_temp.person('abc_mgr')),
  (pg_temp.unit('eq_a'), pg_temp.person('mon_a')),
  (pg_temp.unit('mg'), pg_temp.person('mg_mgr')),
  (pg_temp.unit('eq_b'), pg_temp.person('mon_b')),
  (pg_temp.unit('sp'), pg_temp.person('spk_a')),
  (pg_temp.unit('sp'), pg_temp.person('spk_old')),
  (pg_temp.unit('sp'), pg_temp.person('spk_b')),
  (pg_temp.unit('sp'), pg_temp.person('hc'));
-- O histórico de p, com datas: equipe A há 40 a 20 dias (saiu para MG), e equipe M desde então.
insert into public.unit_members (unit_id, profile_id, joined_at, left_at, left_reason) values
  (pg_temp.unit('eq_a'), pg_temp.person('p'), now() - interval '40 days', now() - interval '20 days', 'moved');
insert into public.unit_members (unit_id, profile_id, joined_at) values
  (pg_temp.unit('eq_m'), pg_temp.person('p'), now() - interval '20 days');
insert into public.role_assignments (profile_id, role, unit_id, granted_at) values
  (pg_temp.person('nat'), 'manager', pg_temp.unit('br'), now() - interval '90 days'),
  (pg_temp.person('abc_mgr'), 'manager', pg_temp.unit('abc'), now() - interval '90 days'),
  (pg_temp.person('mon_a'), 'monitor', pg_temp.unit('eq_a'), now() - interval '90 days'),
  (pg_temp.person('mg_mgr'), 'manager', pg_temp.unit('mg'), now() - interval '90 days'),
  (pg_temp.person('mon_b'), 'monitor', pg_temp.unit('eq_b'), now() - interval '90 days'),
  (pg_temp.person('spk_a'), 'spokesperson', pg_temp.unit('eq_a'), now() - interval '30 days'),
  (pg_temp.person('spk_b'), 'spokesperson', pg_temp.unit('eq_b'), now() - interval '30 days');
insert into public.role_assignments (profile_id, role, unit_id, granted_at, revoked_at) values
  (pg_temp.person('spk_old'), 'spokesperson', pg_temp.unit('eq_a'), now() - interval '90 days', now() - interval '50 days');
insert into public.role_assignments (profile_id, role, unit_id, house_key) values
  (pg_temp.person('hc'), 'house_coordinator', pg_temp.unit('sp'), 'h-' || pg_temp.person('plain')::text);

-- O histórico como texto: "unidade|motivo|porta-vozes" por período, em ordem; fora do escopo, "outra equipe".
create function pg_temp.history(p_name text) returns text language sql as $$
  select string_agg(
    case when h.in_scope
      then coalesce(h.unit_name, '?') || '|' || coalesce(h.left_reason, 'aberto') || '|' ||
           coalesce((select string_agg(pp.name, '+' order by pp.name) from jsonb_array_elements(h.spokespersons) as e
                     join people as pp on pp.id = (e->>'profile_id')::uuid), '-')
      else 'outra equipe|' || coalesce(h.left_reason, '') || '|' || h.spokespersons::text
    end, ' ; ' order by h.joined_at)
  from public.person_history(pg_temp.person(p_name)) as h
$$;

-- ---------------------------------------------------------------------------------------
-- O motivo: coluna, regra e o que cada função grava
-- ---------------------------------------------------------------------------------------
select has_column('public', 'unit_members', 'left_reason', 'unit_members tem left_reason');
select throws_ok($$ update public.unit_members set left_at = now(), left_reason = 'saiu chateado' where profile_id = pg_temp.person('plain') $$, '23514', null,
  'o motivo é um código da lista, nunca texto livre');
select is((select left_reason from public.unit_members where profile_id = pg_temp.person('plain') and left_at is null), null, 'vínculo aberto não tem motivo');

set local role authenticated;
select pg_temp.login('nat');
select lives_ok($$ select * from public.add_team_members(pg_temp.unit('eq_b'), array[pg_temp.person('q')]) $$, 'a coordenação move q da equipe A para a B');
reset role;
select is((select array_agg(u.slug || ':' || coalesce(m.left_reason, 'aberto') order by m.joined_at, m.left_at nulls last)
           from public.unit_members as m join public.units as u on u.id = m.unit_id where m.profile_id = pg_temp.person('q')),
  array['eq_a:moved', 'eq_b:aberto'], 'mover preserva o histórico: o vínculo de A fica fechado, com o motivo "moved"');
set local role authenticated;
select pg_temp.login('nat');
select is((select public.remove_team_member(pg_temp.unit('eq_b'), pg_temp.person('q'))), true, 'a coordenação tira q da equipe B');
reset role;
select is((select array_agg(u.slug || ':' || coalesce(m.left_reason, 'aberto') order by m.joined_at, m.left_at nulls last)
           from public.unit_members as m join public.units as u on u.id = m.unit_id where m.profile_id = pg_temp.person('q')),
  array['eq_a:moved', 'eq_b:removed', 'sp:aberto'], 'tirar da equipe fecha com "removed" e devolve à unidade do estado');
update public.unit_members set left_at = now() where profile_id = pg_temp.person('plain') and left_at is null;
select is((select left_reason from public.unit_members where profile_id = pg_temp.person('plain') order by joined_at desc limit 1), 'unknown',
  'quem fecha sem dizer o motivo fica com "unknown"');
update public.unit_members set left_at = null where profile_id = pg_temp.person('plain');
select is((select left_reason from public.unit_members where profile_id = pg_temp.person('plain')), null, 'reabrir apaga o motivo');
select ok(not exists (select 1 from public.unit_members where (left_at is null) <> (left_reason is null)), 'aberto ⇔ sem motivo, em todas as linhas');

-- ---------------------------------------------------------------------------------------
-- person_history: o recorte pelo escopo de quem chama
-- ---------------------------------------------------------------------------------------
set local role authenticated;
select pg_temp.login('nat');
select is(pg_temp.history('p'), 'Unidade eq_a|moved|spk_a ; Unidade eq_m|aberto|-',
  'a nacional vê as duas equipes, o motivo e o porta-voz do período (o revogado antes não entra)');
select pg_temp.login('mon_a');
select is(pg_temp.history('p'), 'Unidade eq_a|moved|spk_a ; outra equipe||[]',
  'quem coordena a equipe ANTIGA vê a dela; a atual vira "outra equipe", sem nome, motivo ou porta-voz');
select pg_temp.login('abc_mgr');
select is(pg_temp.history('p'), 'Unidade eq_a|moved|spk_a ; outra equipe||[]', 'o gestor da região da equipe antiga também não vê para onde p foi');
select pg_temp.login('mg_mgr');
select is(pg_temp.history('p'), 'outra equipe||[] ; Unidade eq_m|aberto|-',
  'quem coordena a equipe ATUAL vê a dela; a antiga vira "outra equipe"');
select is((select count(*)::int from public.person_history(pg_temp.person('p')) where not in_scope and (unit_name is not null or left_reason is not null or spokespersons <> '[]'::jsonb)), 0,
  'fora do escopo não sai nome, motivo nem porta-voz');
select is((select count(*)::int from public.person_history(pg_temp.person('p'))), 2, 'e as datas dos dois períodos continuam lá');
-- Datas fora do escopo só com o dia (revisão do #516): r1 e r2 saem da equipe A para MG na mesma chamada (mesmo now()).
-- Para quem coordena a equipe A, o período em MG não pode trazer o instante exato que ligaria as duas.
select pg_temp.login('nat');
select lives_ok($$ select * from public.add_team_members(pg_temp.unit('eq_m'), array[pg_temp.person('r1'), pg_temp.person('r2')]) $$,
  'a nacional move r1 e r2 juntas para MG');
select pg_temp.login('mon_a');
select is((select count(*)::int from public.person_history(pg_temp.person('r1')) as h
           where not h.in_scope and (h.joined_at <> date_trunc('day', h.joined_at, 'America/Sao_Paulo')
                                     or h.left_at is distinct from date_trunc('day', h.left_at, 'America/Sao_Paulo'))), 0,
  'fora do escopo, as datas vêm só com o dia (sem hora, minuto nem segundo)');
select is((select h.left_at from public.person_history(pg_temp.person('p')) as h where h.in_scope), now() - interval '20 days',
  'no escopo, a data continua exata');

-- Recusas.
select pg_temp.login('mon_b');
select throws_ok($$ select * from public.person_history(pg_temp.person('p')) $$, '42501', null, 'monitor sem nenhuma unidade do histórico: recusado');
select pg_temp.login('spk_a');
select throws_ok($$ select * from public.person_history(pg_temp.person('p')) $$, '42501', null, 'porta-voz da equipe antiga: recusado');
select pg_temp.login('hc');
select throws_ok($$ select * from public.person_history(pg_temp.person('p')) $$, '42501', null, 'coordenador de casa: recusado');
select pg_temp.login('plain');
select throws_ok($$ select * from public.person_history(pg_temp.person('p')) $$, '42501', null, 'membro sem papel: recusado');
select pg_temp.login('p');
select throws_ok($$ select * from public.person_history(pg_temp.person('p')) $$, '42501', null, 'a própria pessoa: recusado (ela tem o "Baixar meus dados")');
reset role;
select ok(not has_function_privilege('anon', 'public.person_history(uuid)', 'execute'), 'anon não chama o histórico');
update public.role_assignments set revoked_at = now() where profile_id = pg_temp.person('mon_a');
set local role authenticated;
select pg_temp.login('mon_a');
select throws_ok($$ select * from public.person_history(pg_temp.person('p')) $$, '42501', null, 'monitor revogado perde na hora');
reset role;
update public.role_assignments set revoked_at = null where profile_id = pg_temp.person('mon_a');

-- ---------------------------------------------------------------------------------------
-- O porta-voz (ADR 0007 §1, ADR 0010): vê os membros da equipe que o apoia; contato e quadro, nunca
-- ---------------------------------------------------------------------------------------
set local role authenticated;
select pg_temp.login('spk_a');
select isnt_empty($$ select 1 from public.profiles where id = pg_temp.person('plain') $$, 'o porta-voz vê o perfil de quem é da equipe que o apoia');
select is_empty($$ select 1 from public.profiles where id = pg_temp.person('b1') $$, 'e não vê quem é de outra equipe (R16)');
select is((select whatsapp_ok or social_ok or login_ok from public.contact_access(pg_temp.person('plain'))), false, 'o porta-voz não vê contato (ADR 0010)');
select is_empty($$ select 1 from public.team_roster(pg_temp.unit('eq_a')) $$, 'nem o quadro da equipe');
select pg_temp.login('spk_b');
select is_empty($$ select 1 from public.profiles where id = pg_temp.person('plain') $$, 'porta-voz de outra equipe não vê ninguém da equipe A');
select isnt_empty($$ select 1 from public.profiles where id = pg_temp.person('b1') $$, 'controle: ele vê os da equipe dele');
select pg_temp.login('spk_old');
select is_empty($$ select 1 from public.profiles where id = pg_temp.person('plain') $$, 'ex-porta-voz (revogado) não vê mais ninguém');
reset role;
update public.role_assignments set revoked_at = now() where profile_id = pg_temp.person('spk_a');
set local role authenticated;
select pg_temp.login('spk_a');
select is_empty($$ select 1 from public.profiles where id = pg_temp.person('plain') $$, 'o porta-voz revogado perde na hora');

-- ---------------------------------------------------------------------------------------
-- "Baixar meus dados" leva o motivo de cada vínculo
-- ---------------------------------------------------------------------------------------
select pg_temp.login('p');
select is((select array_agg(e->>'left_reason' order by e->>'joined_at') from jsonb_array_elements(public.export_own_data()->'memberships') as e),
  array['moved', null], 'o "Baixar meus dados" traz o motivo do vínculo encerrado (e nulo no aberto)');
reset role;

select is((select prosecdef and proconfig @> array['search_path=""'] from pg_proc where oid = 'public.person_history(uuid)'::regprocedure), true,
  'person_history é security definer com search_path vazio');
select is(
  (select array_agg(a order by a) from unnest((select proargnames from pg_proc where oid = 'public.person_history(uuid)'::regprocedure)) as a),
  array['in_scope', 'joined_at', 'left_at', 'left_reason', 'p_person', 'spokespersons', 'unit_name'],
  'person_history devolve só período, escopo, unidade, motivo e porta-vozes (nada de contato)');
select ok(exists (select 1 from pg_constraint where conrelid = 'public.unit_members'::regclass and conname = 'unit_members_left_reason_iff_closed'),
  'a regra "aberto ⇔ sem motivo" é uma restrição do banco, não só do gatilho');

select * from finish();
rollback;
