-- Quem vê as habilidades e o portfólio (#305, ADR 0007 §5.1): padrão fechado, equipe e casa pela regra do contato, ou todo
-- membro ativo; leitura de uma pessoa por vez, sem abrir a RLS das tabelas. Pessoas fictícias, só nesta transação.
begin;
create extension if not exists pgtap with schema extensions;

select plan(38);

create function pg_temp.add_unit(p_type text, p_parent text, p_slug text) returns void language sql as $$
  insert into public.units (type_id, parent_id, slug, name, path)
  select t.id, u.id, p_slug, p_slug, (u.path::text || '.' || p_slug)::extensions.ltree
  from public.unit_types as t join public.units as u on u.path = p_parent::extensions.ltree where t.key = p_type
$$;
select pg_temp.add_unit('region', 'br.sp', 'reg305a');
select pg_temp.add_unit('region', 'br.sp', 'reg305b');
select pg_temp.add_unit('team', 'br.sp.reg305a', 'team305');

create temp table people (name text primary key, id uuid not null unique, house text, unit text);
insert into people values
  ('dono',   '00000000-0000-0000-0000-000000305001', 'esparta', 'team305'),
  ('equipe', '00000000-0000-0000-0000-000000305002', 'atenas',  'team305'),  -- mesma equipe, outra casa
  ('casa',   '00000000-0000-0000-0000-000000305003', 'esparta', 'reg305a'),  -- mesma casa e região
  ('longe',  '00000000-0000-0000-0000-000000305004', 'esparta', 'reg305b'),  -- mesma casa, outra região
  ('outro',  '00000000-0000-0000-0000-000000305005', 'atenas',  'reg305b'),  -- nada em comum
  ('mon',    '00000000-0000-0000-0000-000000305006', 'atenas',  'reg305a'),  -- monitor da região do dono
  ('wait',   '00000000-0000-0000-0000-000000305007', 'esparta', 'team305');  -- na espera
grant select on people to authenticated;
insert into auth.users (id, email) select id, name || '305@exemplo.org' from people;
insert into public.profiles (id, display_name_enc, municipality_code, consent_version)
select id, 'v1.AAAAAAAAAAAAAAAA.' || rpad(name, 22, 'x'), 3550308, 'v1' from people;
update public.profiles set access_status = 'active', status = 'active' where id in (select id from people where name <> 'wait');
insert into public.consent_acceptances (user_id, version) select id, app.current_consent_version() from people;
insert into public.house_members (profile_id, house_key, join_method, joined_at, accepted_at)
select id, house, 'self', now() - interval '8 days', now() - interval '8 days' from people;
delete from public.unit_members where profile_id in (select id from people);
insert into public.unit_members (unit_id, profile_id) select u.id, p.id from people as p join public.units as u on u.slug = p.unit;
insert into public.role_assignments (profile_id, role, unit_id)
select p.id, 'monitor', u.id from people as p, public.units as u where p.name = 'mon' and u.slug = 'reg305a';

create function pg_temp.person(p_name text) returns uuid language sql stable as $$ select id from people where name = p_name $$;
create function pg_temp.act_as(p_name text) returns void language plpgsql as $$
begin
  perform set_config('request.jwt.claims', json_build_object('sub', pg_temp.person(p_name), 'role', 'authenticated')::text, true);
  perform set_config('role', 'authenticated', true);
end $$;
-- "habilidades/portfólio" que quem está logado vê do dono.
create function pg_temp.sees() returns text language sql stable as $$
  select (select count(*) from public.profile_skills_of(pg_temp.person('dono')))::text || '/' ||
    (select count(*) from public.profile_portfolio_of(pg_temp.person('dono')))::text
$$;

with s as (insert into public.skills (name, category) values ('Habilidade do teste 305', 'Teste') returning id)
insert into public.profile_skills (profile_id, skill_id) select pg_temp.person('dono'), id from s;
insert into public.portfolio_items (profile_id, url_enc, kind, title, position)
values (pg_temp.person('dono'), 'v1.AAAAAAAAAAAAAAAA.CCCCCCCCCCCCCCCCCCCCCC', 'video', 'Vídeo 305', 1);

-- 1. Tabela -------------------------------------------------------------------------------------------
select ok((select relrowsecurity from pg_class where oid = 'public.profile_item_visibility'::regclass), 'RLS habilitada (R5)');
select ok(not has_table_privilege('authenticated', 'public.profile_item_visibility', 'INSERT, UPDATE, DELETE'), 'a API não grava direto');
select ok(not has_table_privilege('anon', 'public.profile_item_visibility', 'SELECT'), 'anônimo não lê');
select ok(not has_function_privilege('anon', 'public.set_profile_item_visibility(text, text)', 'EXECUTE')
  and not has_function_privilege('anon', 'public.profile_skills_of(uuid)', 'EXECUTE')
  and not has_function_privilege('anon', 'public.profile_portfolio_of(uuid)', 'EXECUTE'), 'nem chama as funções');

-- 2. Padrão: só o escopo ------------------------------------------------------------------------------
select pg_temp.act_as('dono');
select is(pg_temp.sees(), '1/1', 'a própria pessoa vê os dois');
select pg_temp.act_as('mon');
select is(pg_temp.sees(), '1/1', 'o monitor vê pelo escopo');
select pg_temp.act_as('equipe');
select is(pg_temp.sees(), '0/0', 'sem escolha, o colega de equipe não vê');
select pg_temp.act_as('casa');
select is(pg_temp.sees(), '0/0', 'nem o colega de casa');
select pg_temp.act_as('outro');
select is(pg_temp.sees(), '0/0', 'nem outro membro');

-- 3. Equipe e casa ------------------------------------------------------------------------------------
select pg_temp.act_as('dono');
select lives_ok($$ select public.set_profile_item_visibility('skills', 'team_house') $$, 'o dono abre as habilidades para equipe e casa');
select pg_temp.act_as('equipe');
select is(pg_temp.sees(), '1/0', 'o colega de equipe vê só as habilidades');
select is((select count(*)::int from public.profile_skills where profile_id = pg_temp.person('dono')), 0, 'mas não lê a tabela direto (sem listagem em massa)');
select pg_temp.act_as('casa');
select is(pg_temp.sees(), '1/0', 'o colega de casa da mesma região também');
select pg_temp.act_as('longe');
select is(pg_temp.sees(), '0/0', 'a mesma casa em outra região não vê (regra do contato)');
select pg_temp.act_as('outro');
select is(pg_temp.sees(), '0/0', 'quem não tem nada em comum não vê');
select pg_temp.act_as('wait');
select is(pg_temp.sees(), '0/0', 'quem está na espera não vê, mesmo na equipe');

-- 4. Todos os membros ---------------------------------------------------------------------------------
select pg_temp.act_as('dono');
select lives_ok($$ select public.set_profile_item_visibility('portfolio', 'members') $$, 'o dono abre o portfólio a todos');
select set_eq($$ select item, scope from public.profile_item_visibility $$, $$ values ('skills', 'team_house'), ('portfolio', 'members') $$, 'e lê as próprias escolhas');
select pg_temp.act_as('outro');
select is(pg_temp.sees(), '0/1', 'qualquer membro ativo vê o portfólio');
select is((select title from public.profile_portfolio_of(pg_temp.person('dono'))), 'Vídeo 305', 'com o título');
select is((select count(*)::int from public.portfolio_items where profile_id = pg_temp.person('dono')), 0, 'mas não lê a tabela direto');
select is_empty($$ select 1 from public.profile_item_visibility $$, 'e não lê a escolha dos outros');
select is((select count(*)::int from public.profile_portfolio_of(gen_random_uuid())), 0, 'pessoa que não existe: zero linhas, igual a sem permissão');
select pg_temp.act_as('wait');
select is(pg_temp.sees(), '0/0', 'quem está na espera não é membro');
select throws_ok($$ select public.set_profile_item_visibility('skills', 'members') $$, '42501', null, 'nem muda a própria escolha');

-- 5. Valores e escrita --------------------------------------------------------------------------------
select pg_temp.act_as('dono');
select throws_ok($$ select public.set_profile_item_visibility('contact', 'members') $$, '22023', null, 'item fora da lista');
select throws_ok($$ select public.set_profile_item_visibility('skills', 'todos') $$, '22023', null, 'público fora da lista');
select throws_ok($$ select public.set_profile_item_visibility('skills', null) $$, '22023', null, 'público nulo');
select throws_ok($$ insert into public.profile_item_visibility (profile_id, item, scope) values (pg_temp.person('dono'), 'skills', 'members') $$, '42501', null, 'sem escrita direta');
select is((public.export_own_data() -> 'item_visibility'), '[{"item": "portfolio", "scope": "members"}, {"item": "skills", "scope": "team_house"}]'::jsonb, 'a escolha vai em "Baixar meus dados"');

-- 6. Fechar vale na hora; bloqueado some ----------------------------------------------------------------
select lives_ok($$ select public.set_profile_item_visibility('skills', 'none') $$, 'o dono fecha as habilidades');
select pg_temp.act_as('equipe');
select is(pg_temp.sees(), '0/1', 'o colega deixa de ver na hora');
select pg_temp.act_as('mon');
select is(pg_temp.sees(), '1/1', 'o escopo continua vendo: a escolha só amplia');
reset role;
update public.unit_members set left_at = now(), left_reason = 'moved' where profile_id = pg_temp.person('equipe');
select pg_temp.act_as('dono');
select lives_ok($$ select public.set_profile_item_visibility('portfolio', 'team_house') $$, 'portfólio só para equipe e casa');
select pg_temp.act_as('equipe');
select is(pg_temp.sees(), '0/0', 'quem saiu da equipe deixa de ver');
select pg_temp.act_as('casa');
select is(pg_temp.sees(), '0/1', 'a casa continua vendo');
reset role;
update public.profiles set access_status = 'blocked' where id = pg_temp.person('dono');
select pg_temp.act_as('casa');
select is(pg_temp.sees(), '0/0', 'pessoa bloqueada não aparece');
reset role;
delete from public.profiles where id = pg_temp.person('dono');
select is((select count(*)::int from public.profile_item_visibility where profile_id = pg_temp.person('dono')), 0, 'a escolha some com o perfil');

select * from finish();
rollback;
