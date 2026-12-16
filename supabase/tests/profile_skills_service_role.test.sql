-- #74: o seed local grava habilidades como service_role, e o gatilho do limite roda com esse papel.
begin;
select plan(2);

insert into auth.users (id, email) values ('00000000-0000-4000-8000-000000000074', 'seed-74@example.com');
insert into public.profiles (id, display_name_enc, municipality_code)
values ('00000000-0000-4000-8000-000000000074', 'v1.AAAAAAAAAAAAAAAA.BBBBBBBBBBBBBBBBBBBBBB', 3550308)
on conflict (id) do update set municipality_code = excluded.municipality_code;

set local role service_role;

select lives_ok(
  $$insert into public.profile_skills (profile_id, skill_id)
    select '00000000-0000-4000-8000-000000000074', id from public.skills order by name limit 10$$,
  'service_role grava habilidades'
);
select throws_ok(
  $$insert into public.profile_skills (profile_id, skill_id)
    select '00000000-0000-4000-8000-000000000074', id from public.skills order by name offset 10 limit 1$$,
  'C7701', null, 'o limite de 10 vale também para service_role'
);

select * from finish();
rollback;
