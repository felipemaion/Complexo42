-- Ciclos da incubadora (#607, ADR 0016 e ADR 0007). A coordenação nacional cria, inicia, fecha e reabre ciclos e muda as
-- datas previstas (opcionais). As janelas de cadastro (1 mês antes do início até o início) e de troca (1 semana antes a
-- 1 semana depois) seguem as datas no modo automático; aberta ou fechada, a nacional força. Um ciclo em andamento por
-- vez; reabrir só o último fechado. Fechar ciclo não encerra equipe. Tudo vai para o audit_log. Pessoas fictícias.
begin;
create extension if not exists pgtap with schema extensions;

select plan(62);

create temp table unit_ids (slug text primary key, id uuid not null);
insert into unit_ids select path::text, id from public.units where path::text in ('br', 'br.sp');
create function pg_temp.unit(p_path text) returns uuid language sql stable as $$ select id from unit_ids where slug = p_path $$;

create temp table people (name text primary key, id uuid not null unique);
insert into people values
  ('root_mgr', '00000000-0000-0000-0000-000000607001'), -- coordenação nacional
  ('sp_mgr',   '00000000-0000-0000-0000-000000607002'), -- gestor de SP (não é nacional)
  ('memb',     '00000000-0000-0000-0000-000000607003'); -- membro, casa X aceita
insert into auth.users (id, email) select id, name || '607@exemplo.org' from people;

create function pg_temp.person(p_name text) returns uuid language sql stable as $$ select id from people where name = p_name $$;
create function pg_temp.login(p_name text) returns void language sql as $$
  select set_config('request.jwt.claims', json_build_object('sub', pg_temp.person(p_name), 'role', 'authenticated')::text, true);
$$;
create temp table cyc (name text primary key, id uuid);
grant select, insert, update on people, unit_ids, cyc to authenticated;
create function pg_temp.cycle(p_name text) returns uuid language sql stable as $$ select id from cyc where name = p_name $$;
create function pg_temp.today() returns date language sql stable as $$ select (now() at time zone 'America/Sao_Paulo')::date $$;
create function pg_temp.windows() returns text language sql stable security definer as $$
  select app.registration_open()::text || '/' || app.swap_window_open()::text
$$;
grant execute on function pg_temp.windows() to authenticated;
create function pg_temp.events(p_event text) returns int language sql stable security definer as $$
  select count(*)::int from public.audit_log where event = p_event and actor_id = pg_temp.person('root_mgr')
$$;

insert into public.profiles (id, display_name_enc, municipality_code, consent_version)
select id, 'v1.AAAAAAAAAAAAAAAA.BBBBBBBBBBBBBBBBBBBBBB', 3550308, 'v1' from people;
insert into public.consent_acceptances (user_id, version) select id, app.current_consent_version() from people;
update public.profiles set access_status = 'active', status = 'active' where id in (select id from people);
insert into public.houses (key, active) values ('casa-x', true), ('casa-y', true) on conflict (key) do update set active = true;
insert into public.house_members (profile_id, house_key, join_method, accepted_at)
select id, 'casa-x', 'self', now() from people;
insert into public.role_assignments (profile_id, role, unit_id) values
  (pg_temp.person('root_mgr'), 'manager', pg_temp.unit('br')),
  (pg_temp.person('sp_mgr'), 'manager', pg_temp.unit('br.sp'));
-- Uma equipe ativa, para conferir que fechar ciclo não a encerra.
insert into public.units (type_id, parent_id, slug, name, path)
select t.id, pg_temp.unit('br.sp'), 'eq607', 'eq607', 'eq607'::extensions.ltree from public.unit_types as t where t.key = 'team';

-- ---------------------------------------------------------------------------------------
-- Estrutura: os ciclos e as janelas substituem a janela de transferência só de casa
-- ---------------------------------------------------------------------------------------
select has_table('public', 'cycles', 'há a tabela de ciclos');
select has_table('public', 'cycle_windows', 'há o estado das janelas');
select hasnt_table('public', 'house_transfer_window', 'a janela só de casa saiu');
select hasnt_function('public', 'set_house_transfer_window', 'e a função dela também');
select results_eq($$ select registration_mode, swap_mode from public.cycle_windows $$,
  $$ values ('auto'::text, 'auto'::text) $$, 'as duas janelas nascem no modo automático (a janela fechada vira automático)');
select is(pg_temp.windows(), 'false/false', 'sem ciclo com data, as duas ficam fechadas');
select ok(not has_column_privilege('authenticated', 'public.cycles', 'created_by', 'select'),
  'quem criou o ciclo fica no audit_log, não para o membro');

-- ---------------------------------------------------------------------------------------
-- Quem não é a nacional: negado
-- ---------------------------------------------------------------------------------------
set local role authenticated;
select pg_temp.login('sp_mgr');
select throws_ok($$ select public.create_cycle(null, null) $$, '42501', null, 'gestor de estado não cria ciclo');
select throws_ok($$ select public.start_cycle(gen_random_uuid()) $$, '42501', null, '... nem inicia');
select throws_ok($$ select public.close_cycle(gen_random_uuid()) $$, '42501', null, '... nem fecha');
select throws_ok($$ select public.reopen_cycle(gen_random_uuid()) $$, '42501', null, '... nem reabre');
select throws_ok($$ select public.set_cycle_dates(gen_random_uuid(), null, null) $$, '42501', null, '... nem muda data');
select throws_ok($$ select public.set_cycle_window('swap', 'open') $$, '42501', null, '... nem abre a janela');
select throws_ok($$ select * from public.cycle_admin_state() $$, '42501', null, '... nem lê o estado da nacional');
select pg_temp.login('memb');
select throws_ok($$ select public.create_cycle(null, null) $$, '42501', null, 'membro não cria ciclo');
select results_eq($$ select registration_open, swap_open from public.cycle_windows_state() $$,
  $$ values (false, false) $$, 'o membro lê se as janelas estão abertas');

-- Sem escrita direta, nem da nacional.
select pg_temp.login('root_mgr');
select throws_ok($$ insert into public.cycles (number) values (99) $$, '42501', null, 'ninguém grava em cycles direto');
select throws_ok($$ update public.cycle_windows set swap_mode = 'open' where singleton $$, '42501', null,
  'ninguém muda as janelas direto');

-- ---------------------------------------------------------------------------------------
-- Criar e datas: as janelas automáticas seguem o início previsto
-- ---------------------------------------------------------------------------------------
insert into cyc values ('c1', public.create_cycle(null, null));
select isnt(pg_temp.cycle('c1'), null, 'a nacional cria o ciclo, sem datas');
select results_eq($$ select number, status from public.cycles where id = pg_temp.cycle('c1') $$,
  $$ values (1, 'planned'::text) $$, 'o primeiro ciclo nasce planejado, número 1');
select throws_ok($$ select public.create_cycle(null, null) $$, 'C7801', null, 'um ciclo planejado por vez');
select is(pg_temp.windows(), 'false/false', 'sem datas, as aberturas são manuais: nada abre sozinho');

select lives_ok(format($$ select public.set_cycle_dates(%L, %L, %L) $$, pg_temp.cycle('c1'), pg_temp.today() + 3, pg_temp.today() + 100),
  'a nacional define as datas previstas');
select is(pg_temp.windows(), 'true/true', 'início em 3 dias: cadastro e troca abertos');
select lives_ok(format($$ select public.set_cycle_dates(%L, %L, %L) $$, pg_temp.cycle('c1'), pg_temp.today() + 20, pg_temp.today() + 100),
  'uma data definida pode ser alterada');
select is(pg_temp.windows(), 'true/false', 'início em 20 dias: cadastro aberto, troca ainda fechada');
select lives_ok(format($$ select public.set_cycle_dates(%L, %L, null) $$, pg_temp.cycle('c1'), pg_temp.today() - 6),
  'o fim previsto é opcional');
select is(pg_temp.windows(), 'false/true', 'começou há 6 dias: cadastro fechado, troca ainda aberta');
select lives_ok(format($$ select public.set_cycle_dates(%L, %L, null) $$, pg_temp.cycle('c1'), pg_temp.today() - 8),
  'início há 8 dias');
select is(pg_temp.windows(), 'false/false', 'passou uma semana do início: troca fechada');
select throws_ok(format($$ select public.set_cycle_dates(%L, %L, %L) $$, pg_temp.cycle('c1'), pg_temp.today(), pg_temp.today()),
  '22023', null, 'o fim vem depois do início');

-- ---------------------------------------------------------------------------------------
-- Forçar aberta ou fechada; e a troca de casa segue a janela de troca
-- ---------------------------------------------------------------------------------------
select lives_ok($$ select public.set_cycle_window('swap', 'open') $$, 'a nacional força a troca aberta');
select is(pg_temp.windows(), 'false/true', 'troca aberta fora das datas');
select lives_ok($$ select public.set_cycle_window('registration', 'open') $$, 'e o cadastro aberto');
select pg_temp.login('memb');
select results_eq($$ select registration_open, swap_open from public.cycle_windows_state() $$,
  $$ values (true, true) $$, 'o membro vê as duas abertas');
select isnt(public.accept_house('casa-y', 'self', null), null, 'com a troca aberta, o membro troca de casa');
select pg_temp.login('root_mgr');
select lives_ok($$ select public.set_cycle_window('swap', 'closed') $$, 'a nacional força a troca fechada');
select pg_temp.login('memb');
select throws_ok($$ select public.accept_house('casa-x', 'self', null) $$, 'C7605', null, 'fechada: o membro não troca sozinho');
select pg_temp.login('root_mgr');
select results_eq($$ select registration_mode, swap_mode, registration_open, swap_open from public.cycle_admin_state() $$,
  $$ values ('open'::text, 'closed'::text, true, false) $$, 'a nacional lê os modos e o estado calculado');
select throws_ok($$ select public.set_cycle_window('outra', 'open') $$, '22023', null, 'janela desconhecida é recusada');
select lives_ok($$ select public.set_cycle_window('swap', 'auto'); select public.set_cycle_window('registration', 'auto') $$,
  'volta ao automático');

-- ---------------------------------------------------------------------------------------
-- Iniciar, fechar, reabrir: um em andamento por vez; reabrir só o último fechado
-- ---------------------------------------------------------------------------------------
select lives_ok(format($$ select public.start_cycle(%L) $$, pg_temp.cycle('c1')), 'a nacional inicia o ciclo');
select results_eq($$ select status, started_at is not null from public.cycles where id = pg_temp.cycle('c1') $$,
  $$ values ('running'::text, true) $$, 'em andamento, com a hora do início');
select throws_ok(format($$ select public.start_cycle(%L) $$, pg_temp.cycle('c1')), 'C7803', null, 'só se inicia um ciclo planejado');
insert into cyc values ('c2', public.create_cycle(pg_temp.today() + 60, null));
select results_eq($$ select number, status from public.cycles where id = pg_temp.cycle('c2') $$,
  $$ values (2, 'planned'::text) $$, 'com um em andamento, a nacional já planeja o próximo');
select throws_ok(format($$ select public.start_cycle(%L) $$, pg_temp.cycle('c2')), 'C7802', null, 'só um ciclo em andamento');
select lives_ok(format($$ select public.close_cycle(%L) $$, pg_temp.cycle('c1')), 'a nacional fecha o ciclo');
select throws_ok(format($$ select public.close_cycle(%L) $$, pg_temp.cycle('c1')), 'C7803', null, 'fechar de novo é recusado');
select is((select status from public.units where slug = 'eq607'), 'active', 'fechar o ciclo não encerra equipe');
select throws_ok(format($$ select public.set_cycle_dates(%L, null, null) $$, pg_temp.cycle('c1')), 'C7803', null,
  'ciclo fechado não muda de data');
select lives_ok(format($$ select public.start_cycle(%L) $$, pg_temp.cycle('c2')), 'inicia o próximo');
select throws_ok(format($$ select public.reopen_cycle(%L) $$, pg_temp.cycle('c1')), 'C7802', null,
  'reabrir com outro em andamento falha');
select lives_ok(format($$ select public.close_cycle(%L) $$, pg_temp.cycle('c2')), 'fecha o segundo');
select throws_ok(format($$ select public.reopen_cycle(%L) $$, pg_temp.cycle('c1')), 'C7803', null,
  'só o último fechado se reabre');
select lives_ok(format($$ select public.reopen_cycle(%L) $$, pg_temp.cycle('c2')), 'reabrir o último, para corrigir um erro');
select results_eq($$ select status, closed_at is null from public.cycles where id = pg_temp.cycle('c2') $$,
  $$ values ('running'::text, true) $$, 'volta a ficar em andamento');

-- ---------------------------------------------------------------------------------------
-- Auditoria: tudo vai para o audit_log; só a nacional lê
-- ---------------------------------------------------------------------------------------
reset role;
select results_eq(
  $$ select pg_temp.events('cycle_created'), pg_temp.events('cycle_started'), pg_temp.events('cycle_closed'),
            pg_temp.events('cycle_reopened'), pg_temp.events('cycle_dates_changed') $$,
  $$ values (2, 2, 2, 1, 4) $$, 'criar, iniciar, fechar, reabrir e mudar data vão para o audit_log');
select is(
  (select count(*)::int from public.audit_log where event like 'cycle\_%' and event <> 'cycle_window_set' and cycle_id is null),
  0, 'cada evento de ciclo diz qual ciclo');
select results_eq(
  $$ select reason from public.audit_log where event = 'cycle_window_set' and actor_id = pg_temp.person('root_mgr') order by id $$,
  $$ values ('swap:open'::text), ('registration:open'), ('swap:closed'), ('swap:auto'), ('registration:auto') $$,
  'mudar a janela grava qual e para qual modo');
select results_eq(
  $$ select reason from public.audit_log where event = 'cycle_dates_changed' and actor_id = pg_temp.person('root_mgr') order by id $$,
  format($$ values (%L::text), (%L), (%L), (%L) $$,
    'start:->' || to_char(pg_temp.today() + 3, 'YYYY-MM-DD') || ';end:->' || to_char(pg_temp.today() + 100, 'YYYY-MM-DD'),
    'start:' || to_char(pg_temp.today() + 3, 'YYYY-MM-DD') || '>' || to_char(pg_temp.today() + 20, 'YYYY-MM-DD')
      || ';end:' || to_char(pg_temp.today() + 100, 'YYYY-MM-DD') || '>' || to_char(pg_temp.today() + 100, 'YYYY-MM-DD'),
    'start:' || to_char(pg_temp.today() + 20, 'YYYY-MM-DD') || '>' || to_char(pg_temp.today() - 6, 'YYYY-MM-DD')
      || ';end:' || to_char(pg_temp.today() + 100, 'YYYY-MM-DD') || '>-',
    'start:' || to_char(pg_temp.today() - 6, 'YYYY-MM-DD') || '>' || to_char(pg_temp.today() - 8, 'YYYY-MM-DD') || ';end:->-'),
  'mudar as datas grava as de antes e as de depois (#607, revisão)');
set local role authenticated;
select pg_temp.login('root_mgr');
select is((select count(*)::int from public.audit_log where event like 'cycle\_%'), 16, 'a nacional lê os eventos de ciclo');
select pg_temp.login('sp_mgr');
select is((select count(*)::int from public.audit_log where event like 'cycle\_%'), 0, 'o gestor de estado não lê');

select * from finish();
rollback;
