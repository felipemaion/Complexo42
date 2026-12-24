-- Cadastro fora do período (#701, decisão da #612; ADR 0016 item 11 e ADR 0008 §1). Sem período aberto, o primeiro acesso
-- vai para a espera, mesmo na lista de autorizados; quando o cadastro abre (à mão, por ciclo ou por data), quem espera só
-- por isso entra, com auditoria só da quantidade. Pessoas e HMACs fictícios.
begin;
create extension if not exists pgtap with schema extensions;

select plan(52);

create function pg_temp.h(p_tag text) returns text language sql as $$ select encode(sha256(convert_to(p_tag, 'UTF8')), 'hex') $$;
create temp table people (name text primary key, id uuid not null unique);
insert into people values
  ('root_mgr', '00000000-0000-0000-0000-000000701001'), -- coordenação nacional
  ('sp_mgr',   '00000000-0000-0000-0000-000000701002'), -- gestor de SP
  ('memb',     '00000000-0000-0000-0000-000000701003'), -- já é membro ativo
  ('listed',   '00000000-0000-0000-0000-000000701004'), -- na lista, sem perfil
  ('listed2',  '00000000-0000-0000-0000-000000701005'), -- na lista, sem perfil
  ('pend',     '00000000-0000-0000-0000-000000701006'), -- na lista, com perfil pendente
  ('outside',  '00000000-0000-0000-0000-000000701007'), -- fora da lista, com perfil pendente
  ('susp',     '00000000-0000-0000-0000-000000701008'), -- na lista, na espera, conta suspensa
  ('unblk',    '00000000-0000-0000-0000-000000701009'), -- desbloqueado: na espera, sem HMAC guardado
  ('late',     '00000000-0000-0000-0000-00000070100a'), -- na lista, chega por data
  ('first',    '00000000-0000-0000-0000-00000070100b'); -- a primeira coordenação, sem gestor na raiz
insert into auth.users (id) select id from people;

create function pg_temp.person(p_name text) returns uuid language sql stable as $$ select id from people where name = p_name $$;
create function pg_temp.login(p_name text) returns void language sql as $$
  select set_config('request.jwt.claims', json_build_object('sub', pg_temp.person(p_name), 'role', 'authenticated')::text, true);
$$;
create function pg_temp.today() returns date language sql stable as $$ select (now() at time zone 'America/Sao_Paulo')::date $$;
create function pg_temp.access(p_name text) returns text language sql stable security definer as $$
  select p.access_status || '/' || p.status from public.profiles as p where p.id = pg_temp.person(p_name)
$$;
create function pg_temp.is_open() returns boolean language sql stable security definer as $$ select app.registration_open() $$;
-- Autor:quantidade:sem alvo, de cada liberação, na ordem.
create function pg_temp.released() returns text language sql stable security definer as $$
  select string_agg(coalesce(p.name, 'ninguém') || ':' || a.item_count || ':' || (a.target_id is null)::text, ',' order by a.id)
  from public.audit_log as a left join people as p on p.id = a.actor_id where a.event = 'registration_released'
$$;
create function pg_temp.granted(p_name text) returns int language sql stable security definer as $$
  select count(*)::int from public.audit_log where event = 'access_granted' and target_id = pg_temp.person(p_name)
$$;
create temp table cyc (id uuid);
grant select, insert on people, cyc to authenticated;
create function pg_temp.cycle() returns uuid language sql stable as $$ select id from cyc $$;
select set_config('test.br', (select id::text from public.units where path = 'br'), true),
       set_config('test.sp', (select id::text from public.units where path = 'br.sp'), true);

insert into public.profiles (id, display_name_enc, municipality_code, consent_version)
select id, 'v1.AAAAAAAAAAAAAAAA.BBBBBBBBBBBBBBBBBBBBBB', 3550308, 'v1' from people
where name in ('root_mgr', 'sp_mgr', 'memb', 'pend', 'outside', 'susp', 'unblk');
insert into public.consent_acceptances (user_id, version) select id, app.current_consent_version() from people;
update public.profiles set access_status = 'active', status = 'active'
where id in (select id from people where name in ('root_mgr', 'sp_mgr', 'memb'));
update public.profiles set access_status = 'waitlisted' where id in (pg_temp.person('unblk'), pg_temp.person('susp'));
update public.profiles set status = 'suspended' where id = pg_temp.person('susp');
insert into public.houses (key, active) values ('casa-x', true) on conflict (key) do update set active = true;
insert into public.house_members (profile_id, house_key, join_method, accepted_at)
select id, 'casa-x', 'self', now() from people where name in ('root_mgr', 'sp_mgr', 'memb');
insert into public.access_allowlist (email_hmac, source)
select pg_temp.h(name), 'academy' from people where name <> 'outside';
insert into public.access_waitlist_hmac (profile_id, email_hmac) values (pg_temp.person('susp'), pg_temp.h('susp'));

-- ---------------------------------------------------------------------------------------
-- A criação do primeiro gestor não fica travada: sem gestor na raiz, ninguém poderia abrir o cadastro
-- ---------------------------------------------------------------------------------------
delete from public.cycles;
update public.cycle_windows set registration_mode = 'auto' where singleton;
update public.role_assignments set revoked_at = now()
where role = 'manager' and unit_id = current_setting('test.br')::uuid and revoked_at is null;
select ok(not pg_temp.is_open(), 'sem ciclo e no automático, o cadastro está fechado');
set local role authenticated;
select pg_temp.login('first');
select is(public.resolve_access(pg_temp.h('first')), 'active', 'sem gestor na raiz, quem está na lista entra: o primeiro gestor não trava');
reset role;

insert into public.role_assignments (profile_id, role, unit_id) values
  (pg_temp.person('root_mgr'), 'manager', current_setting('test.br')::uuid),
  (pg_temp.person('sp_mgr'), 'manager', current_setting('test.sp')::uuid);

-- ---------------------------------------------------------------------------------------
-- Fechado: o primeiro acesso vai para a espera, mesmo na lista
-- ---------------------------------------------------------------------------------------
set local role authenticated;
select pg_temp.login('listed');
select is(public.resolve_access(pg_temp.h('listed')), 'waitlisted', 'na lista, sem perfil, cadastro fechado: espera');
select is(pg_temp.access('listed'), 'waitlisted/pending', 'a linha nasce na espera');
select is(public.waiting_for_registration(), true, 'e a tela sabe que falta só o cadastro abrir');
select is(public.resolve_access(pg_temp.h('listed')), 'waitlisted', 'voltar com o cadastro fechado não libera');
select pg_temp.login('listed2');
select is(public.resolve_access(pg_temp.h('listed2')), 'waitlisted', 'outra pessoa da lista: espera');
select pg_temp.login('pend');
select is(public.resolve_access(pg_temp.h('pend')), 'waitlisted', 'na lista, com perfil pendente: espera também');
select is(public.waiting_for_registration(), true, 'pelo mesmo motivo');
select pg_temp.login('outside');
select is(public.resolve_access(pg_temp.h('outside')), 'waitlisted', 'fora da lista: espera, como antes');
select is(public.waiting_for_registration(), false, 'mas o motivo não é o período');
select pg_temp.login('unblk');
select is(public.waiting_for_registration(), false, 'quem foi desbloqueado espera a coordenação, não o período');
select pg_temp.login('memb');
select is(public.resolve_access(pg_temp.h('memb')), 'active', 'quem já é membro ativo não é afetado');
select is(public.waiting_for_registration(), false, 'e não espera nada');

-- A fila da coordenação só traz quem depende dela; a nacional vê quantas pessoas esperam o cadastro abrir.
select pg_temp.login('root_mgr');
select ok(not exists (select 1 from public.list_waitlist(200) as w
  where w.profile_id in (pg_temp.person('listed'), pg_temp.person('listed2'), pg_temp.person('pend'))),
  'quem só espera o cadastro abrir não entra na fila de liberação');
select ok((select count(*) = 3 from public.list_waitlist(200) as w
  where w.profile_id in (pg_temp.person('outside'), pg_temp.person('unblk'), pg_temp.person('susp'))),
  'quem está fora da lista, foi desbloqueado ou está suspenso continua na fila');
select is((select total from public.coordination_pending() where queue = 'waitlist'),
  (select count(*)::int from public.list_waitlist(200)), 'a contagem de pendências bate com a fila');
select is((select registration_waiting from public.cycle_admin_state()), 3, 'a nacional lê quantas pessoas esperam o cadastro abrir');

-- Importar com o cadastro fechado não abre a porta: a pessoa passa a esperar só o período.
select is(public.import_allowlist(array[pg_temp.h('outside'), pg_temp.h('listed')], 'form'),
  '{"received": 2, "promoted": 0}'::jsonb, 'importar com o cadastro fechado não libera ninguém');
select is(pg_temp.access('outside'), 'waitlisted/pending', 'a pessoa importada segue na espera');
select is((select registration_waiting from public.cycle_admin_state()), 4, 'agora esperando só o cadastro abrir');
select is(pg_temp.released(), null, 'nada foi liberado até aqui');

-- ---------------------------------------------------------------------------------------
-- Abrir à mão libera quem espera só por isso, com auditoria só da quantidade
-- ---------------------------------------------------------------------------------------
select lives_ok($$ select public.set_cycle_window('swap', 'open') $$, 'a nacional abre a troca');
select is(pg_temp.access('listed'), 'waitlisted/pending', 'ninguém é liberado pela janela de troca');
select lives_ok($$ select public.set_cycle_window('registration', 'open') $$, 'a nacional abre o cadastro à mão');
select is(pg_temp.access('listed'), 'active/active', 'quem estava na lista entra');
select is(pg_temp.access('pend'), 'active/active', 'com ou sem perfil preenchido');
select is(pg_temp.access('outside'), 'active/active', 'e quem foi importado enquanto estava fechado');
select is(pg_temp.access('susp'), 'waitlisted/suspended', 'conta suspensa não é liberada');
select is(pg_temp.access('unblk'), 'waitlisted/pending', 'quem foi desbloqueado continua com a coordenação');
select is(pg_temp.released(), 'root_mgr:4:true', 'um registro só, com a quantidade e sem dizer quem');
select is(pg_temp.granted('listed'), 0, 'sem access_granted por pessoa');
select is((select count(*)::int from public.audit_log where event = 'registration_released'), 1, 'a nacional lê o registro');
select pg_temp.login('sp_mgr');
select is((select count(*)::int from public.audit_log where event = 'registration_released'), 0, 'o gestor de estado não');
reset role;
select ok(not exists (select 1 from public.access_waitlist_hmac as w where w.profile_id in
  (pg_temp.person('listed'), pg_temp.person('pend'), pg_temp.person('outside'))), 'o HMAC guardado é apagado na liberação');

-- ---------------------------------------------------------------------------------------
-- A regra do período: ciclo em andamento, até 1 mês antes, ou forçado
-- ---------------------------------------------------------------------------------------
set local role authenticated;
select pg_temp.login('root_mgr');
select public.set_cycle_window('registration', 'auto');
insert into cyc values (public.create_cycle(null, null));
select ok(not pg_temp.is_open(), 'ciclo planejado sem data: fechado');
select public.set_cycle_dates(pg_temp.cycle(), (pg_temp.today() + interval '1 month')::date + 5, null);
select ok(not pg_temp.is_open(), 'mais de 1 mês antes do início previsto: fechado');
select public.set_cycle_dates(pg_temp.cycle(), pg_temp.today() - 1, null);
select ok(not pg_temp.is_open(), 'passou o início previsto e o ciclo não foi iniciado: fechado');
select public.set_cycle_dates(pg_temp.cycle(), null, null);

-- Alguém volta a esperar só o período, para o início do ciclo liberar.
reset role;
update public.profiles set access_status = 'waitlisted', status = 'pending' where id = pg_temp.person('listed');
insert into public.access_waitlist_hmac (profile_id, email_hmac) values (pg_temp.person('listed'), pg_temp.h('listed'));
set local role authenticated;
select lives_ok($$ select public.start_cycle(pg_temp.cycle()) $$, 'a nacional inicia o ciclo, sem datas');
select ok(pg_temp.is_open(), 'ciclo em andamento, mesmo sem datas: aberto');
select is(pg_temp.access('listed'), 'active/active', 'iniciar o ciclo libera quem esperava');
select public.set_cycle_dates(pg_temp.cycle(), pg_temp.today() - 60, pg_temp.today() - 1);
select ok(pg_temp.is_open(), 'em andamento, o cadastro não fecha pelas datas');
select public.set_cycle_window('registration', 'closed');
select ok(not pg_temp.is_open(), 'o fechamento forçado vale também com ciclo em andamento');
select public.set_cycle_window('registration', 'auto');
select public.close_cycle(pg_temp.cycle());
select ok(not pg_temp.is_open(), 'fechar o ciclo fecha o cadastro');

-- Por data: ninguém aperta botão nenhum. A próxima visita de quem espera percebe e libera.
select pg_temp.login('late');
select is(public.resolve_access(pg_temp.h('late')), 'waitlisted', 'fechado: a pessoa espera');
reset role;
-- A passagem do tempo, simulada: o gatilho de `cycles` não roda.
alter table public.cycles disable trigger user;
insert into public.cycles (number, status, planned_start) select max(number) + 1, 'planned', pg_temp.today() + 20 from public.cycles;
alter table public.cycles enable trigger user;
set local role authenticated;
select is(pg_temp.access('late'), 'waitlisted/pending', 'a data chegou e ninguém voltou ainda');
select is(public.resolve_access(pg_temp.h('qualquer')), 'active', 'ao voltar, a pessoa entra (pelo HMAC guardado, não pelo apresentado)');
reset role;
select ok(pg_temp.released() like '%ninguém:1:true', 'a liberação por data não tem autor nem alvo, só a quantidade');

-- ---------------------------------------------------------------------------------------
-- Permissões das funções
-- ---------------------------------------------------------------------------------------
select ok(not has_function_privilege('anon', 'public.waiting_for_registration()', 'execute'), 'anon não chama waiting_for_registration');
select ok(not has_function_privilege('authenticated', 'app.release_registration_waiters(uuid)', 'execute')
  and not has_function_privilege('authenticated', 'app.registration_waiters()', 'execute'),
  'ninguém chama direto a liberação nem lê quem espera');
select ok(not has_function_privilege('authenticated', 'app.first_access_open()', 'execute'), 'a regra do primeiro acesso é interna');
select throws_ok($$ insert into public.audit_log (event) values ('registration_released') $$, '23514', null,
  'o registro da liberação exige a quantidade');

select * from finish();
rollback;
