-- Portfólio por links (#70, ADR 0007 §5): cada um escreve o próprio, até 3; lê quem vê o perfil pelo escopo.
-- Pessoas fictícias, só nesta transação.
begin;
create extension if not exists pgtap with schema extensions;

select plan(12);

create temp table people (name text primary key, id uuid not null unique);
insert into people values
  ('ana',  '00000000-0000-0000-0000-000000070001'),  -- membro
  ('bia',  '00000000-0000-0000-0000-000000070002'),  -- outro membro, sem escopo
  ('nat',  '00000000-0000-0000-0000-000000070003'),  -- manager da raiz
  ('wait', '00000000-0000-0000-0000-000000070004');  -- na espera
grant select on people to authenticated;

insert into auth.users (id, email) select id, name || '70@exemplo.org' from people;
insert into public.profiles (id, display_name_enc, municipality_code, consent_version)
select id, 'v1.AAAAAAAAAAAAAAAA.' || rpad(name, 22, 'x'), 3550308, 'v1' from people;
update public.profiles set access_status = 'active', status = 'active' where id in (select id from people where name <> 'wait');
insert into public.consent_acceptances (user_id, version) select id, app.current_consent_version() from people;
insert into public.house_members (profile_id, house_key, join_method, joined_at, accepted_at)
select id, 'esparta', 'self', now() - interval '8 days', now() - interval '8 days' from people where name <> 'wait';
insert into public.role_assignments (profile_id, role, unit_id)
select p.id, 'manager', u.id from people as p, public.units as u where p.name = 'nat' and u.parent_id is null;

create function pg_temp.person(p_name text) returns uuid language sql stable as $$ select id from people where name = p_name $$;
create function pg_temp.act_as(p_name text) returns void language plpgsql as $$
begin
  perform set_config('request.jwt.claims', json_build_object('sub', pg_temp.person(p_name), 'role', 'authenticated')::text, true);
  perform set_config('role', 'authenticated', true);
end $$;
create function pg_temp.add(p_position int, p_url text default 'v1.AAAAAAAAAAAAAAAA.CCCCCCCCCCCCCCCCCCCCCC') returns void language sql as $$
  insert into public.portfolio_items (url_enc, kind, title, position) values (p_url, 'video', 't', p_position)
$$;

select pg_temp.act_as('ana');
select lives_ok($$ select pg_temp.add(1), pg_temp.add(2), pg_temp.add(3) $$, 'adiciona 3');
select throws_ok($$ select pg_temp.add(4) $$, '23514', null, '4º item (posição 4) → negado');
select throws_ok($$ select pg_temp.add(3) $$, '23505', null, '4º item numa posição ocupada → negado');
select throws_ok($$ delete from public.portfolio_items where position = 3; select pg_temp.add(3, 'https://exemplo.org') $$, '23514', null, 'link em texto puro → negado');
select throws_ok(
  format($$ insert into public.portfolio_items (profile_id, url_enc, kind, title, position) values (%L, 'v1.AAAAAAAAAAAAAAAA.CCCCCCCCCCCCCCCCCCCCCC', 'video', 't', 3) $$, pg_temp.person('bia')),
  '42501', null, 'não cria no portfólio de outra pessoa');

select pg_temp.act_as('bia');
select is((select count(*)::int from public.portfolio_items), 0, 'membro sem escopo não lê (fora do escopo → negado)');
select results_eq($$ with d as (delete from public.portfolio_items returning 1) select count(*)::int from d $$, $$ values (0) $$, 'nem apaga');

select pg_temp.act_as('nat');
select is((select count(*)::int from public.portfolio_items), 3, 'o gestor do escopo lê');
select results_eq($$ with d as (delete from public.portfolio_items returning 1) select count(*)::int from d $$, $$ values (0) $$, 'ler não é apagar');

select pg_temp.act_as('wait');
select throws_ok($$ select pg_temp.add(1) $$, '42501', null, 'na espera não escreve');

select pg_temp.act_as('ana');
select is(jsonb_array_length(public.export_own_data() -> 'portfolio_items'), 3, 'sai em "Baixar meus dados"');

reset role;
delete from auth.users where id = pg_temp.person('ana');
select is((select count(*)::int from public.portfolio_items), 0, 'excluir a conta apaga');

select * from finish();
rollback;
