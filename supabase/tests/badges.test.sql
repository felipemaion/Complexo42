-- Medalhas (issue #34, ADR 0007 §3): `badges`, `profile_badges`, `create_badge`, `grant_badge`, `revoke_badge`.
-- Quem pode: monitor ou gestor com escopo sobre a unidade da medalha (app.can_manage_badges). Pessoas fictícias.
begin;
create extension if not exists pgtap with schema extensions;

select plan(72);

create temp table people (name text primary key, id uuid not null unique, email text not null);
insert into people values
  ('nat',   '00000000-0000-0000-0000-0000000000c1', 'nat@exemplo.org'),   -- gestor da raiz
  ('reg',   '00000000-0000-0000-0000-0000000000c2', 'reg@exemplo.org'),   -- gestor da unidade filha A
  ('ma',    '00000000-0000-0000-0000-0000000000c3', 'ma@exemplo.org'),    -- membro na unidade filha A
  ('mb',    '00000000-0000-0000-0000-0000000000c4', 'mb@exemplo.org'),    -- membro na unidade filha B (irmã)
  ('wl',    '00000000-0000-0000-0000-0000000000c5', 'wl@exemplo.org'),    -- na espera, na unidade A
  ('susp',  '00000000-0000-0000-0000-0000000000c6', 'susp@exemplo.org'),  -- suspenso, na unidade A
  ('mon',   '00000000-0000-0000-0000-0000000000c7', 'mon@exemplo.org'),   -- monitor da A
  ('lead',  '00000000-0000-0000-0000-0000000000c8', 'lead@exemplo.org'),  -- líder (member_role) na A
  ('ma2',   '00000000-0000-0000-0000-0000000000c9', 'ma2@exemplo.org');   -- outro membro da A
insert into auth.users (id, email) select id, email from people;
create function pg_temp.img(p text default 'B') returns text language sql immutable as $$ select 'v1.AAAAAAAAAAAAAAAA.' || repeat(p, 22) $$;
create function pg_temp.person(p_name text) returns uuid language sql stable as $$ select id from people where name = p_name $$;
create function pg_temp.login(p_name text) returns void language sql as $$
  select set_config('request.jwt.claims', json_build_object('sub', pg_temp.person(p_name), 'role', 'authenticated')::text, true);
$$;
-- A raiz que a estrutura da instância já criou; as duas filhas de teste ficam sob ela.
create function pg_temp.root() returns uuid language sql stable as $$ select id from public.units where parent_id is null $$;
create function pg_temp.ua() returns uuid language sql immutable as $$ select '00000000-0000-0000-0000-00000000e002'::uuid $$;
create function pg_temp.ub() returns uuid language sql immutable as $$ select '00000000-0000-0000-0000-00000000e003'::uuid $$;
grant select on people to authenticated;

insert into public.profiles (id, display_name_enc, municipality_code, consent_version)
select id, 'v1.AAAAAAAAAAAAAAAA.BBBBBBBBBBBBBBBBBBBBBB', 3550308, 'v1' from people;
insert into public.consent_acceptances (user_id, version) select id, app.current_consent_version() from public.profiles on conflict do nothing;
update public.profiles set access_status = 'active', status = 'active' where id in (select id from people where name <> 'wl');
update public.profiles set access_status = 'waitlisted' where id = pg_temp.person('wl');
update public.profiles set status = 'suspended' where id = pg_temp.person('susp');

insert into public.houses (key, active) values ('casa-n', true) on conflict do nothing;
insert into public.house_members (profile_id, house_key, join_method, accepted_at)
select id, 'casa-n', 'self', now() from people;

insert into public.unit_types (key, label, level) values ('ntest', 'Tipo teste', 9) on conflict do nothing;
insert into public.units (id, type_id, parent_id, slug, name, path)
select '00000000-0000-0000-0000-00000000e002', t.id, pg_temp.root(), 'nta', 'Filha A', 'x' from public.unit_types as t where t.key = 'ntest';
insert into public.units (id, type_id, parent_id, slug, name, path)
select '00000000-0000-0000-0000-00000000e003', t.id, pg_temp.root(), 'ntb', 'Filha B', 'x' from public.unit_types as t where t.key = 'ntest';
-- Ao ativar a pessoa, um gatilho já pode ter aberto um vínculo (a unidade do estado): parte-se do zero.
delete from public.unit_members where profile_id in (select id from people);
insert into public.unit_members (profile_id, unit_id) values
  (pg_temp.person('ma'),   pg_temp.ua()),
  (pg_temp.person('reg'),  pg_temp.ua()), -- o gestor da A também é membro da A (precisa ver a novidade para arquivá-la)
  (pg_temp.person('wl'),   pg_temp.ua()),
  (pg_temp.person('susp'), pg_temp.ua()),
  (pg_temp.person('mb'),   pg_temp.ub()),
  (pg_temp.person('mon'),  pg_temp.ua()),
  (pg_temp.person('lead'), pg_temp.ua()),
  (pg_temp.person('ma2'),  pg_temp.ua());
update public.unit_members set member_role = 'lead' where profile_id = pg_temp.person('lead');
insert into public.role_assignments (profile_id, role, unit_id) values
  (pg_temp.person('nat'), 'manager', pg_temp.root()),
  (pg_temp.person('reg'), 'manager', pg_temp.ua()),
  (pg_temp.person('mon'), 'monitor', pg_temp.ua());
-- A filha A é uma equipe: assim o líder dela é líder de verdade (app.is_team_lead).
update public.unit_types set is_team = true where key = 'ntest';


-- Quem ainda está na /espera: liberado ou não, falta algo para ser membro (ADR 0017). Todos com vínculo aberto na A.
create temp table espera (name text primary key, id uuid not null unique, falta text not null);
insert into espera values
  ('pend',       '00000000-0000-0000-0000-0000000000d1', 'liberação (pendente)'),
  ('bloq',       '00000000-0000-0000-0000-0000000000d2', 'liberação (bloqueado)'),
  ('semtermo',   '00000000-0000-0000-0000-0000000000d3', 'termo aceito'),
  ('termovelho', '00000000-0000-0000-0000-0000000000d4', 'termo vigente'),
  ('semperfil',  '00000000-0000-0000-0000-0000000000d5', 'perfil completo'),
  ('semcasa',    '00000000-0000-0000-0000-0000000000d6', 'casa'),
  ('casapend',   '00000000-0000-0000-0000-0000000000d7', 'aceite da casa'),
  ('casasaiu',   '00000000-0000-0000-0000-0000000000d8', 'casa aberta');
grant select on espera to authenticated;
insert into auth.users (id, email) select id, name || '@exemplo.org' from espera;
insert into public.profiles (id, display_name_enc, municipality_code, consent_version)
select id, 'v1.AAAAAAAAAAAAAAAA.BBBBBBBBBBBBBBBBBBBBBB', 3550308, 'v1' from espera where name <> 'semperfil';
insert into public.profiles (id) select id from espera where name = 'semperfil';
insert into public.consent_acceptances (user_id, version)
select id, case name when 'termovelho' then 'v0' else app.current_consent_version() end from espera where name <> 'semtermo';
update public.profiles set access_status = 'active', status = 'active' where id in (select id from espera);
update public.profiles set access_status = 'pending' where id = (select id from espera where name = 'pend');
update public.profiles set access_status = 'blocked' where id = (select id from espera where name = 'bloq');
insert into public.house_members (profile_id, house_key, join_method, accepted_at)
select id, 'casa-n', 'self', case when name <> 'casapend' then now() end from espera where name <> 'semcasa';
update public.house_members set left_at = now() where profile_id = (select id from espera where name = 'casasaiu');
delete from public.unit_members where profile_id in (select id from espera);
insert into public.unit_members (profile_id, unit_id) select id, pg_temp.ua() from espera;

-- ---------------------------------------------------------------------------------------
-- Forma e privilégios
-- ---------------------------------------------------------------------------------------
select has_table('public', 'badges', 'a tabela badges existe');
select has_table('public', 'profile_badges', 'a tabela profile_badges existe');
select ok((select bool_and(relrowsecurity) from pg_class where oid in ('public.badges'::regclass, 'public.profile_badges'::regclass)), 'RLS ligada nas duas');
select ok(not exists (select 1 from unnest(array['public.badges', 'public.profile_badges']) as t(n), unnest(array['insert', 'update', 'delete', 'truncate']) as p(v) where has_table_privilege('authenticated', t.n, p.v)), 'ninguém escreve direto');
select ok(not has_column_privilege('authenticated', 'public.badges', 'created_by', 'select') and not has_column_privilege('authenticated', 'public.badges', 'last_seq', 'select'), 'autor e contador fora da leitura');
select ok(not has_column_privilege('authenticated', 'public.profile_badges', 'awarded_by', 'select') and not has_column_privilege('authenticated', 'public.profile_badges', 'revoked_by', 'select'), 'quem concedeu e quem revogou fora da leitura');
select ok(not has_function_privilege('anon', 'public.create_badge(uuid,uuid,text,text,text,integer)', 'execute')
  and not has_function_privilege('anon', 'public.grant_badge(uuid,uuid,text)', 'execute')
  and not has_function_privilege('anon', 'public.revoke_badge(uuid,text)', 'execute'), 'anon não cria, não concede, não revoga');

-- ---------------------------------------------------------------------------------------
-- Quem cria (uma função só decide: app.can_manage_badges)
-- ---------------------------------------------------------------------------------------
set local role authenticated;
select pg_temp.login('ma');
select throws_ok($$ select public.create_badge(gen_random_uuid(), pg_temp.ua(), 'Falar na tribuna', '', pg_temp.img()) $$, '42501', null, 'membro comum NÃO cria');
select pg_temp.login('lead');
select throws_ok($$ select public.create_badge(gen_random_uuid(), pg_temp.ua(), 'Falar na tribuna', '', pg_temp.img()) $$, '42501', null, 'líder de equipe NÃO cria (por enquanto)');
select pg_temp.login('reg');
select throws_ok($$ select public.create_badge(gen_random_uuid(), pg_temp.ub(), 'Da irmã', '', pg_temp.img()) $$, '42501', null, 'gestor da A NÃO cria na B');
select throws_ok($$ select public.create_badge(gen_random_uuid(), pg_temp.root(), 'Nacional', '', pg_temp.img()) $$, '42501', null, 'gestor da A NÃO cria acima');
select throws_ok($$ select public.create_badge(gen_random_uuid(), '00000000-0000-0000-0000-00000000ffff', 'Nada', '', pg_temp.img()) $$, '42501', null, 'unidade inexistente responde igual a fora do escopo');
select throws_ok($$ select public.create_badge(gen_random_uuid(), pg_temp.ua(), 'x', '', pg_temp.img()) $$, '22023', null, 'nome curto');
select throws_ok($$ select public.create_badge(gen_random_uuid(), pg_temp.ua(), 'Com <b>', '', pg_temp.img()) $$, '22023', null, 'nome sem HTML');
select throws_ok($$ select public.create_badge(gen_random_uuid(), pg_temp.ua(), 'Sem cifra', '', 'iVBORw0KGgo') $$, '22023', null, 'imagem que não passou pela cifra do servidor');
select pg_temp.login('mon');
select lives_ok($$ select set_config('t.badge_a', public.create_badge(gen_random_uuid(), pg_temp.ua(), '  Falar na tribuna ', 'Falou em plenário.', pg_temp.img())::text, true) $$, 'monitor da A cria na A');
select throws_ok($$ select public.create_badge(gen_random_uuid(), pg_temp.ua(), 'FALAR NA TRIBUNA', '', pg_temp.img()) $$, '23505', null, 'nome repetido na mesma unidade');
select pg_temp.login('nat');
select lives_ok($$ select set_config('t.badge_n', public.create_badge(gen_random_uuid(), pg_temp.root(), 'Primeiro corte', '', pg_temp.img())::text, true) $$, 'gestor da raiz cria a nacional');

-- ---------------------------------------------------------------------------------------
-- Quem concede, e a quem
-- ---------------------------------------------------------------------------------------
create function pg_temp.ba() returns uuid language sql stable as $$ select current_setting('t.badge_a')::uuid $$;
create function pg_temp.bn() returns uuid language sql stable as $$ select current_setting('t.badge_n')::uuid $$;
select pg_temp.login('ma');
select throws_ok($$ select public.grant_badge(pg_temp.ba(), pg_temp.person('ma2'), 'Discursou.') $$, '42501', null, 'membro comum NÃO concede');
select throws_ok($$ select public.grant_badge(pg_temp.ba(), pg_temp.person('ma'), 'Discursei.') $$, '42501', null, 'aluno NÃO concede a si mesmo');
select pg_temp.login('lead');
select throws_ok($$ select public.grant_badge(pg_temp.ba(), pg_temp.person('ma'), 'Discursou.') $$, '42501', null, 'líder NÃO concede (por enquanto)');
select pg_temp.login('mon');
select throws_ok($$ select public.grant_badge(pg_temp.ba(), pg_temp.person('mon'), 'Eu mesmo.') $$, '42501', null, 'coordenador NÃO concede a si');
select pg_temp.login('reg');
select throws_ok($$ select public.grant_badge(pg_temp.ba(), pg_temp.person('mon'), 'Quem criou.') $$, '42501', null, 'quem criou NÃO recebe a própria medalha');
select throws_ok($$ select public.grant_badge(pg_temp.bn(), pg_temp.person('ma'), 'Fora do escopo.') $$, '42501', null, 'gestor da A NÃO concede a nacional');
select throws_ok($$ select public.grant_badge(pg_temp.ba(), pg_temp.person('mb'), 'Outra unidade.') $$, '22023', null, 'quem é de fora da unidade da medalha NÃO recebe');
select throws_ok($$ select public.grant_badge(pg_temp.ba(), pg_temp.person('wl'), 'Na espera.') $$, '22023', null, 'quem está na espera NÃO recebe');
select throws_ok($$ select public.grant_badge(pg_temp.ba(), pg_temp.person('susp'), 'Suspenso.') $$, '22023', null, 'suspenso NÃO recebe');
select throws_ok($$ select public.grant_badge(pg_temp.ba(), pg_temp.person('ma'), 'ab') $$, '22023', null, 'justificativa obrigatória (3 a 300)');
select lives_ok($$ select set_config('t.award', public.grant_badge(pg_temp.ba(), pg_temp.person('ma'), 'Discursou na sessão.')::text, true) $$, 'gestor da A concede a membro da A');
select throws_ok($$ select public.grant_badge(pg_temp.ba(), pg_temp.person('ma'), 'De novo.') $$, '23505', null, 'uma ativa por pessoa e medalha');
select lives_ok($$ select public.grant_badge(pg_temp.ba(), pg_temp.person('ma2'), 'Também discursou.') $$, 'segunda pessoa');
select pg_temp.login('nat');
select lives_ok($$ select public.grant_badge(pg_temp.bn(), pg_temp.person('mb'), 'Primeiro corte publicado.') $$, 'a nacional alcança qualquer pessoa ativa');
select throws_ok($$ select public.grant_badge('00000000-0000-0000-0000-00000000ffff', pg_temp.person('mb'), 'Nada.') $$, '42501', null, 'medalha inexistente responde igual a sem permissão');

-- Nada de dado público sobre quem ainda não entrou: nem pela unidade, nem pela nacional.
select throws_ok(format($$ select public.grant_badge(pg_temp.ba(), %L, 'Ainda na espera.') $$, e.id), '22023', null,
  'medalha de unidade NÃO alcança quem está sem ' || e.falta) from espera as e order by e.name;
select throws_ok(format($$ select public.grant_badge(pg_temp.bn(), %L, 'Ainda na espera.') $$, e.id), '22023', null,
  'medalha nacional NÃO alcança quem está sem ' || e.falta) from espera as e order by e.name;
-- Unidade arquivada não concede mais.
reset role;
update public.units set status = 'archived' where id = pg_temp.ub();
set local role authenticated;
select pg_temp.login('nat');
select set_config('t.badge_b', '', true);
reset role;
insert into public.badges (id, scope_unit_id, name) values ('00000000-0000-0000-0000-00000000ba0b', pg_temp.ub(), 'Da arquivada');
set local role authenticated;
select pg_temp.login('nat');
select throws_ok($$ select public.grant_badge('00000000-0000-0000-0000-00000000ba0b', pg_temp.person('mb'), 'Tarde demais.') $$, '22023', null, 'medalha de unidade arquivada NÃO é concedida');

-- ---------------------------------------------------------------------------------------
-- Quem lê (RLS)
-- ---------------------------------------------------------------------------------------
select pg_temp.login('mb');
select is((select count(*)::int from public.badges where id in (pg_temp.ba(), pg_temp.bn())), 2, 'membro ativo vê o catálogo');
select is((select count(*)::int from public.profile_badges where badge_id = pg_temp.ba()), 0, 'não vê a medalha concedida a outros');
select pg_temp.login('ma');
select results_eq($$ select seq from public.profile_badges where badge_id = pg_temp.ba() $$, $$ values (1) $$, 'vê só a própria, com o número de ordem');
select pg_temp.login('lead');
select is((select count(*)::int from public.profile_badges where badge_id = pg_temp.ba()), 0, 'líder não vê as concedidas');
select pg_temp.login('mon');
select is((select count(*)::int from public.profile_badges where badge_id = pg_temp.ba()), 2, 'quem coordena a unidade vê as concedidas');
select is((select count(*)::int from public.profile_badges where badge_id = pg_temp.bn()), 0, 'e não as da unidade de cima');
select pg_temp.login('wl');
select is((select count(*)::int from public.badges), 0, 'quem está na espera não vê o catálogo');
select pg_temp.login('ma');
select throws_ok($$ insert into public.profile_badges (profile_id, badge_id, seq, reason) values (pg_temp.person('ma'), pg_temp.bn(), 9, 'eu') $$, '42501', null, 'aluno não insere medalha direto');

-- ---------------------------------------------------------------------------------------
-- Revogar
-- ---------------------------------------------------------------------------------------
create function pg_temp.aw() returns uuid language sql stable as $$ select current_setting('t.award')::uuid $$;
select throws_ok($$ select public.revoke_badge(pg_temp.aw(), 'Não quero.') $$, '42501', null, 'quem recebeu não revoga');
select pg_temp.login('reg');
select throws_ok($$ select public.revoke_badge(pg_temp.aw(), 'ab') $$, '22023', null, 'motivo obrigatório');
select lives_ok($$ select public.revoke_badge(pg_temp.aw(), 'Concedida por engano.') $$, 'gestor da A revoga');
select lives_ok($$ select public.revoke_badge(pg_temp.aw(), 'De novo.') $$, 'revogar de novo não falha');
select pg_temp.login('ma');
select results_eq($$ select revoked_reason from public.profile_badges where id = pg_temp.aw() and revoked_at is not null $$, $$ values ('Concedida por engano.') $$, 'o histórico fica, com o primeiro motivo');
select pg_temp.login('reg');
select lives_ok($$ select public.grant_badge(pg_temp.ba(), pg_temp.person('ma'), 'Agora sim.') $$, 'pode receber de novo depois de revogada');
select pg_temp.login('ma');
select results_eq($$ select max(seq) from public.profile_badges where badge_id = pg_temp.ba() $$, $$ values (3) $$, 'o número não é reaproveitado');

-- ---------------------------------------------------------------------------------------
-- Auditoria, exportação e exclusão
-- ---------------------------------------------------------------------------------------
select results_eq($$ select jsonb_array_length(public.export_own_data() -> 'badges') $$, $$ values (2) $$, '"Baixar meus dados" traz as recebidas, inclusive a revogada');
select pg_temp.login('reg');
select results_eq($$ select x ->> 'name', (select string_agg(k, ',' order by k) from jsonb_object_keys(x) as k)
  from jsonb_array_elements(public.export_own_data() -> 'badges_granted') as x $$,
  $$ values ('Falar na tribuna', 'awarded_at,name'), ('Falar na tribuna', 'awarded_at,name'), ('Falar na tribuna', 'awarded_at,name') $$,
  'quem concedeu baixa o nome da medalha e a data, sem ids nem quem recebeu');
reset role;
select results_eq($$ select event, count(*)::int from public.audit_log where event like 'badge\_%' group by event order by event $$,
  $$ values ('badge_created', 2), ('badge_granted', 4), ('badge_revoked', 1) $$, 'um registro por ato, sem repetir na revogação repetida');
select ok(not exists (select 1 from public.audit_log as a where a.event = 'badge_granted' and a.target_id is null), 'a concessão diz a quem');
delete from auth.users where id = pg_temp.person('ma2');
select is((select count(*)::int from public.profile_badges where profile_id = pg_temp.person('ma2')), 0, 'excluir a conta apaga as medalhas recebidas');
delete from auth.users where id = pg_temp.person('mon');
select is((select created_by from public.badges where id = pg_temp.ba()), null, 'e anula a autoria, sem apagar a medalha');
delete from auth.users where id = pg_temp.person('reg');
select ok((select bool_and(awarded_by is null and revoked_by is null) and count(*) = 2 from public.profile_badges where badge_id = pg_temp.ba()), 'e quem concedeu ou revogou vira nulo');

select * from finish();
rollback;
