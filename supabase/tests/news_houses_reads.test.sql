-- Área de novidades (ADR 0022, #307): alcance de casa, validade obrigatória e "marcar como lida".
-- Casa: só o líder daquela casa na própria unidade publica; vê quem é da casa e tem vínculo na unidade ou abaixo.
-- Validade: 14 dias por padrão, 90 no máximo. Lida: `news_reads`, só as próprias linhas, grava só `mark_news_read`.
-- Pessoas fictícias, só dentro desta transação.
begin;
create extension if not exists pgtap with schema extensions;

select plan(42);

create temp table people (name text primary key, id uuid not null unique, email text not null, house text not null);
insert into people values
  ('reg', '00000000-0000-0000-0000-0000000001c2', 'reg307@exemplo.org', 'casa-n'), -- gestor da unidade A
  ('lid', '00000000-0000-0000-0000-0000000001c3', 'lid307@exemplo.org', 'casa-n'), -- líder da casa-n na A
  ('ma',  '00000000-0000-0000-0000-0000000001c4', 'ma307@exemplo.org',  'casa-n'), -- membro da casa-n na A
  ('mm',  '00000000-0000-0000-0000-0000000001c5', 'mm307@exemplo.org',  'casa-m'), -- membro da casa-m na A
  ('mb',  '00000000-0000-0000-0000-0000000001c6', 'mb307@exemplo.org',  'casa-n'), -- membro da casa-n na B (irmã)
  ('mc',  '00000000-0000-0000-0000-0000000001c7', 'mc307@exemplo.org',  'casa-n'); -- membro da casa-n na A1 (filha da A)
insert into auth.users (id, email) select id, email from people;
create function pg_temp.person(p_name text) returns uuid language sql stable as $$ select id from people where name = p_name $$;
create function pg_temp.login(p_name text) returns void language sql as $$
  select set_config('request.jwt.claims', json_build_object('sub', pg_temp.person(p_name), 'role', 'authenticated')::text, true);
$$;
create function pg_temp.root() returns uuid language sql stable as $$ select id from public.units where parent_id is null $$;
create function pg_temp.ua() returns uuid language sql immutable as $$ select '00000000-0000-0000-0000-00000001e002'::uuid $$;
create function pg_temp.ub() returns uuid language sql immutable as $$ select '00000000-0000-0000-0000-00000001e003'::uuid $$;
create function pg_temp.ua1() returns uuid language sql immutable as $$ select '00000000-0000-0000-0000-00000001e004'::uuid $$;
grant select on people to authenticated;

insert into public.profiles (id, display_name_enc, municipality_code, consent_version)
select id, 'v1.AAAAAAAAAAAAAAAA.BBBBBBBBBBBBBBBBBBBBBB', 3550308, 'v1' from people;
insert into public.consent_acceptances (user_id, version) select id, app.current_consent_version() from public.profiles on conflict do nothing;
update public.profiles set access_status = 'active', status = 'active' where id in (select id from people);

insert into public.houses (key, active) values ('casa-n', true), ('casa-m', true) on conflict do nothing;
insert into public.house_members (profile_id, house_key, join_method, accepted_at)
select id, house, 'self', now() from people;

insert into public.unit_types (key, label, level) values ('ntest', 'Tipo teste', 9) on conflict do nothing;
insert into public.unit_types (key, label, level) values ('ntest2', 'Tipo teste abaixo', 10) on conflict do nothing;
insert into public.units (id, type_id, parent_id, slug, name, path)
select pg_temp.ua(), t.id, pg_temp.root(), 'n307a', 'Filha A', 'x' from public.unit_types as t where t.key = 'ntest';
insert into public.units (id, type_id, parent_id, slug, name, path)
select pg_temp.ub(), t.id, pg_temp.root(), 'n307b', 'Filha B', 'x' from public.unit_types as t where t.key = 'ntest';
insert into public.units (id, type_id, parent_id, slug, name, path)
select pg_temp.ua1(), t.id, pg_temp.ua(), 'n307a1', 'Neta A1', 'x' from public.unit_types as t where t.key = 'ntest2';
delete from public.unit_members where profile_id in (select id from people);
insert into public.unit_members (profile_id, unit_id)
select id, case name when 'mb' then pg_temp.ub() when 'mc' then pg_temp.ua1() else pg_temp.ua() end from people;
insert into public.role_assignments (profile_id, role, unit_id) values (pg_temp.person('reg'), 'manager', pg_temp.ua());
insert into public.role_assignments (profile_id, role, unit_id, house_key)
values (pg_temp.person('lid'), 'house_coordinator', pg_temp.ua(), 'casa-n');

-- Ids das novidades criadas no caminho (o teste roda como `authenticated`).
create temp table ids (key text primary key, id uuid not null);
grant select, insert on ids to authenticated;
create function pg_temp.nid(p_key text) returns uuid language sql stable as $$ select id from ids where key = p_key $$;

-- ---------------------------------------------------------------------------------------
-- Forma e privilégios
-- ---------------------------------------------------------------------------------------
select has_column('public', 'news', 'house_key', 'news.house_key existe');
select col_not_null('public', 'news', 'expires_at', 'a validade é obrigatória');
select has_table('public', 'news_reads', 'a tabela news_reads existe');
select ok((select relrowsecurity from pg_class where oid = 'public.news_reads'::regclass), 'RLS ligada em news_reads');
select ok(not has_table_privilege('authenticated', 'public.news_reads', 'insert')
  and not has_table_privilege('authenticated', 'public.news_reads', 'update')
  and not has_table_privilege('authenticated', 'public.news_reads', 'delete'), 'ninguém escreve direto em news_reads');
select ok(not has_function_privilege('anon', 'public.mark_news_read(uuid)', 'execute'), 'anon não marca como lida');
select ok(not has_function_privilege('anon', 'public.unread_news()', 'execute'), 'anon não lê as não lidas');

-- ---------------------------------------------------------------------------------------
-- Publicar com casa e validade
-- ---------------------------------------------------------------------------------------
set local role authenticated;
select pg_temp.login('lid');
select lives_ok($$ insert into ids values ('casa', public.publish_news(pg_temp.ua(), 'Reunião da casa', 'Quinta, 19h.', null, null, 'casa-n')) $$,
  'o líder da casa-n publica para a própria casa na própria unidade');
select throws_ok($$ select public.publish_news(pg_temp.ua(), 'Outra casa', 'Texto.', null, null, 'casa-m') $$, '42501', null,
  'o líder NÃO publica para outra casa');
select throws_ok($$ select public.publish_news(pg_temp.ub(), 'Outra unidade', 'Texto.', null, null, 'casa-n') $$, '42501', null,
  'o líder NÃO publica fora da própria unidade');
select throws_ok($$ select public.publish_news(pg_temp.ua(), 'Unidade toda', 'Texto.', null, null) $$, '42501', null,
  'o líder NÃO publica para a unidade inteira (isso é do gestor)');
select pg_temp.login('reg');
select throws_ok($$ select public.publish_news(pg_temp.ua(), 'Da casa', 'Texto.', null, null, 'casa-n') $$, '42501', null,
  'o gestor NÃO publica como casa (só o líder)');
select lives_ok($$ insert into ids values ('unidade', public.publish_news(pg_temp.ua(), 'Aviso da A', 'Para todos da A.', null, null)) $$,
  'o gestor publica para a unidade inteira, sem validade');
select is((select expires_at from public.news where id = pg_temp.nid('unidade')), now() + interval '14 days',
  'sem validade, vale 14 dias');
select throws_ok($$ select public.publish_news(pg_temp.ua(), 'Longa', 'Texto.', null, now() + interval '91 days') $$, '22023', null,
  'mais de 90 dias é recusado');
select lives_ok($$ insert into ids values ('noventa', public.publish_news(pg_temp.ua(), 'Até 90', 'Texto.', null, now() + interval '90 days')) $$,
  '90 dias é aceito');

-- ---------------------------------------------------------------------------------------
-- Quem vê a novidade de casa
-- ---------------------------------------------------------------------------------------
select pg_temp.login('ma');
select ok(exists (select 1 from public.news where id = pg_temp.nid('casa')), 'quem é da casa-n na A vê a novidade da casa');
select pg_temp.login('mm');
select ok(not exists (select 1 from public.news where id = pg_temp.nid('casa')), 'quem é de outra casa NÃO vê');
select ok(exists (select 1 from public.news where id = pg_temp.nid('unidade')), 'mas vê a da unidade inteira');
select pg_temp.login('mb');
select ok(not exists (select 1 from public.news where id = pg_temp.nid('casa')), 'quem é da casa-n em outra unidade NÃO vê');
select pg_temp.login('mc');
select ok(exists (select 1 from public.news where id = pg_temp.nid('casa')),
  'quem é da casa-n numa unidade abaixo da A vê a novidade da casa publicada na A');

-- ---------------------------------------------------------------------------------------
-- Lista de gestão e arquivar
-- ---------------------------------------------------------------------------------------
select pg_temp.login('lid');
select is((select house_key from public.list_managed_news() where id = pg_temp.nid('casa')), 'casa-n',
  'o líder vê a novidade da própria casa na lista de gestão, com a casa');
select ok(not exists (select 1 from public.list_managed_news() where id = pg_temp.nid('unidade')),
  'e não vê a da unidade inteira, que não pode arquivar');
select pg_temp.login('mm');
select throws_ok(format('select public.archive_news(%L)', pg_temp.nid('casa')), '42501', null, 'membro de outra casa NÃO arquiva');
select pg_temp.login('reg');
select ok(exists (select 1 from public.list_managed_news() where id = pg_temp.nid('casa')),
  'o gestor da unidade vê a novidade da casa na lista de gestão (moderação)');

-- ---------------------------------------------------------------------------------------
-- Marcar como lida
-- ---------------------------------------------------------------------------------------
select pg_temp.login('ma');
select ok(exists (select 1 from public.unread_news() where id = pg_temp.nid('casa')), 'a novidade aparece entre as não lidas');
select lives_ok(format('select public.mark_news_read(%L)', pg_temp.nid('casa')), 'marca como lida');
select ok(not exists (select 1 from public.unread_news() where id = pg_temp.nid('casa')), 'e ela sai das não lidas');
select ok(exists (select 1 from public.news where id = pg_temp.nid('casa')), 'mas continua visível na tabela (só sai da área)');
select lives_ok(format('select public.mark_news_read(%L)', pg_temp.nid('casa')), 'marcar de novo não dá erro');
select is((select count(*)::int from public.news_reads), 1, 'e não duplica: a pessoa vê uma linha, a própria');
select is(jsonb_array_length(public.export_own_data() -> 'news_reads'), 1, 'a exportação traz a leitura');
select is(public.export_own_data() #>> '{news_reads,0,title}', 'Reunião da casa', 'com o título da novidade');
select pg_temp.login('mm');
select is((select count(*)::int from public.news_reads), 0, 'quem não leu não vê a leitura dos outros');
select throws_ok(format('select public.mark_news_read(%L)', pg_temp.nid('casa')), 'PT422', null,
  'NÃO marca como lida o que não vê (outra casa)');
select throws_ok($$ select public.mark_news_read('00000000-0000-0000-0000-000000000000') $$, 'PT422', null,
  'nem uma novidade que não existe (mesma resposta)');
select pg_temp.login('lid');
select lives_ok(format('select public.archive_news(%L)', pg_temp.nid('casa')), 'o líder arquiva a novidade da própria casa');
select pg_temp.login('ma');
select throws_ok(format('select public.mark_news_read(%L)', pg_temp.nid('casa')), 'PT422', null,
  'nem uma arquivada');
reset role;

-- ---------------------------------------------------------------------------------------
-- A área mostra até 5 não lidas, as mais novas primeiro; marcar como lida não grava no audit_log
-- ---------------------------------------------------------------------------------------
insert into public.news (unit_id, title, body, published_at, expires_at)
select pg_temp.ub(), 'B' || k, 'Texto.', now() - make_interval(hours => k), now() + interval '1 day' from generate_series(1, 6) as k;
create temp table audit_before as select count(*)::int as n from public.audit_log;
grant select on audit_before to authenticated;
set local role authenticated;
select pg_temp.login('mb');
select is((select count(*)::int from public.unread_news()), 5, 'com 6 não lidas visíveis, a área traz 5');
select is((select array_agg(title) from public.unread_news()), array['B1', 'B2', 'B3', 'B4', 'B5'],
  'as mais novas primeiro (a mais antiga fica de fora)');
select public.mark_news_read((select id from public.news where title = 'B1'));
select public.mark_news_read((select id from public.news where title = 'B1'));
reset role;
select is((select count(*)::int from public.audit_log), (select n from audit_before),
  'marcar como lida, inclusive duas vezes, não grava no audit_log');

-- ---------------------------------------------------------------------------------------
-- A validade fica entre a publicação e 90 dias depois
-- ---------------------------------------------------------------------------------------
select throws_ok(format($$ update public.news set expires_at = published_at + interval '91 days' where id = %L $$, pg_temp.nid('noventa')),
  '23514', null, 'o banco recusa validade além de 90 dias da publicação');

select * from finish();
rollback;
