-- Remanejamento entre regionais e entre estados (#743, ADR 0028). O manager do estado remaneja dentro do estado, com
-- escopo na origem e no destino; a Nacional, entre estados; ninguém mais, nem a si mesmo. A exceção por pessoa fica acima
-- da cobertura: o gatilho do município, a equipe, a visibilidade pela área, a realocação, a equipe mista e o mapa usam a
-- regional de destino. Pessoas, regiões e equipes fictícias, só nesta transação.
begin;
create extension if not exists pgtap with schema extensions;

select plan(63);

insert into public.units (type_id, parent_id, slug, name, path)
select t.id, u.id, v.slug, v.name, v.slug::extensions.ltree
from (values ('SP', 'ra743', 'Região A 743'), ('SP', 'rb743', 'Região B 743'), ('MG', 'rc743', 'Região C 743'))
  as v (state, slug, name)
join public.unit_types t on t.key = 'region'
join public.units u on u.state_code = v.state;

create temp table people (name text primary key, id uuid not null unique, municipality integer not null);
insert into people values
  ('nat', '00000000-0000-0000-0000-000000743001', 3106200),  -- manager nacional
  ('spm', '00000000-0000-0000-0000-000000743002', 3550308),  -- manager de SP
  ('mgm', '00000000-0000-0000-0000-000000743003', 3106200),  -- manager de MG
  ('am',  '00000000-0000-0000-0000-000000743004', 3547809),  -- manager da região A
  ('bm',  '00000000-0000-0000-0000-000000743005', 3548708),  -- manager da região B
  ('mon', '00000000-0000-0000-0000-000000743006', 3550308),  -- monitor de SP
  ('hc',  '00000000-0000-0000-0000-000000743007', 3547809),  -- líder de casa na região A
  ('ana', '00000000-0000-0000-0000-000000743008', 3547809),  -- equipe regional da região A
  ('bia', '00000000-0000-0000-0000-000000743009', 3547809),  -- na região A, sem equipe
  ('cai', '00000000-0000-0000-0000-000000743010', 3106200),  -- MG
  ('dan', '00000000-0000-0000-0000-000000743011', 3548708),  -- região B, vai para a região C (MG)
  ('eli', '00000000-0000-0000-0000-000000743012', 3547809);  -- inativa
grant select on people to authenticated;

-- As unidades por código, lidas fora da RLS: quem está logado no teste pode não enxergar o destino.
create temp table unit_ids (code text primary key, id uuid not null);
grant select on unit_ids to authenticated;
insert into unit_ids
select slug, id from public.units where slug in ('ra743', 'rb743', 'rc743')
union all select state_code, id from public.units where state_code in ('SP', 'MG')
union all select 'br', id from public.units where parent_id is null;
create function pg_temp.person(p_name text) returns uuid language sql stable as $$ select id from people where name = p_name $$;
create function pg_temp.unit(p_code text) returns uuid language sql stable as $$ select id from unit_ids where code = p_code $$;
create function pg_temp.login(p_name text) returns void language sql as $$
  select set_config('request.jwt.claims', json_build_object('sub', pg_temp.person(p_name), 'role', 'authenticated')::text, true)
$$;
create function pg_temp.put_in(p_name text, p_unit uuid) returns void language sql as $$
  update public.unit_members set left_at = now(), left_reason = 'moved' where profile_id = pg_temp.person(p_name) and left_at is null;
  insert into public.unit_members (unit_id, profile_id) values (p_unit, pg_temp.person(p_name));
$$;
create function pg_temp.at(p_name text) returns uuid language sql stable as $$
  select unit_id from public.unit_members where profile_id = pg_temp.person(p_name) and left_at is null
$$;
create function pg_temp.relocate(p_name text, p_to text) returns text language sql as $$
  select format('select public.relocate_person(%L, %L)', pg_temp.person(p_name), pg_temp.unit(p_to))
$$;

insert into public.unit_coverage (unit_id, municipality_code) values
  (pg_temp.unit('ra743'), 3547809), (pg_temp.unit('rb743'), 3548708);

insert into auth.users (id, email) select id, name || '743@exemplo.org' from people;
insert into public.profiles (id, display_name_enc, municipality_code, consent_version)
select id, 'v1.AAAAAAAAAAAAAAAA.' || rpad(name, 22, 'x'), municipality, 'v1' from people;
update public.profiles set access_status = 'active', status = 'active' where id in (select id from people where name <> 'eli');
insert into public.consent_acceptances (user_id, version) select id, app.current_consent_version() from people;
insert into public.house_members (profile_id, house_key, join_method, joined_at, accepted_at)
select id, 'esparta', 'self', now() - interval '8 days', now() - interval '8 days' from people;
insert into public.role_assignments (profile_id, role, unit_id, house_key) values
  (pg_temp.person('nat'), 'manager', pg_temp.unit('br'), null),
  (pg_temp.person('spm'), 'manager', pg_temp.unit('SP'), null),
  (pg_temp.person('mgm'), 'manager', pg_temp.unit('MG'), null),
  (pg_temp.person('am'), 'manager', pg_temp.unit('ra743'), null),
  (pg_temp.person('bm'), 'manager', pg_temp.unit('rb743'), null),
  (pg_temp.person('mon'), 'monitor', pg_temp.unit('SP'), null),
  (pg_temp.person('hc'), 'house_coordinator', pg_temp.unit('ra743'), 'esparta');

-- Equipes: regional na A e na B, estadual em SP, nacional.
insert into public.units (type_id, parent_id, slug, name, path)
select (select id from public.unit_types where key = 'team'), pg_temp.unit(v.parent), v.slug, v.slug, v.slug::extensions.ltree
from (values ('ra743', 'ta743'), ('rb743', 'tb743'), ('SP', 'ts743'), ('br', 'tn743')) as v (parent, slug);
insert into unit_ids select slug, id from public.units where slug in ('ta743', 'tb743', 'ts743', 'tn743');
select pg_temp.put_in('ana', pg_temp.unit('ta743'));
-- Uma tarefa aberta da Ana na equipe da região A.
insert into public.team_missions (id, unit_id, title, due_on)
values ('00000000-0000-0000-0000-000000743900', pg_temp.unit('ta743'), 'Missão 743', app.local_today() + 30);
insert into public.team_tasks (mission_id, unit_id, title, assignee_id, due_on, status)
values ('00000000-0000-0000-0000-000000743900', pg_temp.unit('ta743'), 'Tarefa da Ana', pg_temp.person('ana'), app.local_today() + 10, 'doing');

-- 1. Sem acesso direto à exceção.
set local role authenticated;
select pg_temp.login('spm');
select throws_ok($$ select count(*) from public.profile_region_overrides $$, '42501', null, 'ninguém lê a exceção direto pela API');

-- 2. Quem não remaneja.
select pg_temp.login('am');
select throws_ok(pg_temp.relocate('bia', 'rb743'), '42501', null, 'o coordenador regional não remaneja');
select pg_temp.login('hc');
select throws_ok(pg_temp.relocate('bia', 'rb743'), '42501', null, 'o líder de casa não remaneja');
select pg_temp.login('mon');
select throws_ok(pg_temp.relocate('bia', 'rb743'), '42501', null, 'o monitor do estado não remaneja');
select pg_temp.login('bia');
select throws_ok(pg_temp.relocate('bia', 'rb743'), '42501', null, 'a própria pessoa não se remaneja');
select pg_temp.login('spm');
select throws_ok(pg_temp.relocate('spm', 'ra743'), '42501', null, 'o manager do estado não remaneja a si mesmo');
select throws_ok(pg_temp.relocate('bia', 'rc743'), '42501', null, 'o manager do estado não manda para outro estado');
select throws_ok(pg_temp.relocate('cai', 'ra743'), '42501', null, 'nem traz de outro estado');
select pg_temp.login('mgm');
select throws_ok(pg_temp.relocate('cai', 'ra743'), '42501', null, 'o manager do outro estado também não');

-- 3. Destinos e pessoas inválidos.
select pg_temp.login('spm');
select throws_ok(pg_temp.relocate('bia', 'tb743'), '22023', null, 'equipe não é destino');
select throws_ok(pg_temp.relocate('bia', 'ra743'), '22023', null, 'a unidade atual não é destino');
select throws_ok(pg_temp.relocate('eli', 'rb743'), '22023', null, 'quem não está ativo não é remanejado');
select throws_ok(pg_temp.relocate('hc', 'rb743'), '22023', 'role_at_origin:house_coordinator', 'papel na origem recusa e diz qual');

-- 3b. O que a tela mostra (ADR 0028 §6): as mesmas regras, só para ler.
select pg_temp.login('spm');
select is((select array_agg(v.code order by v.code) from unnest(array['ra743', 'rb743', 'rc743', 'SP', 'MG']) as v (code)
           join jsonb_array_elements(public.relocation_options(pg_temp.person('bia'))->'targets') as e
             on e->>'id' = pg_temp.unit(v.code)::text),
  array['rb743', 'SP'], 'o manager do estado vê as outras regiões do estado e o estado, sem a atual nem outro estado');
select is(public.relocation_options(pg_temp.person('bia'))->>'current', 'Região A 743', 'e a unidade atual');
select is(public.relocation_options(pg_temp.person('hc'))->>'blocking_role', 'house_coordinator', 'e o papel que impede');
select ok((select count(*) from jsonb_array_elements(public.relocation_options(pg_temp.person('cai'))->'targets')) = 0
  or public.relocation_options(pg_temp.person('cai')) is null, 'quem é de outro estado: nada');
select is(public.relocation_options(pg_temp.person('spm')), null, 'a si mesmo: nada');
select is(array(select public.relocatable_people(array[pg_temp.person('bia'), pg_temp.person('cai'), pg_temp.person('spm'), pg_temp.person('eli')]))::text,
  array[pg_temp.person('bia')]::text, 'na busca, o link só em quem ele pode remanejar');
select pg_temp.login('am');
select is(public.relocation_options(pg_temp.person('bia')), null, 'o coordenador regional não vê a opção');
select pg_temp.login('nat');
select ok(exists (select 1 from jsonb_array_elements(public.relocation_options(pg_temp.person('bia'))->'targets') as e
                  where e->>'id' = pg_temp.unit('rc743')::text), 'a Nacional vê as regiões de outro estado');
-- A prévia da confirmação: se a pessoa sai da equipe atual e quantas tarefas abertas ficam sem responsável.
select pg_temp.login('spm');
select is(public.relocation_preview(pg_temp.person('ana'), pg_temp.unit('rb743')),
  jsonb_build_object('team', 'ta743', 'leaves_team', true, 'open_tasks', 1),
  'prévia: a Ana sai da equipe da região A e uma tarefa fica sem responsável');
select is(public.relocation_preview(pg_temp.person('bia'), pg_temp.unit('rb743')),
  jsonb_build_object('team', null, 'leaves_team', false, 'open_tasks', 0), 'prévia: sem equipe, nada a dizer');
select pg_temp.login('am');
select is(public.relocation_preview(pg_temp.person('ana'), pg_temp.unit('rb743')), null, 'prévia: o coordenador regional não vê');
select pg_temp.login('spm');

-- 4. O manager do estado remaneja a Ana, que está numa equipe da região A, para a região B.
select lives_ok(pg_temp.relocate('ana', 'rb743'), 'o manager do estado remaneja entre regionais do estado');
reset role;
select is(pg_temp.at('ana'), pg_temp.unit('rb743'), 'a Ana fica na região B');
select is((select left_reason || ':' || (ended_by = pg_temp.person('spm'))::text from public.unit_members
           where profile_id = pg_temp.person('ana') and unit_id = pg_temp.unit('ta743')), 'moved:true',
  'sai da equipe da região A, com quem remanejou');
select is((select assignee_id from public.team_tasks where title = 'Tarefa da Ana'), null, 'a tarefa aberta na equipe antiga é liberada');
select is((select unit_id from public.profile_region_overrides where profile_id = pg_temp.person('ana')), pg_temp.unit('rb743'),
  'a exceção aponta para a região B');
select is((select house_key from public.house_members where profile_id = pg_temp.person('ana') and left_at is null), 'esparta',
  'a casa não muda');
select is((select count(*)::int from public.audit_log where event = 'member_relocated' and target_id = pg_temp.person('ana')
           and actor_id = pg_temp.person('spm') and from_unit_id = pg_temp.unit('ra743') and to_unit_id = pg_temp.unit('rb743')), 1,
  'member_relocated com quem autorizou, origem e destino');

-- 4b. Equipe que continua aceitando a pessoa: ela fica. A Bia, numa equipe estadual de SP, vai para a região B e
-- continua na equipe; ao sair dela, volta para a região B (a exceção), não para a A (a cobertura).
select pg_temp.put_in('bia', pg_temp.unit('ts743'));
set local role authenticated;
select pg_temp.login('spm');
select is(public.relocation_preview(pg_temp.person('bia'), pg_temp.unit('rb743')),
  jsonb_build_object('team', 'ts743', 'leaves_team', false, 'open_tasks', 0), 'prévia: a equipe estadual continua a aceitando');
select is(public.relocation_preview(pg_temp.person('bia'), pg_temp.unit('rc743')), null, 'prévia: destino fora do alcance de quem chama');
select lives_ok(pg_temp.relocate('bia', 'rb743'), 'remanejar quem está numa equipe estadual');
reset role;
select is(pg_temp.at('bia'), pg_temp.unit('ts743'), 'a equipe estadual continua a aceitando: ela fica');
select is((select to_unit_id from public.audit_log where event = 'member_relocated' and target_id = pg_temp.person('bia')),
  pg_temp.unit('rb743'), 'o remanejamento fica registrado mesmo sem trocar de vínculo');
set local role authenticated;
select pg_temp.login('spm');
select ok(public.remove_team_member(pg_temp.unit('ts743'), pg_temp.person('bia')), 'o manager tira a Bia da equipe');
reset role;
select is(pg_temp.at('bia'), pg_temp.unit('rb743'), 'ao sair da equipe, volta para a região da exceção');

-- 5. A regional de destino vale em tudo o que decidia pela cobertura.
select ok(app.team_accepts(pg_temp.unit('tb743'), pg_temp.person('ana')), 'a equipe da região B aceita a Ana');
select ok(not app.team_accepts(pg_temp.unit('ta743'), pg_temp.person('ana')), 'a da região A não');
select pg_temp.put_in('ana', pg_temp.unit('ts743'));
select is(app.coverage_region_of(pg_temp.person('ana')), pg_temp.unit('rb743'), 'numa equipe estadual, a área é a região B');
set local role authenticated;
select pg_temp.login('am');
select ok(not app.can_view_profile(pg_temp.person('ana')), 'quem coordena a região A deixa de ver a Ana');
select pg_temp.login('bm');
select ok(app.can_view_profile(pg_temp.person('ana')), 'quem coordena a região B passa a ver');
reset role;
select pg_temp.put_in('ana', pg_temp.unit('tb743'));
select is((select targets from app.regional_team_targets(pg_temp.unit('SP')) where team_id = pg_temp.unit('tb743')),
  array[pg_temp.unit('rb743')], 'a Ana não torna mista a equipe da região B');
select pg_temp.put_in('ana', pg_temp.unit('rb743'));
select is((select count(*)::int from app.state_member_moves(pg_temp.unit('SP'))
           where profile_id = pg_temp.person('ana') and to_unit <> from_unit), 0, 'redesenhar a cobertura não a devolve à região A');
-- Mudar de cidade não desfaz.
update public.profiles set municipality_code = 3550308 where id = pg_temp.person('ana');
select is(pg_temp.at('ana'), pg_temp.unit('rb743'), 'mudar de cidade não desfaz o remanejamento');
-- O mapa: sem a localização de quem foi remanejado para fora da área.
delete from public.member_map_counts;
select app.member_map_refresh();
select is((select coalesce(sum(people), 0)::int from public.member_map_counts
           where unit_id = pg_temp.unit('rb743') and area_kind = 'municipality' and area_code = 3550308), 0,
  'o mapa não mostra a remanejada num município fora da área');

-- 6. O aviso e a exportação da própria pessoa, sem quem remanejou.
set local role authenticated;
select pg_temp.login('ana');
select is((select unit_name from public.my_relocation()), 'Região B 743', 'a Ana vê para onde foi');
select is((select count(*)::int from jsonb_object_keys(to_jsonb((select r from public.my_relocation() as r)))), 2,
  'só a regional e a data, sem quem remanejou');
select is((select jsonb_array_length((public.export_own_data())->'relocations')), 1, 'o remanejamento vem em Baixar meus dados');
select is((select array_agg(k order by k) from jsonb_object_keys((public.export_own_data())->'relocations'->0) as k),
  array['from_unit', 'relocated_at', 'to_unit'], 'com origem, destino e data, sem quem autorizou');
select is((select (public.export_own_data())->'relocations'->0->>'to_unit'), 'Região B 743', 'pelo nome da unidade');

-- 7. De volta à cobertura: a exceção cai. A Ana agora mora em São Paulo (sem região): o estado.
select pg_temp.login('spm');
select lives_ok(pg_temp.relocate('ana', 'SP'), 'o manager remaneja de volta ao estado');
reset role;
select is((select count(*)::int from public.profile_region_overrides where profile_id = pg_temp.person('ana')), 0,
  'de volta à cobertura, a exceção é apagada');

-- 8. Entre estados, só a Nacional.
set local role authenticated;
select pg_temp.login('nat');
select lives_ok(pg_temp.relocate('cai', 'ra743'), 'a Nacional traz de MG para a região A');
select lives_ok(pg_temp.relocate('dan', 'rc743'), 'e leva da região B para a região C, em MG');
reset role;
select is(pg_temp.at('dan'), pg_temp.unit('rc743'), 'o Dan fica na região C');
select ok(app.team_accepts(pg_temp.unit('ts743'), pg_temp.person('cai')), 'o Cai entra na equipe estadual de SP');
select ok(not app.team_accepts(pg_temp.unit('ts743'), pg_temp.person('dan')), 'e o Dan não, porque agora é de MG');

-- 9. Arquivar a região de destino devolve as pessoas à cobertura, com registro.
select pg_temp.put_in('dan', pg_temp.unit('tn743'));
select pg_temp.login('nat');
-- Arquivar pela API administrativa (service_role, como os E2E e o painel): o gatilho não depende de quem atualiza
-- poder executar as funções internas.
set local role service_role;
select lives_ok($$ update public.units set status = 'archived' where slug = 'rc743' $$, 'arquivar a região pela service_role');
reset role;
select is((select count(*)::int from public.profile_region_overrides where unit_id = pg_temp.unit('rc743')), 0,
  'arquivar a região apaga as exceções que apontam para ela');
select is((select to_unit_id from public.audit_log where event = 'member_relocated' and target_id = pg_temp.person('dan')
           and from_unit_id = pg_temp.unit('rc743')), pg_temp.unit('rb743'), 'e registra a volta à cobertura');
select is(app.coverage_region_of(pg_temp.person('dan')), pg_temp.unit('rb743'), 'a área do Dan volta a ser a região B');

select * from finish();
rollback;
