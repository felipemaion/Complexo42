-- "Reportar problema" (#604). Cada um só cria o próprio relato; só o tech_admin lê a fila e marca como tratado;
-- limite de envios por hora; nada de query string na rota. Pessoas fictícias, só nesta transação.
begin;
create extension if not exists pgtap with schema extensions;

select plan(32);

create temp table people (name text primary key, id uuid not null unique);
insert into people values
  ('ana',   '00000000-0000-0000-0000-000000604001'),  -- membro
  ('bia',   '00000000-0000-0000-0000-000000604002'),  -- outro membro
  ('tech',  '00000000-0000-0000-0000-000000604003'),  -- tech_admin
  ('nat',   '00000000-0000-0000-0000-000000604004'),  -- manager da raiz
  ('wait',  '00000000-0000-0000-0000-000000604005');  -- na espera
grant select on people to authenticated;

insert into auth.users (id, email) select id, name || '604@exemplo.org' from people;
insert into public.profiles (id, display_name_enc, municipality_code, consent_version)
select id, 'v1.AAAAAAAAAAAAAAAA.' || rpad(name, 22, 'x'), 3550308, 'v1' from people;
update public.profiles set access_status = 'active', status = 'active' where id in (select id from people where name <> 'wait');
insert into public.role_assignments (profile_id, role, unit_id)
select p.id, v.role, u.id
from (values ('tech', 'tech_admin'), ('nat', 'manager')) as v (name, role)
join people as p on p.name = v.name
join public.units as u on u.path = (select path from public.units where parent_id is null);

create function pg_temp.person(p_name text) returns uuid language sql stable as $$ select id from people where name = p_name $$;
create function pg_temp.act_as(p_name text) returns void language plpgsql as $$
begin
  perform set_config('request.jwt.claims', json_build_object('sub', pg_temp.person(p_name), 'role', 'authenticated')::text, true);
  perform set_config('role', 'authenticated', true);
end $$;

select pg_temp.act_as('ana');
select lives_ok($$ insert into public.problem_reports (route, message) values ('/inicio', 'um') $$, 'membro cria o próprio relato');
select throws_ok(
  format($$ insert into public.problem_reports (reporter_id, route, message) values (%L, '/inicio', 'x') $$, pg_temp.person('bia')),
  '42501', null, 'não cria em nome de outra pessoa');
select throws_ok($$ insert into public.problem_reports (route, message) values ('/inicio?a=1', 'x') $$, '23514', null, 'rota com query string → negada');
select throws_ok($$ insert into public.problem_reports (route, message) values ('/inicio', '   ') $$, '23514', null, 'mensagem vazia → negada');
select throws_ok($$ insert into public.problem_reports (route, message) values ('/inicio', repeat('a', 1001)) $$, '23514', null, 'mensagem longa demais → negada');
select throws_ok($$ insert into public.problem_reports (route, message, status) values ('/inicio', 'x', 'handled') $$, '42501', null, 'não escolhe o estado');
select is((select count(*)::int from public.problem_reports), 0, 'quem relata não lê a fila, nem o próprio relato');
select throws_ok($$ select * from public.problem_report_queue() $$, '42501', null, 'membro não abre a fila');
select is(public.can_read_problem_reports(), false, 'membro não é da triagem');

select lives_ok($$ insert into public.problem_reports (route, message) select '/inicio', 'n' || g from generate_series(2, 5) as g $$, 'até 5 por hora');
select throws_ok($$ insert into public.problem_reports (route, message) values ('/inicio', 'seis') $$, '54000', null, 'o 6º na mesma hora → limite');

-- A recusa diz em quantos minutos o envio mais antigo da hora sai da conta (DETAIL).
create function pg_temp.retry_detail() returns text language plpgsql as $$
declare detail text;
begin
  insert into public.problem_reports (route, message) values ('/inicio', 'sete');
  return 'aceito';
exception when program_limit_exceeded then
  get stacked diagnostics detail = pg_exception_detail;
  return detail;
end $$;
select is(pg_temp.retry_detail(), '60', 'envios de agora: 60 minutos');
reset role;
update public.problem_reports set created_at = now() - interval '50 minutes' where message = 'um';
select pg_temp.act_as('ana');
select is(pg_temp.retry_detail(), '10', 'o mais antigo tem 50 minutos: faltam 10');

select pg_temp.act_as('wait');
select throws_ok($$ insert into public.problem_reports (route, message) values ('/espera', 'x') $$, '42501', null, 'sem acesso liberado → negado');

select pg_temp.act_as('nat');
select is((select count(*)::int from public.problem_reports), 0, 'gestor da raiz não lê a fila');
select throws_ok($$ select * from public.problem_report_queue() $$, '42501', null, 'gestor da raiz não abre a fila');

select pg_temp.act_as('tech');
select is((select count(*)::int from public.problem_report_queue()), 5, 'tech_admin lê a fila');
select lives_ok($$ update public.problem_reports set status = 'handled' where message = 'um' $$, 'tech_admin marca como tratado');
select results_eq(
  $$ select status, handled_at is not null, handled_by from public.problem_reports where message = 'um' $$,
  format($$ values ('handled'::text, true, %L::uuid) $$, pg_temp.person('tech')), 'o banco registra quando e quem');
select throws_ok($$ update public.problem_reports set message = 'outra' $$, '42501', null, 'a mensagem não se edita');

select pg_temp.act_as('ana');
select is(jsonb_array_length(public.export_own_data() -> 'problem_reports'), 5, 'os relatos saem em "Baixar meus dados"');

reset role;
delete from auth.users where id = pg_temp.person('ana');
select is((select count(*)::int from public.problem_reports), 0, 'excluir a conta apaga os relatos');

-- #627: filtro por estado e período, e páginas por chave (novos primeiro, depois os tratados; data e id decrescentes).
reset role;
delete from public.problem_reports;
insert into public.problem_reports (id, reporter_id, route, message, status, created_at)
select ('00000000-0000-4000-8000-00000062700' || v.n)::uuid, pg_temp.person('bia'), '/inicio', 'r' || v.n, v.status, now() - v.days * interval '1 day'
from (values (1, 'new', 1), (2, 'new', 10), (3, 'new', 40), (4, 'handled', 2), (5, 'handled', 100), (6, 'new', 10)) as v (n, status, days);

create function pg_temp.queue(p_status text default null, p_since timestamptz default null) returns text language sql as $$
  select string_agg(q.message, ' ') from public.problem_report_queue(p_status => p_status, p_since => p_since) as q
$$;
-- Percorre a fila de 2 em 2, sempre a partir do último da página anterior.
create function pg_temp.walk(p_status text default null) returns text language plpgsql as $$
declare
  seen text[] := '{}';
  last record;
  item record;
  got integer;
begin
  select null::text as status, null::timestamptz as created_at, null::uuid as id into last;
  loop
    got := 0;
    for item in
      select * from public.problem_report_queue(p_status => p_status, p_after_handled => last.status = 'handled',
        p_after_created => last.created_at, p_after_id => last.id, p_limit => 2)
    loop
      got := got + 1;
      seen := seen || item.message;
      select item.status as status, item.created_at as created_at, item.id as id into last;
    end loop;
    exit when got < 2 or cardinality(seen) > 20;
  end loop;
  return array_to_string(seen, ' ');
end $$;

select pg_temp.act_as('tech');
select is(pg_temp.queue(), 'r1 r6 r2 r3 r4 r5', 'novos primeiro, do mais recente para o mais antigo; empate pelo id');
select is(pg_temp.queue('new'), 'r1 r6 r2 r3', 'só os novos');
select is(pg_temp.queue('handled'), 'r4 r5', 'só os tratados');
select is(pg_temp.queue(null, now() - interval '7 days'), 'r1 r4', 'últimos 7 dias');
select is(pg_temp.queue('new', now() - interval '30 days'), 'r1 r6 r2', 'estado e período juntos');
select is(pg_temp.walk(), 'r1 r6 r2 r3 r4 r5', 'as páginas cobrem a fila sem repetir nem pular, no empate e na troca de grupo');
select is(pg_temp.walk('new'), 'r1 r6 r2 r3', 'páginas com filtro');
select is((select count(*)::int from public.problem_report_queue(p_limit => 0)), 1, 'tamanho mínimo da página: 1');
select throws_ok($$ select * from public.problem_report_queue(p_status => 'outro') $$, '22023', null, 'estado desconhecido é erro, não fila vazia nem inteira');
select pg_temp.act_as('nat');
select throws_ok($$ select * from public.problem_report_queue(p_status => 'new', p_limit => 2) $$, '42501', null, 'com filtro, a permissão é a mesma');

select * from finish();
rollback;
