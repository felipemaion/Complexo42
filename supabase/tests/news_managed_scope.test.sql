-- Lista de gestão das novidades recortada no banco (#685): o recorte entra antes do limite, e não depois.
-- Pessoas e unidades fictícias, só dentro desta transação.
begin;
create extension if not exists pgtap with schema extensions;

select plan(12);

create temp table people (name text primary key, id uuid not null unique, email text not null);
insert into people values
  ('reg', '00000000-0000-0000-0000-0000000685c1', 'reg685@exemplo.org'), -- gestor da A
  ('lid', '00000000-0000-0000-0000-0000000685c2', 'lid685@exemplo.org'); -- líder da casa-n na A
insert into auth.users (id, email) select id, email from people;
create function pg_temp.person(p_name text) returns uuid language sql stable as $$ select id from people where name = p_name $$;
create function pg_temp.login(p_name text) returns void language sql as $$
  select set_config('request.jwt.claims', json_build_object('sub', pg_temp.person(p_name), 'role', 'authenticated')::text, true);
$$;
create function pg_temp.root() returns uuid language sql stable as $$ select id from public.units where parent_id is null $$;
create function pg_temp.ua() returns uuid language sql immutable as $$ select '00000000-0000-0000-0000-00000685e002'::uuid $$;
create function pg_temp.ub() returns uuid language sql immutable as $$ select '00000000-0000-0000-0000-00000685e003'::uuid $$;
create function pg_temp.ua1() returns uuid language sql immutable as $$ select '00000000-0000-0000-0000-00000685e004'::uuid $$;
grant select on people to authenticated;

insert into public.profiles (id, display_name_enc, municipality_code, consent_version)
select id, 'v1.AAAAAAAAAAAAAAAA.BBBBBBBBBBBBBBBBBBBBBB', 3550308, 'v1' from people;
insert into public.consent_acceptances (user_id, version) select id, app.current_consent_version() from public.profiles on conflict do nothing;
update public.profiles set access_status = 'active', status = 'active' where id in (select id from people);
insert into public.houses (key, active) values ('casa-n', true) on conflict do nothing;
insert into public.house_members (profile_id, house_key, join_method, accepted_at) select id, 'casa-n', 'self', now() from people;

insert into public.unit_types (key, label, level) values ('ntest', 'Tipo teste', 9) on conflict do nothing;
insert into public.unit_types (key, label, level) values ('ntest2', 'Tipo teste abaixo', 10) on conflict do nothing;
insert into public.units (id, type_id, parent_id, slug, name, path)
select pg_temp.ua(), t.id, pg_temp.root(), 'n685a', 'Filha A', 'x' from public.unit_types as t where t.key = 'ntest';
insert into public.units (id, type_id, parent_id, slug, name, path)
select pg_temp.ub(), t.id, pg_temp.root(), 'n685b', 'Filha B', 'x' from public.unit_types as t where t.key = 'ntest';
insert into public.units (id, type_id, parent_id, slug, name, path)
select pg_temp.ua1(), t.id, pg_temp.ua(), 'n685a1', 'Neta A1', 'x' from public.unit_types as t where t.key = 'ntest2';
delete from public.unit_members where profile_id in (select id from people);
insert into public.unit_members (profile_id, unit_id) select id, pg_temp.ua() from people;
insert into public.role_assignments (profile_id, role, unit_id) values (pg_temp.person('reg'), 'manager', pg_temp.ua());
insert into public.role_assignments (profile_id, role, unit_id, house_key)
values (pg_temp.person('lid'), 'house_coordinator', pg_temp.ua(), 'casa-n');

-- 60 novidades recentes na A empurram para fora das 50 a mais antiga, que é da A1 (abaixo da A).
insert into public.news (unit_id, title, body, published_at, expires_at)
select pg_temp.ua(), format('Recente %s', i), 'Texto.', now() - make_interval(mins => i), now() + interval '10 days'
from generate_series(1, 60) as i;
insert into public.news (unit_id, title, body, published_at, expires_at)
values (pg_temp.ua1(), 'Antiga da A1', 'Texto.', now() - interval '5 hours', now() + interval '10 days');
insert into public.news (unit_id, house_key, title, body, published_at, expires_at)
values (pg_temp.ua(), 'casa-n', 'Da casa-n', 'Texto.', now() - interval '6 hours', now() + interval '10 days');
insert into public.news (unit_id, title, body, published_at, expires_at)
values (pg_temp.ub(), 'Da B', 'Texto.', now() - interval '1 minute', now() + interval '10 days');

-- ---------------------------------------------------------------------------------------
-- Forma e privilégios
-- ---------------------------------------------------------------------------------------
select has_function('public', 'list_managed_news', array['uuid', 'text'], 'list_managed_news recebe a unidade e a casa');
select ok(not has_function_privilege('anon', 'public.list_managed_news(uuid, text)', 'execute'), 'anon não lista');
select ok(has_function_privilege('authenticated', 'public.list_managed_news(uuid, text)', 'execute'), 'quem está logado lista');

-- ---------------------------------------------------------------------------------------
-- O recorte antes do limite
-- ---------------------------------------------------------------------------------------
set local role authenticated;
select pg_temp.login('reg');
select is((select count(*)::int from public.list_managed_news()), 51, 'sem recorte: 50 e mais uma, para a tela avisar que há mais');
select ok(not exists (select 1 from public.list_managed_news() where title = 'Antiga da A1'), 'sem recorte, a antiga fica de fora das 51');
select is((select array_agg(title) from public.list_managed_news(pg_temp.ua1())), array['Antiga da A1'],
  'recortada pela A1, a antiga aparece: o recorte entra antes do limite');
select is((select count(*)::int from public.list_managed_news(pg_temp.ua())), 51, 'recortada pela A: a A e as de baixo, ainda no limite');
select is((select array_agg(title) from public.list_managed_news(pg_temp.ua(), 'casa-n')), array['Da casa-n'],
  'recortada pela casa na unidade: só a da casa');
select is((select count(*)::int from public.list_managed_news(pg_temp.ub())), 0,
  'o recorte só estreita: pedir a B, que não gere, não mostra a B');
select is((select count(*)::int from public.list_managed_news('00000000-0000-0000-0000-0000000000ff'::uuid)), 0,
  'unidade inexistente: nada');

select pg_temp.login('lid');
select is((select array_agg(title) from public.list_managed_news(pg_temp.ua(), 'casa-n')), array['Da casa-n'],
  'o líder vê a da própria casa no recorte da casa');
select is((select array_agg(title) from public.list_managed_news(pg_temp.ua())), array['Da casa-n'],
  'e no recorte da unidade continua vendo só o que pode arquivar');

select * from finish();
rollback;
