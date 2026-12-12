-- Pedido de troca de equipe (#607, PR 3): na janela de troca, o membro pede outra equipe da sua região (ou "qualquer
-- outra"), sem texto livre, um pedido aberto por vez; a gestão (manager, não o monitor) com alcance sobre a equipe atual
-- E sobre a de destino aprova, recusa ou move para outro lugar. O pedido expira quando a janela fecha (também o de uma
-- abertura anterior) e fecha sozinho se a pessoa for movida por outro caminho. Tudo auditado; respostas neutras para quem não pode. Pessoas e regiões fictícias, só nesta transação.
begin;
create extension if not exists pgtap with schema extensions;

select plan(85);

insert into public.units (type_id, parent_id, slug, name, path)
select t.id, u.id, v.slug, v.slug, v.slug::extensions.ltree
from (values ('region', 'SP', 'qa607'), ('region', 'SP', 'qb607')) as v (type_key, state, slug)
join public.unit_types t on t.key = v.type_key
join public.units u on u.state_code = v.state;

insert into public.unit_coverage (unit_id, municipality_code)
select id, case slug when 'qa607' then 3547809 else 3548708 end from public.units where slug in ('qa607', 'qb607');

insert into public.units (type_id, parent_id, slug, name, path, status)
select t.id, r.id, v.slug, v.name, v.slug::extensions.ltree, v.status
from (values ('ta1', 'Equipe A1', 'qa607', 'active'), ('ta2', 'Equipe A2', 'qa607', 'active'),
             ('ta3', 'Equipe A3', 'qa607', 'archived'), ('tb1', 'Equipe B1', 'qb607', 'active'))
  as v (slug, name, region, status)
join public.unit_types t on t.key = 'team'
join public.units r on r.slug = v.region;

create temp table people (name text primary key, id uuid not null unique, municipality integer not null);
insert into people values
  ('nat', '00000000-0000-0000-0000-000000607301', 3547809),  -- manager nacional
  ('am',  '00000000-0000-0000-0000-000000607302', 3547809),  -- manager da região A
  ('amo', '00000000-0000-0000-0000-000000607303', 3547809),  -- monitor da região A
  ('bm',  '00000000-0000-0000-0000-000000607304', 3548708),  -- manager da região B
  ('m1',  '00000000-0000-0000-0000-000000607305', 3547809),  -- na equipe A1
  ('m2',  '00000000-0000-0000-0000-000000607306', 3547809),  -- na equipe A1
  ('m3',  '00000000-0000-0000-0000-000000607307', 3547809),  -- sem equipe
  ('m4',  '00000000-0000-0000-0000-000000607308', 3547809),  -- na equipe A1
  ('mb',  '00000000-0000-0000-0000-000000607309', 3548708);  -- na equipe B1
grant select on people to authenticated;

create function pg_temp.person(p_name text) returns uuid language sql stable as $$ select id from people where name = p_name $$;
create function pg_temp.unit(p_slug text) returns uuid language sql stable security definer as $$ select id from public.units where slug = p_slug $$;
create function pg_temp.login(p_name text) returns void language sql as $$
  select set_config('request.jwt.claims', json_build_object('sub', pg_temp.person(p_name), 'role', 'authenticated')::text, true)
$$;
create function pg_temp.open_unit(p_name text) returns uuid language sql stable security definer as $$
  select unit_id from public.unit_members where profile_id = pg_temp.person(p_name) and left_at is null
$$;
create function pg_temp.put_in_team(p_name text, p_team uuid) returns void language sql as $$
  update public.unit_members set left_at = now(), left_reason = 'moved' where profile_id = pg_temp.person(p_name) and left_at is null;
  insert into public.unit_members (unit_id, profile_id) values (p_team, pg_temp.person(p_name));
$$;
-- Lidos como superusuário (fora da RLS).
create function pg_temp.last_status(p_name text) returns text language sql stable security definer as $$
  select status from public.team_swap_requests where profile_id = pg_temp.person(p_name) order by created_at desc, id desc limit 1
$$;
create function pg_temp.last_id(p_name text) returns uuid language sql stable security definer as $$
  select id from public.team_swap_requests where profile_id = pg_temp.person(p_name) and status = 'pending'
$$;
create function pg_temp.latest_id(p_name text) returns uuid language sql stable security definer as $$
  select id from public.team_swap_requests where profile_id = pg_temp.person(p_name) order by created_at desc, id desc limit 1
$$;
create function pg_temp.audits(p_event text, p_name text) returns integer language sql stable security definer as $$
  select count(*)::int from public.audit_log where event = p_event and target_id = pg_temp.person(p_name)
$$;
create function pg_temp.set_swap(p_mode text) returns void language sql security definer as $$
  update public.cycle_windows set swap_mode = p_mode where singleton
$$;
-- O ciclo 1 começa daqui a `p_days` dias (gatilho de `cycles`); a abertura à mão vai para `p_days` dias atrás; o pedido
-- da pessoa, para `p_days` dias atrás.
create function pg_temp.move_cycle(p_days integer) returns void language sql security definer as $$
  update public.cycles set planned_start = app.local_today() + p_days where number = 1
$$;
create function pg_temp.backdate_window(p_days integer) returns void language sql security definer as $$
  update public.cycle_windows set swap_opened_at = now() - make_interval(days => p_days) where singleton
$$;
create function pg_temp.backdate_request(p_name text, p_days integer) returns void language sql security definer as $$
  update public.team_swap_requests set created_at = now() - make_interval(days => p_days)
  where profile_id = pg_temp.person(p_name) and status = 'pending'
$$;
grant execute on function pg_temp.move_cycle(integer), pg_temp.backdate_window(integer), pg_temp.backdate_request(text, integer)
  to authenticated;
grant execute on function pg_temp.unit(text), pg_temp.open_unit(text), pg_temp.last_status(text), pg_temp.last_id(text),
  pg_temp.latest_id(text),
  pg_temp.audits(text, text), pg_temp.set_swap(text) to authenticated;

insert into auth.users (id, email) select id, name || '607@exemplo.org' from people;
insert into public.profiles (id, display_name_enc, municipality_code, consent_version)
select id, 'v1.AAAAAAAAAAAAAAAA.' || rpad(name, 22, 'x'), municipality, 'v1' from people;
update public.profiles set access_status = 'active', status = 'active' where id in (select id from people);
insert into public.consent_acceptances (user_id, version) select id, app.current_consent_version() from people;
insert into public.house_members (profile_id, house_key, join_method, joined_at, accepted_at)
select id, 'esparta', 'self', now() - interval '8 days', now() - interval '8 days' from people;
insert into public.role_assignments (profile_id, role, unit_id) values
  (pg_temp.person('nat'), 'manager', (select id from public.units where parent_id is null)),
  (pg_temp.person('am'), 'manager', pg_temp.unit('qa607')),
  (pg_temp.person('amo'), 'monitor', pg_temp.unit('qa607')),
  (pg_temp.person('bm'), 'manager', pg_temp.unit('qb607'));
select pg_temp.put_in_team('m1', pg_temp.unit('ta1'));
select pg_temp.put_in_team('m2', pg_temp.unit('ta1'));
select pg_temp.put_in_team('m4', pg_temp.unit('ta1'));
select pg_temp.put_in_team('mb', pg_temp.unit('tb1'));
select pg_temp.set_swap('closed');
-- Um ciclo previsto para 3 dias atrás: no automático, a janela vai até 4 dias depois de hoje.
delete from public.cycles where true;
insert into public.cycles (number, planned_start) values (1, app.local_today() - 3);

set local role authenticated;

-- 1. A tabela: sem escrita direta; o membro só pede pela função.
select pg_temp.login('m1');
select throws_ok($$ insert into public.team_swap_requests (profile_id, from_team_id) values (pg_temp.person('m1'), pg_temp.unit('ta1')) $$,
  '42501', null, 'ninguém grava o pedido direto na tabela');

-- 2. Janela fechada: ninguém pede.
select is((public.my_team_swap() ->> 'window_open')::boolean, false, 'o membro vê a janela fechada');
select throws_ok($$ select public.request_team_swap(pg_temp.unit('ta2')) $$, 'C7605', null, 'fora da janela, ninguém pede troca');
select is((public.my_team_swap() #>> '{team,id}')::uuid, pg_temp.unit('ta1'), 'mesmo fechada, a tela sabe a equipe atual');

-- 3. Janela aberta: as opções são as equipes ativas da região, menos a atual.
select pg_temp.set_swap('open');
select is((public.my_team_swap() ->> 'window_open')::boolean, true, 'o membro vê a janela aberta');
select is((public.my_team_swap() ->> 'window_until'), null, 'aberta à mão: sem data de fim');
select pg_temp.set_swap('auto');
select is((public.my_team_swap() ->> 'window_open')::boolean, true, 'no automático, aberta pelas datas do ciclo');
select is((public.my_team_swap() ->> 'window_until')::date, app.local_today() + 4, 'até 7 dias depois do início previsto');
select pg_temp.set_swap('open');
select is((select array_agg((o ->> 'id')::uuid) from jsonb_array_elements(public.my_team_swap() -> 'options') as o),
  array[pg_temp.unit('ta2')], 'opções: só a outra equipe ativa da região (nem a atual, nem a arquivada, nem a de outra região)');
select is((select array_agg(o ->> 'name') from jsonb_array_elements(public.my_team_swap() -> 'options') as o),
  array['Equipe A2'], 'com o nome');
select is(public.my_team_swap() -> 'request', 'null'::jsonb, 'sem pedido ainda');

-- 4. Pedidos recusados de forma neutra (PT422), sem dizer por quê.
select throws_ok($$ select public.request_team_swap(pg_temp.unit('tb1')) $$, 'PT422', 'team_swap_unavailable',
  'equipe de outra região: indisponível');
select throws_ok($$ select public.request_team_swap(pg_temp.unit('ta1')) $$, 'PT422', 'team_swap_unavailable',
  'a própria equipe: indisponível');
select throws_ok($$ select public.request_team_swap(pg_temp.unit('ta3')) $$, 'PT422', 'team_swap_unavailable',
  'equipe arquivada: indisponível');
select throws_ok($$ select public.request_team_swap(pg_temp.person('m2')) $$, 'PT422', 'team_swap_unavailable',
  'id que não é equipe: indisponível');
select pg_temp.login('m3');
select throws_ok($$ select public.request_team_swap(null) $$, 'PT422', 'team_swap_unavailable', 'quem não está em equipe não pede troca');
select is(public.my_team_swap() -> 'team', 'null'::jsonb, 'e a tela sabe que não há equipe');
select is(jsonb_array_length(public.my_team_swap() -> 'options'), 0, 'nem opções');

-- 5. O pedido: um aberto por pessoa.
select pg_temp.login('m1');
select lives_ok($$ select public.request_team_swap(pg_temp.unit('ta2')) $$, 'o membro pede a outra equipe da região');
select is(pg_temp.last_status('m1'), 'pending', 'o pedido fica pendente');
select is(public.my_team_swap() #>> '{request,status}', 'pending', 'e o membro o vê');
select is(public.my_team_swap() #>> '{request,to_team_name}', 'Equipe A2', 'com o nome da equipe pedida');
select throws_ok($$ select public.request_team_swap(null) $$, 'PT409', 'team_swap_exists', 'um pedido aberto por vez');
select is(pg_temp.audits('team_swap_requested', 'm1'), 1, 'o pedido vai para o audit_log');
select is((select count(*)::int from public.team_swap_requests), 1, 'o membro lê o próprio pedido');
select throws_ok($$ update public.team_swap_requests set status = 'approved' where profile_id = pg_temp.person('m1') $$,
  '42501', null, 'e não o aprova sozinho');

-- 6. Quem vê e quem decide.
select pg_temp.login('m2');
select is((select count(*)::int from public.team_swap_requests), 0, 'o colega de equipe não vê o pedido');
select pg_temp.login('bm');
select is((select count(*)::int from public.team_swap_requests), 0, 'a coordenação de outra região não vê o pedido');
select is((select count(*)::int from public.team_swaps_to_decide()), 0, 'nem na fila');
select throws_ok(format('select public.decide_team_swap(%L, %L)', pg_temp.last_id('m1'), 'refuse'), 'PT422', 'team_swap_unavailable',
  'nem decide (resposta neutra)');
select pg_temp.login('amo');
select is((select count(*)::int from public.team_swaps_to_decide()), 0, 'o monitor da região NÃO vê o pedido na fila (decide a gestão)');
select is((select count(*)::int from public.team_swap_requests), 0, 'nem na tabela');
select throws_ok(format('select public.decide_team_swap(%L, %L)', pg_temp.last_id('m1'), 'refuse'), 'PT422', 'team_swap_unavailable',
  'nem decide (resposta neutra)');
select pg_temp.login('nat');
select is((select count(*)::int from public.team_swaps_to_decide()), 1, 'a coordenação nacional também');
select pg_temp.login('am');
select is((select to_team_name from public.team_swaps_to_decide()), 'Equipe A2', 'a fila diz a equipe pedida');
select is((select from_team_name from public.team_swaps_to_decide()), 'Equipe A1', 'e a atual');
select throws_ok(format('select public.decide_team_swap(%L, %L)', pg_temp.last_id('m1'), 'maybe'), '22023', null,
  'decisão inválida');

-- 7. Aprovar: a pessoa vai para a equipe pedida, pelo mesmo caminho da coordenação (teto, região, member_moved).
select lives_ok(format('select public.decide_team_swap(%L, %L)', pg_temp.last_id('m1'), 'approve'), 'a região aprova');
select is(pg_temp.open_unit('m1'), pg_temp.unit('ta2'), 'e a pessoa está na equipe pedida');
select is(pg_temp.last_status('m1'), 'approved', 'o pedido fica aprovado');
select is(pg_temp.audits('team_swap_approved', 'm1'), 1, 'a aprovação vai para o audit_log');
select is(pg_temp.audits('member_moved', 'm1'), 1, 'e a mudança de equipe também');
select is(pg_temp.audits('team_swap_closed', 'm1'), 0, 'sem fechar o pedido como "movida por fora"');
select throws_ok(format('select public.decide_team_swap(%L, %L)', pg_temp.latest_id('m1'), 'refuse'), 'PT409', 'team_swap_closed',
  'decidir de novo: já decidido');

-- 8. "Qualquer outra": aprovar não basta, a coordenação escolhe; destino fora do alcance é recusado.
select pg_temp.login('m2');
select lives_ok($$ select public.request_team_swap(null) $$, 'o membro pede "qualquer outra"');
select is(public.my_team_swap() #>> '{request,to_team_id}', null, 'sem equipe escolhida');
select pg_temp.login('am');
select throws_ok(format('select public.decide_team_swap(%L, %L)', pg_temp.last_id('m2'), 'approve'), '22023', null,
  '"qualquer outra" não se aprova: a coordenação escolhe onde');
select throws_ok(format('select public.decide_team_swap(%L, %L, %L)', pg_temp.last_id('m2'), 'move', pg_temp.unit('tb1')),
  'PT422', 'team_swap_unavailable', 'mover para equipe fora do alcance de quem decide: indisponível');
select is(pg_temp.open_unit('m2'), pg_temp.unit('ta1'), 'e a pessoa fica onde estava');
select is(pg_temp.last_status('m2'), 'pending', 'com o pedido ainda pendente');
select lives_ok(format('select public.decide_team_swap(%L, %L)', pg_temp.last_id('m2'), 'refuse'), 'a região recusa');
select is(pg_temp.last_status('m2'), 'refused', 'o pedido fica recusado');
select is(pg_temp.open_unit('m2'), pg_temp.unit('ta1'), 'e a pessoa fica onde estava');
select is(pg_temp.audits('team_swap_refused', 'm2'), 1, 'a recusa vai para o audit_log');

-- 9. Desistir, mover e fechar por fora.
select pg_temp.login('m2');
select lives_ok($$ select public.request_team_swap(null) $$, 'depois da recusa, pode pedir de novo');
select lives_ok($$ select public.cancel_team_swap() $$, 'e desistir');
select is(pg_temp.last_status('m2'), 'cancelled', 'o pedido fica cancelado');
select is(pg_temp.audits('team_swap_cancelled', 'm2'), 1, 'a desistência vai para o audit_log');
select throws_ok($$ select public.cancel_team_swap() $$, 'PT422', 'team_swap_unavailable', 'sem pedido aberto, nada a cancelar');
select lives_ok($$ select public.request_team_swap(null) $$, 'pede de novo');
select pg_temp.login('am');
select lives_ok(format('select public.decide_team_swap(%L, %L, %L)', pg_temp.last_id('m2'), 'move', pg_temp.unit('ta2')),
  'a região move para uma equipe que escolheu');
select is(pg_temp.last_status('m2'), 'moved', 'o pedido fica "movida"');
select is(pg_temp.audits('team_swap_moved', 'm2'), 1, 'e vai para o audit_log');

select pg_temp.login('m4');
select lives_ok($$ select public.request_team_swap(pg_temp.unit('ta2')) $$, 'outro membro pede');
select pg_temp.login('am');
select is((select bool_and(added) from public.add_team_members(pg_temp.unit('ta2'), array[pg_temp.person('m4')])), true,
  'a coordenação move a pessoa pela tela de equipes, sem decidir o pedido');
select is(pg_temp.last_status('m4'), 'closed', 'o pedido fecha sozinho');
select is(pg_temp.audits('team_swap_closed', 'm4'), 1, 'e o fechamento vai para o audit_log');

-- 10. Fechar e reabrir sem ninguém chamar no meio: o pedido da abertura anterior expira.
select pg_temp.login('m2');
select lives_ok($$ select public.request_team_swap(null) $$, 'pede de novo, na equipe nova');
select pg_temp.set_swap('closed');
select pg_temp.set_swap('open');
select is(public.my_team_swap() #>> '{request,status}', 'expired', 'fechada e reaberta: o pedido da abertura anterior expira');
select is(pg_temp.audits('team_swap_expired', 'm2'), 1, 'e a expiração vai para o audit_log');
select lives_ok($$ select public.request_team_swap(null) $$, 'na abertura nova, pode pedir de novo');
select pg_temp.set_swap('auto');
select is(pg_temp.last_status('m2'), 'pending', 'passar de aberta à mão para as datas, sem fechar no meio, não expira');
select pg_temp.set_swap('open');
select is(pg_temp.last_status('m2'), 'pending', 'nem voltar para aberta à mão');

-- 10b. Com o ciclo em D = hoje + 3: aberta à mão desde D-10, pedido em D-9, volta ao automático em D-3 (as datas abrem
-- em D-7). A janela nunca fechou: o pedido segue. Depois, adiar o início em 2 dias (abre em D-5) também não expira.
select pg_temp.set_swap('closed');
select pg_temp.move_cycle(3);
select pg_temp.set_swap('open');
select pg_temp.backdate_window(7);
select pg_temp.login('mb');
select lives_ok($$ select public.request_team_swap(null) $$, 'pedido feito com a janela aberta à mão');
select pg_temp.backdate_request('mb', 6);
select pg_temp.set_swap('auto');
select is(public.my_team_swap() #>> '{request,status}', 'pending', 'D-10, D-9, D-3: voltar ao automático com a janela aberta não expira');
select pg_temp.move_cycle(5);
select is(public.my_team_swap() #>> '{request,status}', 'pending', 'adiar as datas com a janela aberta também não expira');
select lives_ok($$ select public.cancel_team_swap() $$, 'e o pedido segue cancelável');

-- 11. A janela fecha: o pedido aberto expira e ninguém mais decide.
select pg_temp.login('m1');
select lives_ok($$ select public.request_team_swap(pg_temp.unit('ta1')) $$, 'o membro pede de volta');
select pg_temp.set_swap('closed');
select pg_temp.login('am');
select throws_ok(format('select public.decide_team_swap(%L, %L)', pg_temp.latest_id('m1'), 'refuse'), 'C7605', null,
  'com a janela fechada, ninguém decide');
select is((select count(*)::int from public.team_swaps_to_decide()), 0, 'com a janela fechada, a fila esvazia');
select is(pg_temp.last_status('m1'), 'expired', 'o pedido expira');
select is(pg_temp.audits('team_swap_expired', 'm1'), 1, 'e a expiração vai para o audit_log');

-- 12. Exportação (LGPD): a pessoa leva os próprios pedidos, com o nome das equipes; a gestão não leva os dos outros.
select pg_temp.login('m1');
select is(jsonb_array_length(public.export_own_data() -> 'team_swap_requests'),
  (select count(*)::int from public.team_swap_requests where profile_id = pg_temp.person('m1')),
  'a exportação traz todos os pedidos da pessoa');
select is(public.export_own_data() #>> '{team_swap_requests,-1,status}', 'expired', 'com a situação de cada um');
select pg_temp.login('am');
select is(jsonb_array_length(public.export_own_data() -> 'team_swap_requests'), 0,
  'quem decide não leva na exportação os pedidos dos outros');

select * from finish();
rollback;
