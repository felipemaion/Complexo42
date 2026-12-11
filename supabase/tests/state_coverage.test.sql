-- Cobertura do estado numa gravação só (#541): `set_state_coverage` grava as áreas de várias regiões e realoca uma vez.
-- - Prévia única: `region_members` de todas as regiões e `mixed_teams` com `targets`, sem gravar nada.
-- - Área em duas regiões no mesmo pedido: erro. Região que não é filha do estado: erro. Sem escopo: negado.
-- - Mesmo resultado que chamar `set_region_coverage` região por região.
-- - Equipe que fica mista pelo pedido inteiro pede decisão; com a decisão, ela vai para a região escolhida.
-- - A auditoria grava as regiões que perderam área numa ordem estável (por id da região).
-- - O pedido leva a versão da cobertura do estado (`state_coverage_version`): base velha é recusada com PT409.
-- - A auditoria do pedido do estado diz de onde veio cada área, mesmo numa troca entre duas regiões.
-- - A versão não depende da ordem física das linhas; versão nula é base velha (PT409).
-- Pessoas e regiões fictícias, só nesta transação.
begin;
create extension if not exists pgtap with schema extensions;

select plan(45);

-- A e B: regiões de SP. A já cobre Santo André e São Bernardo; B ainda não tem área. Z: região de MG.
insert into public.units (type_id, parent_id, slug, name, path)
select t.id, u.id, v.slug, v.slug, v.slug::extensions.ltree
from (values ('sc541a', 'SP'), ('sc541b', 'SP'), ('sc541z', 'MG')) as v (slug, uf)
join public.unit_types t on t.key = 'region'
join public.units u on u.state_code = v.uf;

create function pg_temp.unit(p_code text) returns uuid language sql stable as $$
  select id from public.units where state_code = p_code or slug = p_code order by path limit 1
$$;

-- Equipe em A com gente em Santo André e em São Bernardo: fica mista quando São Bernardo passar para B.
insert into public.units (type_id, parent_id, slug, name, path)
select t.id, pg_temp.unit('sc541a'), 'sc541t', 'sc541t', 'x'::extensions.ltree
from public.unit_types t where t.is_team limit 1;

insert into public.unit_coverage (unit_id, municipality_code) values (pg_temp.unit('sc541a'), 3547809), (pg_temp.unit('sc541a'), 3548708);

create temp table people (name text primary key, id uuid not null unique, municipality integer not null, district integer);
insert into people values
  ('spm', '00000000-0000-0000-0000-000000541501', 3106200, null),      -- manager de SP (mora em MG)
  ('rgm', '00000000-0000-0000-0000-000000541502', 3106200, null),      -- manager da região A
  ('s1',  '00000000-0000-0000-0000-000000541503', 3547809, null),      -- no estado, Santo André
  ('s2',  '00000000-0000-0000-0000-000000541504', 3548708, null),      -- no estado, São Bernardo
  ('s3',  '00000000-0000-0000-0000-000000541505', 3550308, 355030801), -- no estado, distrito da capital
  ('t1',  '00000000-0000-0000-0000-000000541506', 3547809, null),      -- na equipe, Santo André
  ('t2',  '00000000-0000-0000-0000-000000541507', 3548708, null);      -- na equipe, São Bernardo
grant select on people to authenticated;

create function pg_temp.person(p_name text) returns uuid language sql stable as $$ select id from people where name = p_name $$;
create function pg_temp.login(p_name text) returns void language sql as $$
  select set_config('request.jwt.claims', json_build_object('sub', pg_temp.person(p_name), 'role', 'authenticated')::text, true)
$$;
create function pg_temp.put_in(p_name text, p_unit uuid) returns void language sql as $$
  update public.unit_members set left_at = now(), left_reason = 'moved' where profile_id = pg_temp.person(p_name) and left_at is null;
  insert into public.unit_members (unit_id, profile_id) values (p_unit, pg_temp.person(p_name));
$$;
create function pg_temp.unit_of(p_name text) returns uuid language sql stable as $$
  select unit_id from public.unit_members where profile_id = pg_temp.person(p_name) and left_at is null
$$;

insert into auth.users (id, email) select id, name || '541s@exemplo.org' from people;
insert into public.profiles (id, display_name_enc, municipality_code, district_code, consent_version)
select id, 'v1.AAAAAAAAAAAAAAAA.' || rpad(name, 22, 'x'), municipality, district, 'v1' from people;
update public.profiles set access_status = 'active', status = 'active' where id in (select id from people);
insert into public.consent_acceptances (user_id, version) select id, app.current_consent_version() from people;
insert into public.house_members (profile_id, house_key, join_method, joined_at, accepted_at)
select id, 'esparta', 'self', now() - interval '8 days', now() - interval '8 days' from people;
insert into public.role_assignments (profile_id, role, unit_id) values
  (pg_temp.person('spm'), 'manager', pg_temp.unit('SP')),
  (pg_temp.person('rgm'), 'manager', pg_temp.unit('sc541a'));

select pg_temp.put_in(name, pg_temp.unit('SP')) from people where name in ('s1', 's2', 's3');
select pg_temp.put_in(name, pg_temp.unit('sc541t')) from people where name in ('t1', 't2');

-- O estado das áreas, das pessoas e da equipe depois de rodar `p_sql`, desfeito em seguida (subtransação).
create function pg_temp.outcome_of(p_sql text) returns jsonb language plpgsql as $$
declare
  outcome jsonb;
begin
  begin
    execute p_sql;
    outcome := jsonb_build_object(
      -- Ordem pelas colunas: `order by 1, 2, 3` dentro do agregado ordena por constantes, não pelas posições.
      'areas', (select jsonb_agg(jsonb_build_array(u.slug, c.municipality_code, c.district_code)
                                 order by u.slug, c.municipality_code, c.district_code nulls first)
                from public.unit_coverage c join public.units u on u.id = c.unit_id where u.slug like 'sc541%'),
      'people', (select jsonb_object_agg(name, pg_temp.unit_of(name)) from people),
      'team', (select parent_id from public.units where slug = 'sc541t'));
    raise exception 'undo' using errcode = 'PTUND';
  exception when sqlstate 'PTUND' then
    null;
  end;
  return outcome;
end;
$$;

create temp table ids as select pg_temp.unit('SP') as sp, pg_temp.unit('MG') as mg, pg_temp.unit('sc541a') as a,
  pg_temp.unit('sc541b') as b, pg_temp.unit('sc541z') as z, pg_temp.unit('sc541t') as team;
-- A versão de agora da cobertura de SP, lida por quem está logado (o pedido a devolve como veio da tela).
create function pg_temp.v() returns text language sql as $$ select public.state_coverage_version((select sp from ids)) $$;
grant select on ids to authenticated;
create temp table preview (summary jsonb);
grant select, insert on preview to authenticated;

set local role authenticated;
select pg_temp.login('spm');

-- ---------------------------------------------------------------------------------------
-- 1. A prévia: A fica com Santo André, B pega São Bernardo e o distrito da capital
-- ---------------------------------------------------------------------------------------
insert into preview
select public.set_state_coverage(
  (select sp from ids),
  jsonb_build_object((select a from ids)::text, jsonb_build_object('municipalities', jsonb_build_array(3547809)),
                     (select b from ids)::text, jsonb_build_object('municipalities', jsonb_build_array(3548708),
                                                                   'districts', jsonb_build_array(355030801))),
  pg_temp.v(), '{}'::jsonb, true);

select is((select count(*)::int from public.unit_coverage where unit_id = (select b from ids)), 0,
  'a prévia não grava as áreas de B');
select is(pg_temp.unit_of('s2'), (select sp from ids), 'a prévia não move ninguém');
select is((select (e ->> 'members')::int from preview, jsonb_array_elements(summary -> 'region_members') e
           where (e ->> 'unit')::uuid = (select b from ids)), 3,
  'a prévia conta para B quem mora nas áreas novas, inclusive na equipe (São Bernardo e o distrito)');
select is((select (e ->> 'members')::int from preview, jsonb_array_elements(summary -> 'region_members') e
           where (e ->> 'unit')::uuid = (select a from ids)), 2,
  'a prévia conta para A, na mesma resposta, quem mora em Santo André');
select is((select (e ->> 'areas')::int from preview, jsonb_array_elements(summary -> 'regions') e
           where (e ->> 'unit')::uuid = (select b from ids)), 2, 'a prévia diz quantas áreas B passa a ter');
select ok((select bool_and((e ->> 'decision_required')::boolean) from preview, jsonb_array_elements(summary -> 'mixed_teams') e
           where (e ->> 'team')::uuid = (select team from ids)),
  'a equipe com gente nas duas regiões aparece mista, pedindo decisão');
select ok((select e -> 'targets' @> jsonb_build_array((select a from ids), (select b from ids), (select sp from ids))
           from preview, jsonb_array_elements(summary -> 'mixed_teams') e
           where (e ->> 'team')::uuid = (select team from ids)),
  'as opções da equipe mista são A, B e o estado');

-- ---------------------------------------------------------------------------------------
-- 2. Pedidos inválidos
-- ---------------------------------------------------------------------------------------
select throws_ok(
  format($$ select public.set_state_coverage(%L, %L, pg_temp.v()) $$, (select sp from ids),
         jsonb_build_object((select a from ids)::text, jsonb_build_object('municipalities', jsonb_build_array(3548708)),
                            (select b from ids)::text, jsonb_build_object('municipalities', jsonb_build_array(3548708)))),
  'PT422', 'coverage_area_duplicated', 'o mesmo município em duas regiões do pedido é erro');
select throws_ok(
  format($$ select public.set_state_coverage(%L, %L, pg_temp.v()) $$, (select sp from ids),
         jsonb_build_object((select a from ids)::text, jsonb_build_object('districts', jsonb_build_array(355030801)),
                            (select b from ids)::text, jsonb_build_object('districts', jsonb_build_array(355030801)))),
  'PT422', 'coverage_area_duplicated', 'o mesmo distrito em duas regiões do pedido é erro');
select throws_ok(
  format($$ select public.set_state_coverage(%L, %L, pg_temp.v()) $$, (select mg from ids),
         jsonb_build_object((select a from ids)::text, jsonb_build_object('municipalities', jsonb_build_array(3547809)))),
  'PT422', 'coverage_unit_invalid', 'região que não é filha do estado do pedido é erro');
select throws_ok(
  format($$ select public.set_state_coverage(%L, %L, pg_temp.v()) $$, (select sp from ids),
         jsonb_build_object((select b from ids)::text, jsonb_build_object('municipalities', jsonb_build_array(3106200)))),
  'PT422', 'coverage_area_invalid', 'município de outra UF é erro');
select throws_ok(
  format($$ select public.set_state_coverage(%L, '{}', pg_temp.v()) $$, (select sp from ids)),
  'PT422', 'coverage_unit_invalid', 'pedido sem região é erro (não vira prévia do estado inteiro)');
select throws_ok(
  format($$ select public.set_state_coverage(%L, %L, pg_temp.v()) $$, (select sp from ids),
         jsonb_build_object((select a from ids)::text, jsonb_build_object('municipalities', jsonb_build_array(3547809)),
                            (select z from ids)::text, jsonb_build_object('municipalities', '[]'::jsonb))),
  '42501', null, 'região de outro estado no pedido: negado (fora do escopo)');

select pg_temp.login('rgm');
select throws_ok(
  format($$ select public.set_state_coverage(%L, %L, 'x', '{}', true) $$, (select sp from ids),
         jsonb_build_object((select a from ids)::text, jsonb_build_object('municipalities', jsonb_build_array(3547809)))),
  '42501', null, 'o coordenador da região NÃO redesenha o estado, nem na prévia');
select pg_temp.login('spm');

-- ---------------------------------------------------------------------------------------
-- 3. Gravar: sem decisão da equipe mista não grava; com a decisão, grava tudo numa vez
-- ---------------------------------------------------------------------------------------
select throws_ok(
  format($$ select public.set_state_coverage(%L, %L, pg_temp.v()) $$, (select sp from ids),
         jsonb_build_object((select b from ids)::text, jsonb_build_object('municipalities', jsonb_build_array(3548708)))),
  'PT409', 'mixed_team_decision_required', 'equipe nova mista sem decisão: não grava');
select is((select count(*)::int from public.unit_coverage where unit_id = (select b from ids)), 0,
  'a recusa não deixa área gravada pela metade');

-- O mesmo pedido com as duas regiões, ainda sem a decisão: a equipe fica mista pelo pedido inteiro.
select throws_ok(
  format($$ select public.set_state_coverage(%L, %L, pg_temp.v()) $$, (select sp from ids),
         jsonb_build_object((select a from ids)::text, jsonb_build_object('municipalities', jsonb_build_array(3547809)),
                            (select b from ids)::text, jsonb_build_object('municipalities', jsonb_build_array(3548708)))),
  'PT409', 'mixed_team_decision_required', 'duas regiões no pedido, equipe mista sem decisão: não grava');
select is(array(select municipality_code from public.unit_coverage where unit_id = (select a from ids) order by 1),
  array[3547809, 3548708], 'a recusa com duas regiões deixa as áreas de A como estavam');

select lives_ok(
  format($$ select public.set_state_coverage(%L, %L, pg_temp.v(), %L) $$, (select sp from ids),
         jsonb_build_object((select a from ids)::text, jsonb_build_object('municipalities', jsonb_build_array(3547809)),
                            (select b from ids)::text, jsonb_build_object('municipalities', jsonb_build_array(3548708),
                                                                          'districts', jsonb_build_array(355030801))),
         jsonb_build_object((select team from ids)::text, (select b from ids))),
  'com a decisão da equipe mista, grava as duas regiões');
select is((select parent_id from public.units where id = (select team from ids)), (select b from ids),
  'a equipe vai para a região escolhida');
select is(array[pg_temp.unit_of('s1'), pg_temp.unit_of('s2'), pg_temp.unit_of('s3')],
          array[(select a from ids), (select b from ids), (select b from ids)],
  'quem estava no estado vai para a região da sua área');

-- ---------------------------------------------------------------------------------------
-- 4. Equivalência com as chamadas por região
-- ---------------------------------------------------------------------------------------
-- Agora A cobre Santo André e B, São Bernardo e o distrito; a equipe, em B, ficou só com quem mora em São Bernardo.
-- O pedido troca: A pega São Bernardo (e a equipe vai junto) e B, Santo André.
select is(
  pg_temp.outcome_of(format($$ select public.set_state_coverage(%L, %L, pg_temp.v()) $$, (select sp from ids),
    jsonb_build_object((select a from ids)::text, jsonb_build_object('municipalities', jsonb_build_array(3548708)),
                       (select b from ids)::text, jsonb_build_object('municipalities', jsonb_build_array(3547809),
                                                                     'districts', jsonb_build_array(355030801))))),
  pg_temp.outcome_of(format($$ select public.set_region_coverage(%L, '{3548708}', '{}');
                               select public.set_region_coverage(%L, '{3547809}', '{355030801}') $$,
    (select a from ids), (select b from ids))),
  'o pedido do estado dá o mesmo resultado que as chamadas região por região');
select is(
  pg_temp.outcome_of(format($$ select public.set_state_coverage(%L, %L, pg_temp.v()) $$, (select sp from ids),
    jsonb_build_object((select b from ids)::text, jsonb_build_object('municipalities', '[]'::jsonb)))),
  pg_temp.outcome_of(format($$ select public.set_region_coverage(%L, '{}', '{}') $$, (select b from ids))),
  'esvaziar uma região pelo estado é o mesmo que esvaziá-la sozinha');

-- ---------------------------------------------------------------------------------------
-- 5. Auditoria em ordem estável: A tira área de B e de C numa chamada só
-- ---------------------------------------------------------------------------------------
reset role;
insert into public.units (type_id, parent_id, slug, name, path)
select t.id, (select sp from ids), 'sc541c', 'sc541c', 'sc541c'::extensions.ltree
from public.unit_types t where t.key = 'region';
insert into public.unit_coverage (unit_id, municipality_code) values (pg_temp.unit('sc541c'), 3534401);
create temp table audit_mark as select coalesce(max(id), 0) as id from public.audit_log;

set local role authenticated;
select pg_temp.login('spm');
select lives_ok(
  format($$ select public.set_region_coverage(%L, '{3547809,3548708,3534401}', '{}') $$, (select a from ids)),
  'A pega São Bernardo (de B) e Osasco (de C)');
reset role;
select is(
  array(select from_unit_id from public.audit_log
        where id > (select id from audit_mark) and event = 'region_coverage_changed' and from_unit_id is not null
        order by id),
  array(select unnest(array[(select b from ids), pg_temp.unit('sc541c')]) order by 1),
  'um evento por região que perdeu área, na ordem do id da região');

-- ---------------------------------------------------------------------------------------
-- 6. Auditoria completa: A e B trocam uma área entre si no mesmo pedido
-- ---------------------------------------------------------------------------------------
-- Agora A cobre Santo André, São Bernardo e Osasco, e B, o distrito da capital. A dá Osasco a B e toma o distrito.
-- Qualquer que seja a região gravada primeiro, a área que ela perde já saiu quando a outra a toma: o "de onde veio"
-- tem de sair da foto de antes da gravação.
create temp table audit_mark2 as select coalesce(max(id), 0) as id from public.audit_log;
set local role authenticated;
select pg_temp.login('spm');
select lives_ok(
  format($$ select public.set_state_coverage(%L, %L, pg_temp.v()) $$, (select sp from ids),
         jsonb_build_object((select a from ids)::text, jsonb_build_object('municipalities', jsonb_build_array(3547809, 3548708),
                                                                          'districts', jsonb_build_array(355030801)),
                            (select b from ids)::text, jsonb_build_object('municipalities', jsonb_build_array(3534401)))),
  'A e B trocam Osasco e o distrito da capital numa chamada');
reset role;
select is(
  array(select from_unit_id::text || '>' || to_unit_id::text || ':' || item_count from public.audit_log
        where id > (select id from audit_mark2) and event = 'region_coverage_changed' and from_unit_id is not null
        order by 1),
  array(select unnest(array[(select a from ids)::text || '>' || (select b from ids)::text || ':1',
                            (select b from ids)::text || '>' || (select a from ids)::text || ':1']) order by 1),
  'um evento "de onde veio" para cada lado da troca');

-- ---------------------------------------------------------------------------------------
-- 7. Base velha: o pedido leva a versão da cobertura e é recusado se o estado mudou
-- ---------------------------------------------------------------------------------------
set local role authenticated;
select pg_temp.login('spm');
select matches(pg_temp.v(), '^[0-9a-f]{32}$', 'a versão da cobertura do estado é um md5');
select set_config('test.v0', pg_temp.v(), true);

select pg_temp.login('rgm');
select throws_ok(format($$ select public.state_coverage_version(%L) $$, (select sp from ids)),
  '42501', null, 'o coordenador da região NÃO lê a versão do estado');
select pg_temp.login('spm');

-- Outra aba esvazia B (Osasco não tem ninguém): a versão que a tela tem ficou velha.
select lives_ok(format($$ select public.set_region_coverage(%L, '{}', '{}') $$, (select b from ids)),
  'outra aba esvazia B');
select isnt(pg_temp.v(), current_setting('test.v0'), 'a versão muda quando a cobertura do estado muda');
select throws_ok(
  format($$ select public.set_state_coverage(%L, %L, current_setting('test.v0')) $$, (select sp from ids),
         jsonb_build_object((select b from ids)::text, jsonb_build_object('municipalities', jsonb_build_array(3534401)))),
  'PT409', 'coverage_stale', 'Salvar com a versão velha: recusado');
select is((select count(*)::int from public.unit_coverage where unit_id = (select b from ids)), 0,
  'a recusa por base velha não grava nada');
select throws_ok(
  format($$ select public.set_state_coverage(%L, %L, current_setting('test.v0'), '{}', true) $$, (select sp from ids),
         jsonb_build_object((select b from ids)::text, jsonb_build_object('municipalities', jsonb_build_array(3534401)))),
  'PT409', 'coverage_stale', 'a prévia com a versão velha também avisa');
-- Salvar só com decisões: vai a primeira região com a lista da base, que pode estar velha.
select throws_ok(
  format($$ select public.set_state_coverage(%L, %L, current_setting('test.v0'), %L) $$, (select sp from ids),
         jsonb_build_object((select b from ids)::text, jsonb_build_object('municipalities', jsonb_build_array(3534401))),
         jsonb_build_object((select team from ids)::text, (select a from ids))),
  'PT409', 'coverage_stale', 'Salvar só com decisões e a lista da base velha: recusado, não regrava a lista velha');
select lives_ok(
  format($$ select public.set_state_coverage(%L, %L, pg_temp.v()) $$, (select sp from ids),
         jsonb_build_object((select b from ids)::text, jsonb_build_object('municipalities', jsonb_build_array(3534401)))),
  'com a versão de agora, grava');
select set_config('test.v1', pg_temp.v(), true);
select is(public.set_state_coverage((select sp from ids),
  jsonb_build_object((select b from ids)::text, jsonb_build_object('municipalities', jsonb_build_array(3534401))), pg_temp.v()) ->> 'version',
  current_setting('test.v1'), 'o resumo traz a versão da base depois da chamada (a tela a usa no próximo Salvar)');
select is(pg_temp.v(), current_setting('test.v1'), 'um pedido que não muda nada não muda a versão');
reset role;

-- ---------------------------------------------------------------------------------------
-- 8. A versão é estável e não aceita pedido sem versão
-- ---------------------------------------------------------------------------------------
-- As mesmas linhas de SP, apagadas e reinseridas na ordem inversa (outro id e outra ordem física): a mesma versão.
select set_config('test.v2', app.state_coverage_version_of('SP'), true);
create temp table sp_coverage as
select c.unit_id, c.municipality_code, c.district_code
from public.unit_coverage as c join public.municipalities as m on m.code = c.municipality_code
where m.state_code = 'SP';
select ok((select count(*) from sp_coverage) > 1, 'SP tem mais de uma área para reordenar');
delete from public.unit_coverage as c using public.municipalities as m
where m.code = c.municipality_code and m.state_code = 'SP';
insert into public.unit_coverage (unit_id, municipality_code, district_code)
select unit_id, municipality_code, district_code from sp_coverage
order by municipality_code desc, district_code desc nulls last, unit_id desc;
select is(app.state_coverage_version_of('SP'), current_setting('test.v2'),
  'as mesmas linhas reinseridas em outra ordem dão a mesma versão');
-- E a versão é o md5 montado à mão com o formato documentado: `unidade:município:distrito` (distrito 0 quando é o
-- município inteiro), separados por vírgula, em ordem de município, distrito e unidade. A ordem vem do formato, não
-- da ordem física das linhas.
select is(app.state_coverage_version_of('SP'),
  md5((select string_agg(unit_id::text || ':' || municipality_code || ':' || coalesce(district_code, 0), ','
                         order by municipality_code, coalesce(district_code, 0), unit_id)
       from sp_coverage)),
  'a versão é o md5 montado à mão das linhas em ordem de município, distrito e unidade');

set local role authenticated;
select pg_temp.login('spm');
select throws_ok(
  format($$ select public.set_state_coverage(%L, %L, null) $$, (select sp from ids),
         jsonb_build_object((select b from ids)::text, jsonb_build_object('municipalities', jsonb_build_array(3534401)))),
  'PT409', 'coverage_stale', 'Salvar sem versão (nula): recusado como base velha');
select throws_ok(
  format($$ select public.set_state_coverage(%L, %L, null, '{}', true) $$, (select sp from ids),
         jsonb_build_object((select b from ids)::text, jsonb_build_object('municipalities', jsonb_build_array(3534401)))),
  'PT409', 'coverage_stale', 'a prévia sem versão (nula) também');
reset role;

-- A mesma área repetida na lista de uma região conta uma vez no "de onde veio" (Osasco sai de B para A).
create temp table audit_mark3 as select coalesce(max(id), 0) as id from public.audit_log;
set local role authenticated;
select pg_temp.login('spm');
select lives_ok(
  format($$ select public.set_state_coverage(%L, %L, pg_temp.v()) $$, (select sp from ids),
         jsonb_build_object((select a from ids)::text, jsonb_build_object('municipalities', jsonb_build_array(3534401, 3534401)))),
  'A pede Osasco duas vezes na mesma lista');
reset role;
select is(
  array(select from_unit_id::text || '>' || to_unit_id::text || ':' || item_count from public.audit_log
        where id > (select id from audit_mark3) and event = 'region_coverage_changed' and from_unit_id is not null),
  array[(select b from ids)::text || '>' || (select a from ids)::text || ':1'],
  'área repetida no pedido: um evento, com uma área');

select * from finish();
rollback;
