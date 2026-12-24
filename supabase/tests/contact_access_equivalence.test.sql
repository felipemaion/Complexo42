-- Equivalência do `contact_access` numa passada (#514) com a regra de `app.can_view_contact` (ADR 0010): para TODA pessoa
-- que chama (inclusive sem sessão) × todo alvo (inclusive nulo e inexistente), os três booleanos têm de ser iguais aos de
-- `can_view_contact(alvo, 'whatsapp' | 'social' | 'email')`. Nenhuma permissão muda, só o custo. A árvore e as pessoas vêm do
-- contact_visibility.test.sql, com gestores (nacional, estado, região), alguém na espera e escolhas misturadas entre os três
-- tipos. Pessoas fictícias, só nesta transação.
begin;
create extension if not exists pgtap with schema extensions;

select plan(16);

truncate public.badge_images, public.profile_badges, public.badges, public.news_reads, public.news, public.questionnaire_data_grants, public.role_assignments, public.unit_members, public.house_members, public.mission_template_items, public.mission_template_dependencies, public.mission_template_tasks, public.mission_template_spheres, public.mission_templates, public.team_task_items, public.team_task_dependencies, public.team_tasks, public.team_missions, public.unit_coverage, public.contact_requests, public.team_swap_requests, public.profile_region_overrides, public.relocation_requests, public.activity_link_checks, public.activity_response_links, public.activity_courses, public.activity_responses, public.activities, public.units, public.series_events, public.series_trail_items, public.series_trail_links, public.series_trail_videos;

-- ---------------------------------------------------------------------------------------
-- Árvore: br ─┬─ sp (SP) ─┬─ abc ─┬─ team_x
--             │           │       ├─ team_y
--             │           │       ├─ team_old (equipe ARQUIVADA)
--             │           │       └─ team_w
--             │           ├─ zl ──── team_z          (outra região)
--             │           └─ empty_r                 (região sem nada abaixo: folha, não é equipe)
--             └─ mg (MG, sem unidades abaixo)
-- Casas nacionais (ADR 0011), fora da árvore: casa-x e casa-y.
-- ---------------------------------------------------------------------------------------
create function pg_temp.add_unit(p_type text, p_parent text, p_slug text, p_state char(2) default null)
returns void language sql as $$
  insert into public.units (type_id, parent_id, slug, name, state_code, path)
  select t.id, (select u.id from public.units as u where u.slug = p_parent), p_slug, p_slug,
         p_state, p_slug::extensions.ltree
  from public.unit_types as t where t.key = p_type
$$;
select pg_temp.add_unit('national', null, 'br');
select pg_temp.add_unit('state', 'br', 'sp', 'SP');
select pg_temp.add_unit('region', 'sp', 'abc');
select pg_temp.add_unit('team', 'abc', 'team_x');
select pg_temp.add_unit('team', 'abc', 'team_y');
select pg_temp.add_unit('team', 'abc', 'team_old');
select pg_temp.add_unit('team', 'abc', 'team_w');
select pg_temp.add_unit('region', 'sp', 'zl');
select pg_temp.add_unit('team', 'zl', 'team_z');
select pg_temp.add_unit('region', 'sp', 'empty_r');
select pg_temp.add_unit('state', 'br', 'mg', 'MG');
update public.units set status = 'archived' where slug = 'team_old';
insert into public.houses (key) values ('casa-x'), ('casa-y') on conflict do nothing;

-- Ids lidos como dono do banco, antes de qualquer troca de papel (#113).
create temp table unit_ids (slug text primary key, id uuid not null unique);
insert into unit_ids select slug, id from public.units;
create function pg_temp.unit(p_slug text) returns uuid language plpgsql stable as $$
declare
  found_id uuid;
begin
  select id into found_id from unit_ids where slug = p_slug;
  if found_id is null then
    raise exception 'unidade de teste desconhecida: %', p_slug using errcode = 'no_data_found';
  end if;
  return found_id;
end;
$$;

create temp table people (name text primary key, id uuid not null unique);
insert into people values
  ('coord',  '00000000-0000-0000-0000-0000000001c0'),  -- monitor da equipe X
  ('a',      '00000000-0000-0000-0000-0000000001a0'),  -- equipe X, sem autorização
  ('b',      '00000000-0000-0000-0000-0000000001b0'),  -- equipe X, WhatsApp e e-mail para a equipe
  ('c',      '00000000-0000-0000-0000-0000000001c1'),  -- equipe Y + casa X há 8 dias, WhatsApp para equipe e casa
  ('d',      '00000000-0000-0000-0000-0000000001d0'),  -- equipe X + casa X há 8 dias
  ('e',      '00000000-0000-0000-0000-0000000001d1'),  -- equipe Z (outra região) + casa X há 8 dias, equipe e casa
  ('f',      '00000000-0000-0000-0000-0000000001d2'),  -- equipe Y + casa X aceita HOJE, equipe e casa
  ('hl',     '00000000-0000-0000-0000-0000000001d3'),  -- equipe W (mesma região) + SAIU da casa X (aceita há 8 dias), equipe e casa
  ('s1',     '00000000-0000-0000-0000-0000000001e1'),  -- só na unidade do estado, autorizou equipe e casa
  ('s2',     '00000000-0000-0000-0000-0000000001e2'),  -- só na unidade do estado
  ('r1',     '00000000-0000-0000-0000-0000000001f1'),  -- só na região, autorizou equipe e casa
  ('r2',     '00000000-0000-0000-0000-0000000001f2'),  -- só na região
  ('k1',     '00000000-0000-0000-0000-0000000001f3'),  -- região sem nada abaixo (folha), autorizou equipe
  ('k2',     '00000000-0000-0000-0000-0000000001f4'),  -- região sem nada abaixo
  ('o1',     '00000000-0000-0000-0000-0000000001f5'),  -- equipe arquivada, autorizou equipe
  ('o2',     '00000000-0000-0000-0000-0000000001f6'),  -- equipe arquivada
  ('blk',    '00000000-0000-0000-0000-0000000001b1'),  -- equipe X, bloqueado
  ('susp',   '00000000-0000-0000-0000-0000000001b8'),  -- equipe X, conta suspensa
  ('crev',   '00000000-0000-0000-0000-0000000001b9'),  -- ex-monitor da equipe X (revogado)
  ('spokes', '00000000-0000-0000-0000-0000000001b2'),  -- porta-voz da equipe X
  ('noprof', '00000000-0000-0000-0000-0000000001b3'),  -- conta sem perfil
  ('hcoord', '00000000-0000-0000-0000-0000000001b4'),  -- coordenador da casa X no ABC
  ('hrev',   '00000000-0000-0000-0000-0000000001b5'),  -- ex-coordenador da casa X no ABC (revogado)
  ('hspk',   '00000000-0000-0000-0000-0000000001b6'),  -- coordenador da casa Y no ABC (outra casa)
  ('cleft',  '00000000-0000-0000-0000-0000000001b7'),  -- saiu da casa X (aceita), sem outro vínculo
  ('j1',     '00000000-0000-0000-0000-0000000001e3'),  -- só na unidade de MG (folha), autorizou equipe e casa
  ('j2',     '00000000-0000-0000-0000-0000000001e4'),  -- só na unidade de MG
  ('rl',     '00000000-0000-0000-0000-0000000001e5'),  -- monitor da equipe X que já viu 60 pessoas na hora
  ('rl2',    '00000000-0000-0000-0000-0000000001e6'),  -- monitor da equipe X que viu 60 pessoas há 2 horas
  ('nat',    '00000000-0000-0000-0000-0000000005a1'),  -- gestor nacional
  ('spm',    '00000000-0000-0000-0000-0000000005a2'),  -- gestor do estado de SP
  ('rgm',    '00000000-0000-0000-0000-0000000005a3'),  -- gestor da região ABC
  ('wait',   '00000000-0000-0000-0000-0000000005a4');  -- na espera, na equipe X
grant select on people, unit_ids to authenticated;
create function pg_temp.person(p_name text) returns uuid language plpgsql stable as $$
declare
  found_id uuid;
begin
  select id into found_id from people where name = p_name;
  if found_id is null then
    raise exception 'pessoa de teste desconhecida: %', p_name using errcode = 'no_data_found';
  end if;
  return found_id;
end;
$$;
create function pg_temp.login(p_name text) returns void language sql as $$
  select set_config('request.jwt.claims',
    json_build_object('sub', pg_temp.person(p_name), 'role', 'authenticated')::text, true);
$$;
create function pg_temp.enc(p_tag text) returns text language sql as $$
  select 'v1.AAAAAAAAAAAAAAAA.' || rpad(p_tag, 22, 'x')
$$;

insert into auth.users (id, email) select id, name || '@exemplo.org' from people;
insert into public.municipalities (code, name, state_code) values (3304557, 'Rio de Janeiro', 'RJ')
on conflict (code) do nothing;
insert into public.profiles (id, display_name_enc, municipality_code, consent_version)
select id, pg_temp.enc('Nome' || name), 3304557, 'v1' from people where name <> 'noprof';
-- Membro de verdade exige o termo vigente aceito (is_active_member, revisão do #227): quem tem perfil aceitou o termo.
insert into public.consent_acceptances (user_id, version) select id, 'v1' from public.profiles on conflict do nothing;
update public.profiles set access_status = 'active', status = 'active';
update public.profiles set access_status = 'blocked' where id = pg_temp.person('blk');
update public.profiles set status = 'suspended' where id = pg_temp.person('susp');
insert into public.profile_contacts (profile_id, whatsapp_enc, whatsapp_hmac)
select id, pg_temp.enc('Zap' || name), encode(sha256(id::text::bytea), 'hex')
from people where name <> 'noprof';

insert into public.role_assignments (profile_id, role, unit_id) values
  (pg_temp.person('coord'), 'monitor', pg_temp.unit('team_x')),
  (pg_temp.person('rl'), 'monitor', pg_temp.unit('team_x')),
  (pg_temp.person('rl2'), 'monitor', pg_temp.unit('team_x')),
  (pg_temp.person('spokes'), 'spokesperson', pg_temp.unit('team_x'));
insert into public.role_assignments (profile_id, role, unit_id, revoked_at) values
  (pg_temp.person('crev'), 'monitor', pg_temp.unit('team_x'), now());
insert into public.role_assignments (profile_id, role, unit_id, house_key, revoked_at) values
  (pg_temp.person('hcoord'), 'house_coordinator', pg_temp.unit('abc'), 'casa-x', null),
  (pg_temp.person('hspk'), 'house_coordinator', pg_temp.unit('abc'), 'casa-y', null),
  (pg_temp.person('hrev'), 'house_coordinator', pg_temp.unit('abc'), 'casa-x', now());
insert into public.unit_members (unit_id, profile_id) values
  (pg_temp.unit('team_x'), pg_temp.person('a')),
  (pg_temp.unit('team_x'), pg_temp.person('b')),
  (pg_temp.unit('team_y'), pg_temp.person('c')),
  (pg_temp.unit('team_x'), pg_temp.person('d')),
  (pg_temp.unit('team_z'), pg_temp.person('e')),
  (pg_temp.unit('team_y'), pg_temp.person('f')),
  (pg_temp.unit('team_w'), pg_temp.person('hl')),
  (pg_temp.unit('team_x'), pg_temp.person('blk')),
  (pg_temp.unit('team_x'), pg_temp.person('susp')),
  (pg_temp.unit('sp'), pg_temp.person('s1')),
  (pg_temp.unit('sp'), pg_temp.person('s2')),
  (pg_temp.unit('abc'), pg_temp.person('r1')),
  (pg_temp.unit('abc'), pg_temp.person('r2')),
  (pg_temp.unit('empty_r'), pg_temp.person('k1')),
  (pg_temp.unit('empty_r'), pg_temp.person('k2')),
  (pg_temp.unit('team_old'), pg_temp.person('o1')),
  (pg_temp.unit('team_old'), pg_temp.person('o2')),
  (pg_temp.unit('mg'), pg_temp.person('j1')),
  (pg_temp.unit('mg'), pg_temp.person('j2'));
-- Casa: aceita há 8 dias (passou a carência de 7) ou hoje.
insert into public.house_members (profile_id, house_key, join_method, joined_at, accepted_at) values
  (pg_temp.person('c'), 'casa-x', 'self', now() - interval '8 days', now() - interval '8 days'),
  (pg_temp.person('d'), 'casa-x', 'self', now() - interval '8 days', now() - interval '8 days'),
  (pg_temp.person('e'), 'casa-x', 'self', now() - interval '8 days', now() - interval '8 days'),
  (pg_temp.person('f'), 'casa-x', 'self', now(), now());
insert into public.house_members (profile_id, house_key, join_method, accepted_at, left_at) values
  (pg_temp.person('cleft'), 'casa-x', 'self', now(), now());
insert into public.house_members (profile_id, house_key, join_method, joined_at, accepted_at, left_at) values
  (pg_temp.person('hl'), 'casa-x', 'self', now() - interval '8 days', now() - interval '8 days', now());
insert into public.contact_visibility (profile_id, kind, scope) values
  (pg_temp.person('b'), 'whatsapp', 'team'),
  (pg_temp.person('b'), 'email', 'team'),
  (pg_temp.person('c'), 'whatsapp', 'team_house'),
  (pg_temp.person('e'), 'whatsapp', 'team_house'),
  (pg_temp.person('f'), 'whatsapp', 'team_house'),
  (pg_temp.person('hl'), 'whatsapp', 'team_house'),
  (pg_temp.person('s1'), 'whatsapp', 'team_house'),
  (pg_temp.person('r1'), 'whatsapp', 'team_house'),
  (pg_temp.person('k1'), 'whatsapp', 'team'),
  (pg_temp.person('o1'), 'whatsapp', 'team'),
  (pg_temp.person('j1'), 'whatsapp', 'team_house'),
  (pg_temp.person('blk'), 'whatsapp', 'team_house');

-- ---------------------------------------------------------------------------------------
-- O que a matriz precisa além do fixture de contato
-- ---------------------------------------------------------------------------------------
update public.profiles set access_status = 'waitlisted' where id = pg_temp.person('wait');
insert into public.unit_members (unit_id, profile_id) values (pg_temp.unit('team_x'), pg_temp.person('wait'));
insert into public.role_assignments (profile_id, role, unit_id) values
  (pg_temp.person('nat'), 'manager', pg_temp.unit('br')),
  (pg_temp.person('spm'), 'manager', pg_temp.unit('sp')),
  (pg_temp.person('rgm'), 'manager', pg_temp.unit('abc'));
-- Quem olha precisa ser membro de verdade (perfil completo, termo e casa aceita): quem não tem casa ganha uma só sua,
-- que não divide com ninguém (a casa em comum continua sendo só a casa-x do fixture).
update public.profiles set profile_completed_at = now() where profile_completed_at is null;
insert into public.consent_acceptances (user_id, version) select id, app.current_consent_version() from public.profiles on conflict do nothing;
insert into public.houses (key, active) select 'propria-' || p.name, true from people as p
where not exists (select 1 from public.house_members as h where h.profile_id = p.id and h.left_at is null) and p.name <> 'noprof'
on conflict do nothing;
insert into public.house_members (profile_id, house_key, join_method, joined_at, accepted_at)
select p.id, 'propria-' || p.name, 'self', now() - interval '20 days', now() - interval '20 days' from people as p
where not exists (select 1 from public.house_members as h where h.profile_id = p.id and h.left_at is null) and p.name <> 'noprof';
-- Escolhas misturadas: cada tipo com `none`, `team` e `team_house` em pessoas diferentes.
insert into public.contact_visibility (profile_id, kind, scope) values
  (pg_temp.person('a'), 'social', 'team'),
  (pg_temp.person('d'), 'social', 'team_house'),
  (pg_temp.person('d'), 'email', 'team'),
  (pg_temp.person('c'), 'email', 'team_house'),
  (pg_temp.person('e'), 'social', 'team'),
  (pg_temp.person('hl'), 'email', 'team'),
  (pg_temp.person('f'), 'social', 'team_house'),
  (pg_temp.person('wait'), 'whatsapp', 'team')
on conflict (profile_id, kind) do update set scope = excluded.scope;

-- ---------------------------------------------------------------------------------------
-- A matriz: cada pessoa (e ninguém) olhando cada alvo (e nulo e inexistente)
-- ---------------------------------------------------------------------------------------
create temp table matriz (
  viewer text, target text,
  novo_w boolean, novo_s boolean, novo_e boolean,
  velho_w boolean, velho_s boolean, velho_e boolean
);
do $$
declare
  v record;
  t record;
  r record;
begin
  for v in select name, id from people union all select '(sem sessão)', null loop
    perform set_config('request.jwt.claims',
      case when v.id is null then '{}' else json_build_object('sub', v.id, 'role', 'authenticated')::text end, true);
    for t in select name, id from people union all select '(nulo)', null union all select '(inexistente)', '00000000-0000-0000-0000-0000000fffff'::uuid loop
      select * into r from public.contact_access(t.id);
      insert into matriz values (v.name, t.name, r.whatsapp_ok, r.social_ok, r.login_ok,
        app.can_view_contact(t.id, 'whatsapp'), app.can_view_contact(t.id, 'social'), app.can_view_contact(t.id, 'email'));
    end loop;
  end loop;
end;
$$;
create function pg_temp.cell(p_viewer text, p_target text) returns text language sql as $$
  select concat_ws(',', case when novo_w then 'whatsapp' end, case when novo_s then 'social' end, case when novo_e then 'email' end)
  from matriz where viewer = p_viewer and target = p_target
$$;

select is((select count(*)::int from matriz), (((select count(*) from people) + 1) * ((select count(*) from people) + 2))::int,
  'a matriz cobre toda pessoa (e ninguém) × todo alvo (e nulo e inexistente)');
select is((select count(*)::int from matriz where novo_w is distinct from velho_w or novo_s is distinct from velho_s or novo_e is distinct from velho_e), 0,
  'o contact_access novo dá exatamente o que can_view_contact dá, nos três tipos, em todos os pares');
-- Não comparar dois vazios: cada tipo tem pares liberados e negados, fora "a própria pessoa".
select ok((select count(*) from matriz where viewer <> target and novo_w) > 0 and (select count(*) from matriz where viewer <> target and not novo_w) > 0,
  'WhatsApp: há pares liberados e negados entre pessoas diferentes');
select ok((select count(*) from matriz where viewer <> target and novo_s) > 0 and (select count(*) from matriz where viewer <> target and not novo_s) > 0,
  'redes: há pares liberados e negados');
select ok((select count(*) from matriz where viewer <> target and novo_e) > 0 and (select count(*) from matriz where viewer <> target and not novo_e) > 0,
  'e-mail: há pares liberados e negados');
select ok((select count(*) from matriz where viewer <> target and novo_w <> novo_s) > 0, 'há pares em que os tipos divergem (a escolha é por tipo)');
-- Cada caminho da regra aparece na matriz, com o resultado esperado.
select is(pg_temp.cell('a', 'a'), 'whatsapp,social,email', 'a própria pessoa vê tudo');
select is(pg_temp.cell('coord', 'a'), 'whatsapp,social,email', 'monitor da equipe vê tudo de quem é dela');
select is(pg_temp.cell('nat', 'j1'), 'whatsapp,social,email', 'gestor nacional vê tudo (inclusive MG)');
select is(pg_temp.cell('spm', 'j1'), '', 'gestor de SP não vê quem é de MG');
select is(pg_temp.cell('hcoord', 'd'), 'whatsapp,social,email', 'coordenador da casa X no território vê quem é da casa');
select is(pg_temp.cell('d', 'c'), 'whatsapp,email', 'mesma casa há 8 dias: o que foi liberado para equipe e casa');
select is(pg_temp.cell('a', 'b'), 'whatsapp,email', 'mesma equipe: o que foi liberado para a equipe');
select is(pg_temp.cell('spokes', 'a'), '', 'porta-voz não é coordenação: nada sem autorização');
select is((select count(*)::int from matriz where viewer in ('wait', 'blk', 'susp', 'noprof', '(sem sessão)') and target not in (viewer) and (novo_w or novo_s or novo_e)), 0,
  'quem está na espera, bloqueado, suspenso, sem perfil ou sem sessão não vê contato de ninguém');
set local role authenticated;
select pg_temp.login('a');
select is((select whatsapp_ok from public.contact_access(pg_temp.person('b'))), true, 'e a função segue chamável como authenticated');
reset role;

select * from finish();
rollback;
