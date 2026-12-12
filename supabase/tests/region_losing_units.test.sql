-- As regiões que perdem área no pedido vêm no resumo de set_region_coverage, como `losing_units` (#576), na prévia e no
-- Salvar: a que tinha o município inteiro marcado e a que tinha o distrito marcado, nunca a própria região nem as
-- outras. Em MG, longe das equipes semeadas de SP. Pessoas e regiões fictícias, só nesta transação.
begin;
create extension if not exists pgtap with schema extensions;

select plan(5);

-- A cobre Contagem inteira; B, um distrito de BH; C, Betim (fica fora do pedido); T é a região editada, com Sabará.
insert into public.units (type_id, parent_id, slug, name, path)
select t.id, u.id, v.slug, v.name, v.slug::extensions.ltree
from (values ('pa576a', 'Perde A 576'), ('pa576b', 'Perde B 576'), ('pa576c', 'Fica C 576'), ('pa576t', 'Editada 576'))
       as v (slug, name)
join public.unit_types t on t.key = 'region'
join public.units u on u.state_code = 'MG';
insert into public.unit_coverage (unit_id, municipality_code, district_code)
select u.id, v.municipality, v.district
from (values ('pa576a', 3118601, null::integer),
             ('pa576b', 3106200, (select min(code) from public.districts where municipality_code = 3106200)),
             ('pa576c', 3106705, null),
             ('pa576t', 3156700, null)) as v (slug, municipality, district)
join public.units u on u.slug = v.slug;

create temp table people (name text primary key, id uuid not null unique);
insert into people values ('mgm', '00000000-0000-0000-0000-000000576401');  -- manager de MG
grant select on people to authenticated;

create function pg_temp.unit(p_slug text) returns uuid language sql stable as $$
  select id from public.units where slug = p_slug
$$;
create function pg_temp.bh_district() returns integer language sql stable as $$
  select min(code) from public.districts where municipality_code = 3106200
$$;
create function pg_temp.losing(p_summary jsonb) returns uuid[] language sql immutable as $$
  select array(select x::uuid from jsonb_array_elements_text(p_summary -> 'losing_units') as x)
$$;

insert into auth.users (id, email) select id, name || '576@exemplo.org' from people;
insert into public.profiles (id, display_name_enc, municipality_code, consent_version)
select id, 'v1.AAAAAAAAAAAAAAAA.' || rpad(name, 22, 'x'), 3106200, 'v1' from people;
update public.profiles set access_status = 'active', status = 'active' where id in (select id from people);
insert into public.consent_acceptances (user_id, version) select id, app.current_consent_version() from people;
insert into public.house_members (profile_id, house_key, join_method, joined_at, accepted_at)
select id, 'esparta', 'self', now() - interval '8 days', now() - interval '8 days' from people;
insert into public.role_assignments (profile_id, role, unit_id)
select id, 'manager', (select id from public.units where state_code = 'MG' order by path limit 1) from people;

set local role authenticated;
select set_config('request.jwt.claims', json_build_object('sub', (select id from people), 'role', 'authenticated')::text, true);

select is(
  pg_temp.losing(public.set_region_coverage(pg_temp.unit('pa576t'), array[3156700, 3118601], array[pg_temp.bh_district()], '{}', true)),
  (select array_agg(id order by id) from public.units where slug in ('pa576a', 'pa576b')),
  'prévia: perdem a região do município inteiro e a do distrito marcado, sem a própria região nem a que fica fora');
select is(
  pg_temp.losing(public.set_region_coverage(pg_temp.unit('pa576t'), array[3156700], '{}', '{}', true)),
  '{}'::uuid[],
  'pedido sem área de outra região: ninguém perde');
select is(
  pg_temp.losing(public.set_region_coverage(pg_temp.unit('pa576t'), array[3156700, 3118601], '{}', '{}', false)),
  array[pg_temp.unit('pa576a')],
  'Salvar: o resumo também traz quem perdeu área');
select is(
  pg_temp.losing(public.set_region_coverage(pg_temp.unit('pa576t'), array[3156700, 3118601], '{}', '{}', false)),
  '{}'::uuid[],
  'salvar de novo o mesmo pedido: nada muda, ninguém perde');

reset role;
select is(
  (select count(*)::integer from public.audit_log
   where event = 'region_coverage_changed' and from_unit_id = pg_temp.unit('pa576a') and to_unit_id = pg_temp.unit('pa576t')),
  1,
  'a perda continua auditada uma vez, no Salvar');

select * from finish();
rollback;
