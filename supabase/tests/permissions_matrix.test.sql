-- Matriz de permissões (ADR 0002, regra 4; AGENTS.md R16).
-- Parte 1: papel × alvo dentro/fora do escopo × operação, chamando as funções `app.can_*`
--          com o JWT de cada pessoa.
-- Parte 2: as mesmas regras vistas pelas tabelas, com o papel `authenticated` e a RLS ativa.
-- Todo PR que toca permissão acrescenta linhas aqui, com pelo menos um caso negado.
-- Árvore e pessoas fictícias, só dentro desta transação.
begin;
create extension if not exists pgtap with schema extensions;

truncate public.badge_images, public.profile_badges, public.badges, public.news_reads, public.news, public.questionnaire_data_grants, public.role_assignments, public.unit_members, public.house_members, public.mission_template_items, public.mission_template_dependencies, public.mission_template_tasks, public.mission_template_spheres, public.mission_templates, public.team_task_items, public.team_task_dependencies, public.team_tasks, public.team_missions, public.unit_coverage, public.contact_requests, public.team_swap_requests, public.profile_region_overrides, public.relocation_requests, public.activity_link_checks, public.activity_response_links, public.activity_courses, public.activity_responses, public.activities, public.units, public.series_events, public.series_trail_items, public.series_trail_links, public.series_trail_videos;

-- ---------------------------------------------------------------------------------------
-- Árvore
--   br ─┬─ sp (SP) ─┬─ abc ─┬─ team_a
--       │           │       └─ team_b
--       │           └─ zl ──── team_c
--       └─ mg (MG) ──── central ──── team_m
-- Casas nacionais (ADR 0011), fora da árvore: casa-t1, casa-t2 e casa-off (inativa).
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
select pg_temp.add_unit('state', 'br', 'mg', 'MG');
select pg_temp.add_unit('region', 'sp', 'abc');
select pg_temp.add_unit('region', 'sp', 'zl');
select pg_temp.add_unit('region', 'mg', 'central');
select pg_temp.add_unit('team', 'abc', 'team_a');
select pg_temp.add_unit('team', 'abc', 'team_b');
select pg_temp.add_unit('team', 'zl', 'team_c');
select pg_temp.add_unit('team', 'central', 'team_m');

insert into public.houses (key, active) values
  ('casa-t1', true), ('casa-t2', true), ('casa-off', false)
on conflict (key) do update set active = excluded.active;

-- Ids das unidades lidos aqui, como dono do banco, ANTES de qualquer troca de papel (#113).
-- Depois de `set local role authenticated`, uma consulta a `public.units` passa pela RLS: a
-- unidade fora do escopo viria nula e o teste negaria o acesso pelo motivo errado. O helper
-- lê só desta tabela e falha (P0002) com nome desconhecido, em vez de devolver nulo.
create temp table unit_ids (slug text primary key, id uuid not null unique);
insert into unit_ids select slug, id from public.units;
grant select on unit_ids to authenticated;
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

-- ---------------------------------------------------------------------------------------
-- Pessoas (ids fictícios em auth.users)
-- ---------------------------------------------------------------------------------------
create temp table people (name text primary key, id uuid not null unique);
insert into people values
  ('nat_mgr',     '00000000-0000-0000-0000-000000000001'),  -- manager na raiz
  ('sp_mgr',      '00000000-0000-0000-0000-000000000002'),  -- manager em SP
  ('mg_mgr',      '00000000-0000-0000-0000-000000000003'),  -- manager em MG
  ('abc_mgr',     '00000000-0000-0000-0000-000000000004'),  -- coordenação regional do ABC
  ('team_a_mon',  '00000000-0000-0000-0000-000000000005'),  -- coordenador da equipe A
  ('house_mon',   '00000000-0000-0000-0000-000000000006'),  -- coordenador da casa 1 no ABC (regional)
  ('tech',        '00000000-0000-0000-0000-000000000007'),  -- admin técnico
  ('spokes_a',    '00000000-0000-0000-0000-000000000008'),  -- porta-voz apoiado pela equipe A
  ('revoked_mgr', '00000000-0000-0000-0000-000000000009'),  -- ex-manager de MG (revogado)
  ('outsider',    '00000000-0000-0000-0000-00000000000a'),  -- logado, sem papel nem vínculo
  ('atenas_ok',   '00000000-0000-0000-0000-0000000005a6'),  -- só a casa que cumpre o porta-voz (#526), sem equipe
  ('stu_a',       '00000000-0000-0000-0000-000000000010'),  -- membro da equipe A
  ('stu_b',       '00000000-0000-0000-0000-000000000011'),  -- membro da equipe B
  ('stu_c',       '00000000-0000-0000-0000-000000000012'),  -- membro da equipe C (outra região)
  ('stu_m',       '00000000-0000-0000-0000-000000000013'),  -- membro da equipe de MG
  ('stu_sp',      '00000000-0000-0000-0000-000000000014'),  -- só na unidade de SP
  ('stu_h',       '00000000-0000-0000-0000-000000000015'),  -- casa 1 (aceita hoje), sem território
  ('stu_moved',   '00000000-0000-0000-0000-000000000016'),  -- saiu da equipe A, foi para MG
  ('stu_gone',    '00000000-0000-0000-0000-000000000017'),  -- saiu da equipe A, sem vínculo
  ('stu_wait',    '00000000-0000-0000-0000-000000000018'),  -- na equipe A, em lista de espera
  ('stu_blocked', '00000000-0000-0000-0000-000000000019'),  -- na equipe A, bloqueado
  ('mon_wait',    '00000000-0000-0000-0000-00000000001a'),  -- monitor de SP, mas na espera
  ('mon_susp',    '00000000-0000-0000-0000-00000000001b'),  -- monitor da equipe B, suspenso
  ('stu_pend',    '00000000-0000-0000-0000-00000000001c'),  -- na equipe A, ainda pendente
  ('stu_susp',    '00000000-0000-0000-0000-00000000001d'),  -- na equipe A, conta suspensa
  ('tech_wait',   '00000000-0000-0000-0000-00000000001e'),  -- admin técnico, mas na espera
  ('nat_mon',     '00000000-0000-0000-0000-00000000001f'),  -- monitor na raiz (monitor nunca concede)
  ('tech_rev',    '00000000-0000-0000-0000-000000000020'),  -- ex-admin técnico (revogado)
  ('wait_moved',  '00000000-0000-0000-0000-000000000021'),  -- na espera; saiu da equipe A, foi para MG
  -- Casas (ADR 0011): vínculo de casa nacional (`house_members`); sem aceite, não conta
  ('stu_ah',      '00000000-0000-0000-0000-000000000022'),  -- equipe A + casa 1 (aceita)
  ('stu_ah2',     '00000000-0000-0000-0000-000000000023'),  -- equipe A + casa 2 (aceita)
  ('stu_bh',      '00000000-0000-0000-0000-000000000024'),  -- equipe B + casa 1 (aceita)
  ('stu_hpend',   '00000000-0000-0000-0000-000000000025'),  -- equipe A + casa 1 SEM aceite
  ('stu_hleft',   '00000000-0000-0000-0000-000000000026'),  -- equipe C; saiu da casa 1
  ('stu_mh',      '00000000-0000-0000-0000-000000000027'),  -- equipe de MG + casa 1 (outro estado)
  ('house2_mon',  '00000000-0000-0000-0000-000000000028'),  -- coordenador da casa 2 no ABC
  ('wait_hpend',  '00000000-0000-0000-0000-000000000029'),  -- na espera; equipe de MG + casa 1 sem aceite
  ('wait_honly',  '00000000-0000-0000-0000-00000000002a'),  -- na espera; só casa 1 sem aceite
  ('house_sp',    '00000000-0000-0000-0000-00000000002b'),  -- coordenador da casa 1 em SP (estadual)
  ('house_nat',   '00000000-0000-0000-0000-00000000002c'),  -- coordenador da casa 1 na raiz (nacional)
  ('house_mg',    '00000000-0000-0000-0000-00000000002d'),  -- coordenador da casa 1 em MG
  ('house_rev',   '00000000-0000-0000-0000-00000000002e'),  -- ex-coordenador da casa 1 na raiz (revogado)
  ('house_wait',  '00000000-0000-0000-0000-00000000002f'),  -- coordenador da casa 1 na raiz, mas na espera
  ('stu_ch',      '00000000-0000-0000-0000-000000000030'),  -- equipe C (outra região de SP) + casa 1
  ('stu_hsusp',   '00000000-0000-0000-0000-000000000031'),  -- equipe A + casa 1, conta suspensa
  ('stu_hwait',   '00000000-0000-0000-0000-000000000032'),  -- equipe A + casa 1, na espera
  ('stu_hmoved',  '00000000-0000-0000-0000-000000000033'),  -- saiu da equipe A, foi para MG; casa 1
  ('root_mgr2',   '00000000-0000-0000-0000-000000000034'),  -- vira manager da raiz no fim (revogação, M1)
  ('gone_granter','00000000-0000-0000-0000-000000000035');  -- concede um coordenador nacional e exclui a conta

insert into auth.users (id) select id from people;

-- Perfis (#10). Todos num município de teste sem unidade de estado, para o trigger de entrada
-- no estado não criar vínculos além dos desta matriz. Só `active` aparece para terceiros.
insert into public.profiles (id, display_name_enc, municipality_code, consent_version)
select id, 'v1.AAAAAAAAAAAAAAAA.BBBBBBBBBBBBBBBBBBBBBB', 3304557, 'v1' from people;
update public.profiles set access_status = 'active', status = 'active'
where id not in ('00000000-0000-0000-0000-00000000001c');
update public.profiles set access_status = 'waitlisted'
where id in ('00000000-0000-0000-0000-000000000018', '00000000-0000-0000-0000-00000000001a',
             '00000000-0000-0000-0000-00000000001e');
update public.profiles set access_status = 'waitlisted'
where id in (select id from people
             where name in ('wait_moved', 'wait_hpend', 'wait_honly', 'house_wait', 'stu_hwait'));
update public.profiles set access_status = 'blocked'
where id = '00000000-0000-0000-0000-000000000019';
update public.profiles set status = 'suspended'
where id in ('00000000-0000-0000-0000-00000000001b', '00000000-0000-0000-0000-00000000001d',
             '00000000-0000-0000-0000-000000000031');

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

insert into public.role_assignments (profile_id, role, unit_id) values
  (pg_temp.person('nat_mgr'), 'manager', pg_temp.unit('br')),
  (pg_temp.person('sp_mgr'), 'manager', pg_temp.unit('sp')),
  (pg_temp.person('mg_mgr'), 'manager', pg_temp.unit('mg')),
  (pg_temp.person('abc_mgr'), 'manager', pg_temp.unit('abc')),
  (pg_temp.person('team_a_mon'), 'monitor', pg_temp.unit('team_a')),
  (pg_temp.person('tech'), 'tech_admin', pg_temp.unit('br')),
  (pg_temp.person('spokes_a'), 'spokesperson', pg_temp.unit('team_a')),
  (pg_temp.person('mon_wait'), 'monitor', pg_temp.unit('sp')),
  (pg_temp.person('mon_susp'), 'monitor', pg_temp.unit('team_b')),
  (pg_temp.person('tech_wait'), 'tech_admin', pg_temp.unit('br')),
  (pg_temp.person('nat_mon'), 'monitor', pg_temp.unit('br'));
-- Papel concedido por quem hoje está na espera (para o caso "revoga o que concedeu").
insert into public.role_assignments (profile_id, role, unit_id, granted_by) values
  (pg_temp.person('stu_m'), 'spokesperson', pg_temp.unit('team_m'), pg_temp.person('tech_wait'));
insert into public.role_assignments (profile_id, role, unit_id, revoked_at) values
  (pg_temp.person('revoked_mgr'), 'manager', pg_temp.unit('mg'), now()),
  (pg_temp.person('tech_rev'), 'tech_admin', pg_temp.unit('br'), now());
-- Coordenadores de casa (ADR 0011): casa + território, em vários níveis.
insert into public.role_assignments (profile_id, role, unit_id, house_key, revoked_at) values
  (pg_temp.person('house_mon'), 'house_coordinator', pg_temp.unit('abc'), 'casa-t1', null),
  (pg_temp.person('house2_mon'), 'house_coordinator', pg_temp.unit('abc'), 'casa-t2', null),
  (pg_temp.person('house_sp'), 'house_coordinator', pg_temp.unit('sp'), 'casa-t1', null),
  (pg_temp.person('house_nat'), 'house_coordinator', pg_temp.unit('br'), 'casa-t1', null),
  (pg_temp.person('house_mg'), 'house_coordinator', pg_temp.unit('mg'), 'casa-t1', null),
  (pg_temp.person('house_wait'), 'house_coordinator', pg_temp.unit('br'), 'casa-t1', null),
  (pg_temp.person('house_rev'), 'house_coordinator', pg_temp.unit('br'), 'casa-t1', now());

insert into public.unit_members (unit_id, profile_id, left_at) values
  (pg_temp.unit('team_a'), pg_temp.person('stu_a'), null),
  (pg_temp.unit('team_b'), pg_temp.person('stu_b'), null),
  (pg_temp.unit('team_c'), pg_temp.person('stu_c'), null),
  (pg_temp.unit('team_m'), pg_temp.person('stu_m'), null),
  (pg_temp.unit('sp'), pg_temp.person('stu_sp'), null),
  (pg_temp.unit('team_a'), pg_temp.person('stu_moved'), now()),
  (pg_temp.unit('team_m'), pg_temp.person('stu_moved'), null),
  (pg_temp.unit('team_a'), pg_temp.person('stu_gone'), now()),
  (pg_temp.unit('team_a'), pg_temp.person('stu_wait'), null),
  (pg_temp.unit('team_a'), pg_temp.person('stu_blocked'), null),
  (pg_temp.unit('team_a'), pg_temp.person('stu_pend'), null),
  (pg_temp.unit('team_a'), pg_temp.person('stu_susp'), null),
  (pg_temp.unit('team_a'), pg_temp.person('wait_moved'), now()),
  (pg_temp.unit('team_m'), pg_temp.person('wait_moved'), null),
  (pg_temp.unit('team_a'), pg_temp.person('stu_ah'), null),
  (pg_temp.unit('team_a'), pg_temp.person('stu_ah2'), null),
  (pg_temp.unit('team_b'), pg_temp.person('stu_bh'), null),
  (pg_temp.unit('team_a'), pg_temp.person('stu_hpend'), null),
  (pg_temp.unit('team_c'), pg_temp.person('stu_hleft'), null),
  (pg_temp.unit('team_m'), pg_temp.person('stu_mh'), null),
  (pg_temp.unit('team_m'), pg_temp.person('wait_hpend'), null),
  (pg_temp.unit('team_c'), pg_temp.person('stu_ch'), null),
  (pg_temp.unit('team_a'), pg_temp.person('stu_hsusp'), null),
  (pg_temp.unit('team_a'), pg_temp.person('stu_hwait'), null),
  (pg_temp.unit('team_a'), pg_temp.person('stu_hmoved'), now()),
  (pg_temp.unit('team_m'), pg_temp.person('stu_hmoved'), null);

-- Vínculos de casa (ADR 0011): nacionais, sem região; sem `accepted_at`, não contam.
insert into public.house_members (profile_id, house_key, join_method, accepted_at, left_at) values
  (pg_temp.person('stu_h'), 'casa-t1', 'self', now(), null),
  (pg_temp.person('stu_ah2'), 'casa-t2', 'self', now(), null),
  (pg_temp.person('stu_bh'), 'casa-t1', 'self', now(), null),
  (pg_temp.person('stu_hpend'), 'casa-t1', 'self', null, null),
  (pg_temp.person('stu_hleft'), 'casa-t1', 'self', now(), now()),
  (pg_temp.person('stu_mh'), 'casa-t1', 'self', now(), null),
  (pg_temp.person('stu_ch'), 'casa-t1', 'self', now(), null),
  (pg_temp.person('stu_hsusp'), 'casa-t1', 'self', now(), null),
  (pg_temp.person('stu_hwait'), 'casa-t1', 'self', now(), null),
  (pg_temp.person('stu_hmoved'), 'casa-t1', 'self', now(), null),
  (pg_temp.person('wait_hpend'), 'casa-t1', 'self', null, null),
  (pg_temp.person('wait_honly'), 'casa-t1', 'self', null, null);
insert into public.house_members (profile_id, house_key, join_method, accepted_at, consent_version)
values (pg_temp.person('stu_ah'), 'casa-t1', 'questionnaire', now(), 'termo-exemplo-1');
-- O porta-voz só se concede a quem é da casa que cumpre o papel (#526): a matriz concede a esta pessoa.
insert into public.house_members (profile_id, house_key, join_method, accepted_at)
values (pg_temp.person('atenas_ok'), 'atenas', 'self', now());
-- Contato entre colegas de casa (#119): só depois de 7 dias de casa aceita pelos dois.
update public.house_members set joined_at = now() - interval '8 days', accepted_at = now() - interval '8 days'
where profile_id in (pg_temp.person('stu_ah'), pg_temp.person('stu_bh'), pg_temp.person('stu_ah2'));
-- Histórico: stu_bh já foi da casa 2 (aceita e encerrada antes de entrar na casa 1).
insert into public.house_members (profile_id, house_key, join_method, joined_at, accepted_at, left_at)
values (pg_temp.person('stu_bh'), 'casa-t2', 'self', now() - interval '20 days',
        now() - interval '20 days', now() - interval '10 days');

-- A casa aberta de cada pessoa, lida como dono (a RLS esconderia a de terceiros).
create temp table house_of (name text primary key, house_key text not null);
insert into house_of
select p.name, h.house_key from people as p
join public.house_members as h on h.profile_id = p.id and h.left_at is null;
grant select on house_of to authenticated;

-- Eventos de casa (#132), gravados como dono: o aceite de casa (alvo = ator = a pessoa) e o
-- aceite do termo (sem alvo).
insert into public.audit_log (actor_id, event, target_id, reason, house_key)
select pg_temp.person(v.n), 'house_accepted', pg_temp.person(v.n), 'self', v.h
from (values ('stu_ah', 'casa-t1'), ('stu_ah2', 'casa-t2'), ('stu_bh', 'casa-t1'),
             ('stu_ch', 'casa-t1'), ('stu_hleft', 'casa-t1')) as v (n, h);
insert into public.audit_log (actor_id, event, term_version)
values (pg_temp.person('stu_ah'), 'questionnaire_consented', 'termo-exemplo-1'),
       (pg_temp.person('stu_bh'), 'questionnaire_consented', 'termo-exemplo-1');

-- Contatos fictícios (formato válido; o banco não decifra nada).
insert into public.profile_contacts (profile_id, whatsapp_enc, whatsapp_hmac)
select id, 'v1.AAAAAAAAAAAAAAAA.CCCCCCCCCCCCCCCCCCCCCC', encode(sha256(id::text::bytea), 'hex')
from people where name in ('stu_a', 'stu_b', 'stu_wait', 'stu_susp', 'team_a_mon',
                           'stu_ah', 'stu_bh', 'stu_ah2', 'stu_hpend');

-- Formação e atividade (#304): quem tem a linha é stu_a e stu_b (ativos), stu_wait (na espera) e os da
-- casa: stu_ah e stu_bh (casa 1, equipes A e B) e stu_ah2 (casa 2, equipe A).
insert into public.profile_background (profile_id, education_level_enc, occupation_enc)
select id, 'v1.AAAAAAAAAAAAAAAA.CCCCCCCCCCCCCCCCCCCCCC', 'v1.AAAAAAAAAAAAAAAA.DDDDDDDDDDDDDDDDDDDDDD'
from people where name in ('stu_a', 'stu_b', 'stu_wait', 'stu_ah', 'stu_bh', 'stu_ah2');

-- Foto do perfil (#308): stu_a, stu_ah e stu_bh (ativos) e stu_wait (na espera) têm miniatura.
insert into public.profile_photos (profile_id, photo_enc)
select id, 'v1.AAAAAAAAAAAAAAAA.EEEEEEEEEEEEEEEEEEEEEE'
from people where name in ('stu_a', 'stu_ah', 'stu_bh', 'stu_wait');

-- Quem vê o contato (#119, ADR 0010): a escolha de cada pessoa, contato por contato. Sem linha
-- é `none` (stu_a e os demais).
insert into public.contact_visibility (profile_id, kind, scope)
select pg_temp.person(v.name), v.kind, v.scope
from (values
  ('stu_ah', 'whatsapp', 'team'), ('stu_ah', 'social', 'team_house'), ('stu_ah', 'email', 'none'),
  ('stu_bh', 'whatsapp', 'team_house'), ('stu_bh', 'email', 'team_house'),
  ('stu_hpend', 'whatsapp', 'team_house'),
  ('stu_moved', 'whatsapp', 'team'), ('stu_gone', 'whatsapp', 'team_house'),
  ('stu_hleft', 'whatsapp', 'team_house'),
  ('stu_wait', 'whatsapp', 'team_house'), ('stu_susp', 'whatsapp', 'team_house'),
  ('stu_blocked', 'whatsapp', 'team_house'), ('stu_pend', 'whatsapp', 'team_house')
) as v (name, kind, scope);

-- ---------------------------------------------------------------------------------------
-- Parte 1: matriz das funções
--   profile → app.can_view_profile
--   contact / contact_social / contact_email → app.can_view_contact(alvo, whatsapp/social/email)
--   manage  → app.can_manage_unit    unit    → app.can_view_unit
--   edit    → app.can_edit_profile (criar/editar perfil e contato)
--   import  → app.can_import_allowlist   decide → app.can_decide_access (fila de espera)
--   block / unblock → app.can_block_member / app.can_unblock_member (quem já entrou)
--   quest_data → app.can_read_questionnaire_data (totem e pedidos de análise, ADR 0014)
--   team_see / team_run → app.can_see_team_work / app.can_run_team (missões de equipe, ADR 0019)
--   audit_import / audit_decision → app.can_read_audit (importação / decisão sobre o alvo)
--   audit_cycle → app.can_read_audit (eventos de ciclo, #607)
--   grant_<papel>     → app.can_grant_role('<papel>', unidade, outsider)
--   selfgrant_<papel> → app.can_grant_role('<papel>', unidade, o próprio ator)
--   revoke     → app.can_revoke_role(unidade, concedido por outra pessoa: outsider)
--   revoke_own → app.can_revoke_role(unidade, concedido pelo próprio ator)
-- ---------------------------------------------------------------------------------------
create temp table matrix (
  ord int generated always as identity,
  actor text, action text, target text, expected boolean
);
insert into matrix (actor, action, target, expected) values
  -- Gestor nacional: tudo, mas não concede no próprio nível nem tech_admin
  ('nat_mgr', 'profile', 'stu_a', true),
  ('nat_mgr', 'profile', 'stu_m', true),
  ('nat_mgr', 'contact', 'stu_c', true),
  ('nat_mgr', 'manage', 'br', true),
  ('nat_mgr', 'manage', 'team_m', true),
  ('nat_mgr', 'grant_manager', 'sp', true),
  ('nat_mgr', 'grant_monitor', 'team_a', true),
  ('nat_mgr', 'grant_manager', 'br', false),
  ('nat_mgr', 'grant_tech_admin', 'br', false),
  ('nat_mgr', 'grant_tech_admin', 'sp', false),
  ('nat_mgr', 'selfgrant_monitor', 'team_a', false),
  -- Gestor de SP: SP inteiro; MG não
  ('sp_mgr', 'profile', 'stu_a', true),
  ('sp_mgr', 'profile', 'stu_c', true),
  ('sp_mgr', 'profile', 'stu_sp', true),
  ('sp_mgr', 'contact', 'stu_a', true),
  ('sp_mgr', 'profile', 'stu_m', false),
  ('sp_mgr', 'contact', 'stu_m', false),
  ('sp_mgr', 'profile', 'stu_moved', false),
  ('sp_mgr', 'manage', 'sp', true),
  ('sp_mgr', 'manage', 'team_a', true),
  ('sp_mgr', 'manage', 'mg', false),
  ('sp_mgr', 'manage', 'team_m', false),
  ('sp_mgr', 'unit', 'br', true),
  ('sp_mgr', 'unit', 'mg', false),
  ('sp_mgr', 'grant_manager', 'abc', true),
  ('sp_mgr', 'grant_monitor', 'team_c', true),
  ('sp_mgr', 'grant_monitor', 'sp', false),
  ('sp_mgr', 'grant_manager', 'br', false),
  ('sp_mgr', 'grant_monitor', 'team_m', false),
  ('sp_mgr', 'selfgrant_manager', 'abc', false),
  -- Gestor de MG: MG inteiro; SP não
  ('mg_mgr', 'profile', 'stu_m', true),
  ('mg_mgr', 'profile', 'stu_moved', true),
  ('mg_mgr', 'profile', 'stu_a', false),
  ('mg_mgr', 'profile', 'stu_sp', false),
  ('mg_mgr', 'manage', 'sp', false),
  -- Coordenação regional do ABC: a região; outra região e o estado não
  ('abc_mgr', 'profile', 'stu_a', true),
  ('abc_mgr', 'profile', 'stu_b', true),
  ('abc_mgr', 'profile', 'stu_h', false),
  ('abc_mgr', 'contact', 'stu_b', true),
  ('abc_mgr', 'profile', 'stu_c', false),
  ('abc_mgr', 'contact', 'stu_c', false),
  ('abc_mgr', 'profile', 'stu_sp', false),
  ('abc_mgr', 'profile', 'stu_m', false),
  ('abc_mgr', 'manage', 'abc', true),
  ('abc_mgr', 'manage', 'team_b', true),
  ('abc_mgr', 'manage', 'zl', false),
  ('abc_mgr', 'manage', 'team_c', false),
  ('abc_mgr', 'manage', 'sp', false),
  ('abc_mgr', 'unit', 'sp', true),
  ('abc_mgr', 'unit', 'zl', false),
  ('abc_mgr', 'grant_monitor', 'team_a', true),
  ('abc_mgr', 'grant_spokesperson', 'team_a', false),  -- #526: um porta-voz por equipe, e a equipe A já tem
  ('abc_mgr', 'grant_spokesperson', 'team_b', true),
  ('abc_mgr', 'grant_monitor', 'abc', false),
  ('abc_mgr', 'grant_manager', 'zl', false),
  ('abc_mgr', 'grant_manager', 'sp', false),
  ('abc_mgr', 'selfgrant_monitor', 'team_a', false),
  -- Coordenador da equipe A: a equipe A; a equipe B não; monitor nunca concede
  ('team_a_mon', 'profile', 'stu_a', true),
  ('team_a_mon', 'contact', 'stu_a', true),
  ('team_a_mon', 'profile', 'stu_b', false),
  ('team_a_mon', 'contact', 'stu_b', false),
  ('team_a_mon', 'profile', 'stu_h', false),
  ('team_a_mon', 'profile', 'stu_c', false),
  ('team_a_mon', 'profile', 'stu_moved', false),
  ('team_a_mon', 'manage', 'team_a', true),
  ('team_a_mon', 'manage', 'team_b', false),
  ('team_a_mon', 'manage', 'abc', false),
  ('team_a_mon', 'unit', 'team_a', true),
  ('team_a_mon', 'unit', 'abc', true),
  ('team_a_mon', 'unit', 'team_b', false),
  ('team_a_mon', 'grant_monitor', 'team_a', false),
  ('team_a_mon', 'grant_monitor', 'team_b', false),
  ('team_a_mon', 'grant_spokesperson', 'team_a', false),
  -- Coordenador da casa 1 no ABC (ADR 0011): os membros ATIVOS da casa 1, com vínculo aceito,
  -- cujo vínculo de território está no ABC ou abaixo, de qualquer equipe. O ABC é região (incubadora):
  -- ali ele é também monitor (#582) e vê como monitor (outra casa, sem aceite, quem não é de casa).
  -- O caminho só da casa segue nos coordenadores do estado (house_sp, house_mg) e da raiz (house_nat).
  ('house_mon', 'profile', 'stu_ah', true),
  ('house_mon', 'contact', 'stu_ah', true),
  ('house_mon', 'profile', 'stu_bh', true),
  ('house_mon', 'contact', 'stu_bh', true),
  -- ... mas não: outra casa no mesmo território; a mesma casa fora do território (outra
  -- região, outro estado, sem território); casa sem aceite ou encerrada; quem não é da casa;
  -- quem não está ativo
  ('house_mon', 'profile', 'stu_ah2', true),
  ('house_mon', 'contact', 'stu_ah2', true),
  ('house_mon', 'profile', 'stu_ch', false),
  ('house_mon', 'contact', 'stu_ch', false),
  ('house_mon', 'profile', 'stu_mh', false),
  ('house_mon', 'profile', 'stu_h', false),
  ('house_mon', 'contact', 'stu_h', false),
  ('house_mon', 'profile', 'stu_hpend', true),
  ('house_mon', 'contact', 'stu_hpend', true),
  ('house_mon', 'profile', 'stu_hleft', false),
  ('house_mon', 'contact', 'stu_hleft', false),
  ('house_mon', 'profile', 'stu_a', true),
  ('house_mon', 'contact', 'stu_a', true),
  ('house_mon', 'profile', 'stu_hsusp', false),
  ('house_mon', 'contact', 'stu_hsusp', false),
  ('house_mon', 'profile', 'stu_hwait', false),
  ('house_mon', 'contact', 'stu_hwait', false),
  ('house_mon', 'profile', 'stu_hmoved', false),
  ('house_mon', 'contact', 'stu_hmoved', false),
  -- Não tem escopo territorial: não gerencia unidade, não decide acesso, não concede nem
  -- revoga; vê a estrutura do território (abaixo e o caminho até a raiz), sem dado pessoal
  ('house_mon', 'manage', 'abc', true),
  ('house_mon', 'manage', 'team_a', true),
  -- Monitor derivado (#582): só a região. O estado, a outra região e as equipes dela não.
  ('house_mon', 'manage', 'sp', false),
  ('house_mon', 'manage', 'zl', false),
  ('house_mon', 'manage', 'team_c', false),
  ('house_mon', 'manage', 'central', false),
  ('house_sp', 'manage', 'sp', false),
  ('house_sp', 'manage', 'abc', false),
  ('house_nat', 'manage', 'team_a', false),
  ('house_mon', 'unit', 'abc', true),
  ('house_mon', 'unit', 'team_a', true),
  ('house_mon', 'unit', 'sp', true),
  ('house_mon', 'unit', 'zl', false),
  ('house_mon', 'unit', 'team_c', false),
  ('house_mon', 'unit', 'mg', false),
  ('house_mon', 'decide', 'wait_hpend', false),
  ('house_mon', 'grant_monitor', 'team_a', false),
  ('house_mon', 'grant_house_coordinator', 'team_a', false),
  -- Monitor derivado (#582) não concede nada, como o monitor nomeado.
  ('house_mon', 'grant_manager', 'team_a', false),
  ('house_mon', 'grant_spokesperson', 'team_a', false),
  ('house2_mon', 'grant_monitor', 'team_b', false),
  ('house_mon', 'revoke', 'team_a', false),
  ('house_mon', 'import', 'br', false),
  ('house_mon', 'audit_decision', 'stu_ah', false),
  -- Coordenador da casa 2 no mesmo território: só a casa 2
  ('house2_mon', 'profile', 'stu_ah2', true),
  ('house2_mon', 'contact', 'stu_ah2', true),
  ('house2_mon', 'profile', 'stu_ah', true),
  ('house2_mon', 'contact', 'stu_ah', true),
  ('house2_mon', 'profile', 'stu_bh', true),
  -- Coordenador da casa 1 em SP (estadual): as regiões do estado; MG não
  ('house_sp', 'profile', 'stu_ah', true),
  ('house_sp', 'profile', 'stu_ch', true),
  ('house_sp', 'contact', 'stu_ch', true),
  ('house_sp', 'profile', 'stu_mh', false),
  ('house_sp', 'contact', 'stu_mh', false),
  ('house_sp', 'profile', 'stu_ah2', false),
  ('house_sp', 'profile', 'stu_h', false),
  ('house_sp', 'profile', 'stu_hpend', false),
  ('house_sp', 'unit', 'zl', true),
  ('house_sp', 'unit', 'mg', false),
  ('house_sp', 'manage', 'sp', false),
  ('house_sp', 'grant_house_coordinator', 'abc', false),
  -- Coordenador da casa 1 na raiz (nacional): todo o país, só a casa 1
  ('house_nat', 'profile', 'stu_ah', true),
  ('house_nat', 'profile', 'stu_ch', true),
  ('house_nat', 'profile', 'stu_mh', true),
  ('house_nat', 'contact', 'stu_mh', true),
  ('house_nat', 'contact_email', 'stu_mh', true),
  ('house_nat', 'profile', 'stu_ah2', false),
  ('house_nat', 'contact', 'stu_ah2', false),
  ('house_nat', 'profile', 'stu_hpend', false),
  ('house_nat', 'profile', 'stu_hleft', false),
  ('house_nat', 'profile', 'stu_h', false),
  ('house_nat', 'profile', 'stu_hsusp', false),
  ('house_nat', 'profile', 'stu_hwait', false),
  ('house_nat', 'profile', 'wait_hpend', false),
  ('house_nat', 'profile', 'stu_a', false),
  ('house_nat', 'manage', 'br', false),
  ('house_nat', 'decide', 'wait_honly', false),
  ('house_nat', 'unit', 'team_m', true),
  ('house_nat', 'grant_house_coordinator', 'sp', false),
  ('house_nat', 'revoke', 'sp', false),
  -- Coordenador da casa 1 em MG: a mesma casa, outro território
  ('house_mg', 'profile', 'stu_mh', true),
  ('house_mg', 'profile', 'stu_hmoved', true),
  ('house_mg', 'profile', 'stu_ah', false),
  ('house_mg', 'contact', 'stu_ah', false),
  ('house_mg', 'unit', 'sp', false),
  -- Papel revogado, ou coordenador que não está ativo: nada
  ('house_rev', 'profile', 'stu_ah', false),
  ('house_rev', 'contact', 'stu_ah', false),
  ('house_rev', 'unit', 'br', false),
  ('house_wait', 'profile', 'stu_ah', false),
  ('house_wait', 'contact', 'stu_ah', false),
  ('house_wait', 'unit', 'br', false),
  -- Revogar o coordenador NACIONAL de casa (revisão do #141, M1): o manager ativo da raiz revoga,
  -- mesmo sem ter concedido; só esse papel, só na raiz
  ('nat_mgr', 'revoke_hc', 'br', true),
  ('nat_mgr', 'revoke_role_mgr', 'br', false),
  ('nat_mgr', 'revoke_role_mon', 'br', false),
  ('sp_mgr', 'revoke_hc', 'br', false),
  ('sp_mgr', 'revoke_hc', 'abc', true),
  ('sp_mgr', 'revoke_hc', 'sp', true),     -- #540: o estadual revoga o líder de casa do próprio estado
  ('nat_mon', 'revoke_hc', 'br', false),
  ('house_nat', 'revoke_hc', 'br', false),
  ('mon_wait', 'revoke_hc', 'br', false),
  ('revoked_mgr', 'revoke_hc', 'br', false),
  ('tech', 'revoke_hc', 'br', false),
  -- Conceder o papel de coordenador de casa (ADR 0011 §5): manager estritamente acima do
  -- território, nunca a si mesmo; monitor, porta-voz e admin técnico não
  ('nat_mgr', 'grant_house_coordinator', 'sp', true),
  -- Exceção (PR #141): o manager ativo da raiz concede o coordenador NACIONAL de casa na raiz;
  -- só esse papel, só na raiz, nunca a si mesmo
  ('nat_mgr', 'grant_house_coordinator', 'br', true),
  ('nat_mgr', 'grant_monitor', 'br', false),
  ('nat_mgr', 'grant_spokesperson', 'br', false),
  ('nat_mgr', 'selfgrant_house_coordinator', 'br', false),
  ('nat_mon', 'grant_house_coordinator', 'br', false),
  ('mon_wait', 'grant_house_coordinator', 'br', false),
  ('mg_mgr', 'grant_house_coordinator', 'mg', true),    -- #540: o estadual nomeia o líder de casa do próprio estado
  ('mg_mgr', 'grant_house_coordinator', 'sp', false),   -- ... nunca em outro estado
  ('abc_mgr', 'grant_house_coordinator', 'abc', true),   -- #526: o coordenador regional nomeia o líder de casa da incubadora
  ('sp_mgr', 'grant_house_coordinator', 'abc', true),
  ('sp_mgr', 'grant_house_coordinator', 'team_c', true),
  ('sp_mgr', 'grant_house_coordinator', 'sp', true),
  ('sp_mgr', 'grant_house_coordinator', 'mg', false),
  ('sp_mgr', 'grant_house_coordinator', 'central', false),
  ('sp_mgr', 'selfgrant_house_coordinator', 'abc', false),
  ('abc_mgr', 'grant_house_coordinator', 'team_a', true),
  ('abc_mgr', 'grant_house_coordinator', 'zl', false),
  ('team_a_mon', 'grant_house_coordinator', 'team_a', false),
  ('nat_mon', 'grant_house_coordinator', 'sp', false),
  ('spokes_a', 'grant_house_coordinator', 'team_a', false),
  ('tech', 'grant_house_coordinator', 'br', false),
  ('revoked_mgr', 'grant_house_coordinator', 'central', false),
  ('mon_wait', 'grant_house_coordinator', 'abc', false),
  -- A coordenação territorial vê os membros do seu território, qualquer que seja a casa (ou
  -- sem aceite); a casa sem território não entra no escopo de ninguém pelo território
  ('team_a_mon', 'profile', 'stu_ah', true),
  ('team_a_mon', 'profile', 'stu_ah2', true),
  ('team_a_mon', 'profile', 'stu_hpend', true),
  ('team_a_mon', 'contact', 'stu_hpend', true),
  ('team_a_mon', 'profile', 'stu_bh', false),
  ('mg_mgr', 'profile', 'stu_bh', false),
  ('abc_mgr', 'profile', 'stu_mh', false),
  ('abc_mgr', 'profile', 'stu_ch', false),
  ('sp_mgr', 'profile', 'stu_ch', true),
  ('nat_mgr', 'profile', 'stu_h', false),
  -- A casa não é mais unidade: não mostra unidade nenhuma à pessoa
  ('stu_h', 'unit', 'br', false),
  -- Casa antes de tudo (ADR 0017): vínculo de casa SEM aceite não é membro de verdade, então não vê a estrutura.
  ('stu_hpend', 'unit', 'team_a', false),
  ('stu_ah', 'profile', 'stu_bh', false),
  -- Auditoria dos eventos de casa (#132): house_accepted dos membros, para o coordenador da
  -- casa do registro no território e para o gestor (manager) acima; a pessoa lê os próprios
  ('house_mon', 'audit_house', 'stu_ah', true),
  ('house_mon', 'audit_house', 'stu_bh', true),
  ('house_mon', 'audit_house_other', 'stu_ah', false),
  ('house_mon', 'audit_house', 'stu_ah2', false),
  ('house_mon', 'audit_house', 'stu_ch', false),
  ('house_mon', 'audit_house', 'stu_hsusp', false),
  ('house_mon', 'audit_house', 'stu_hwait', false),
  ('house_mon', 'audit_house', 'stu_hpend', false),
  ('house_mon', 'audit_terms', 'stu_ah', false),
  ('house2_mon', 'audit_house', 'stu_ah2', true),
  ('house2_mon', 'audit_house', 'stu_ah', false),
  ('house_sp', 'audit_house', 'stu_ch', true),
  ('house_sp', 'audit_house', 'stu_mh', false),
  ('house_nat', 'audit_house', 'stu_mh', true),
  ('house_rev', 'audit_house', 'stu_ah', false),
  ('house_wait', 'audit_house', 'stu_ah', false),
  ('abc_mgr', 'audit_house', 'stu_ah', true),
  ('abc_mgr', 'audit_house', 'stu_ah2', true),
  ('abc_mgr', 'audit_house_other', 'stu_ah', true),
  ('abc_mgr', 'audit_house', 'stu_ch', false),
  ('sp_mgr', 'audit_house', 'stu_ch', true),
  ('mg_mgr', 'audit_house', 'stu_ah', false),
  ('team_a_mon', 'audit_house', 'stu_ah', false),
  ('spokes_a', 'audit_house', 'stu_ah', false),
  ('tech', 'audit_house', 'stu_ah', false),
  ('stu_bh', 'audit_house', 'stu_ah', false),
  ('abc_mgr', 'audit_terms', 'stu_ah', false),
  ('stu_ah', 'audit_house', 'stu_ah', true),
  ('stu_ah', 'audit_terms', 'stu_ah', true),
  ('stu_bh', 'audit_terms', 'stu_ah', false),
  ('stu_hwait', 'audit_house', 'stu_hwait', false),
  ('stu_hwait', 'audit_terms', 'stu_hwait', false),
  ('anon', 'audit_house', 'stu_ah', false),
  -- Fila de espera: a casa sem aceite não dá escopo ao gestor; sem vínculo que conte, só a raiz
  ('abc_mgr', 'decide', 'wait_hpend', false),
  ('sp_mgr', 'decide', 'wait_hpend', false),
  ('mg_mgr', 'decide', 'wait_hpend', true),
  ('nat_mgr', 'decide', 'wait_honly', true),
  ('sp_mgr', 'decide', 'wait_honly', false),
  ('abc_mgr', 'decide', 'wait_honly', false),
  -- Porta-voz: vê o perfil da equipe que o apoia, não o contato; não gerencia nem concede
  ('spokes_a', 'profile', 'stu_a', true),
  ('spokes_a', 'contact', 'stu_a', false),
  ('spokes_a', 'profile', 'stu_b', false),
  ('spokes_a', 'manage', 'team_a', false),
  ('spokes_a', 'grant_monitor', 'team_a', false),
  -- Admin técnico: vê a estrutura, nenhum dado pessoal; não gerencia
  ('tech', 'profile', 'stu_a', false),
  ('tech', 'contact', 'stu_a', false),
  ('tech', 'profile', 'stu_m', false),
  ('tech', 'manage', 'br', false),
  ('tech', 'manage', 'team_a', false),
  ('tech', 'unit', 'team_a', true),
  ('tech', 'grant_manager', 'br', false),
  ('tech', 'grant_monitor', 'team_a', false),
  ('tech', 'selfgrant_manager', 'br', false),
  -- Papel revogado não vale
  ('revoked_mgr', 'profile', 'stu_m', false),
  ('revoked_mgr', 'manage', 'mg', false),
  ('revoked_mgr', 'grant_monitor', 'team_m', false),
  -- Membro sem papel: só a si mesmo e o caminho da sua unidade
  ('stu_a', 'profile', 'stu_a', true),
  ('stu_a', 'contact', 'stu_a', true),
  ('stu_a', 'profile', 'stu_b', false),
  ('stu_a', 'contact', 'stu_b', false),
  ('stu_a', 'manage', 'team_a', false),
  ('stu_a', 'unit', 'team_a', true),
  ('stu_a', 'unit', 'abc', true),
  ('stu_a', 'unit', 'team_b', false),
  ('stu_a', 'grant_monitor', 'team_a', false),
  ('stu_sp', 'unit', 'sp', true),
  ('stu_sp', 'unit', 'abc', false),
  -- Logado sem nada e visitante anônimo: nada
  ('outsider', 'profile', 'stu_a', false),
  ('outsider', 'contact', 'stu_a', false),
  ('outsider', 'manage', 'team_a', false),
  ('outsider', 'unit', 'br', false),
  ('outsider', 'grant_monitor', 'team_a', false),
  ('anon', 'profile', 'stu_a', false),
  ('anon', 'contact', 'stu_a', false),
  ('anon', 'manage', 'br', false),
  ('anon', 'unit', 'br', false),
  ('anon', 'grant_manager', 'br', false),
  -- Perfis (#10): só `active` aparece para terceiros; só o titular edita, e não se bloqueado
  ('team_a_mon', 'profile', 'stu_wait', false),
  ('team_a_mon', 'contact', 'stu_wait', false),
  ('team_a_mon', 'profile', 'stu_blocked', false),
  ('sp_mgr', 'profile', 'stu_wait', false),
  ('nat_mgr', 'profile', 'stu_wait', false),
  ('nat_mgr', 'contact', 'stu_blocked', false),
  ('stu_wait', 'profile', 'stu_wait', true),
  ('stu_wait', 'contact', 'stu_wait', true),
  ('stu_wait', 'profile', 'stu_a', false),
  ('stu_wait', 'edit', 'stu_wait', true),
  ('stu_blocked', 'profile', 'stu_blocked', true),
  ('stu_blocked', 'edit', 'stu_blocked', false),
  ('stu_a', 'edit', 'stu_a', true),
  ('stu_a', 'edit', 'stu_b', false),
  ('team_a_mon', 'edit', 'stu_a', false),
  ('sp_mgr', 'edit', 'stu_a', false),
  ('nat_mgr', 'edit', 'stu_a', false),
  ('tech', 'edit', 'stu_a', false),
  ('outsider', 'edit', 'stu_a', false),
  ('anon', 'edit', 'stu_a', false),
  -- Quem chama também precisa estar ativo (revisão do PR #112): papel de quem está na espera
  -- ou suspenso não vale; conta suspensa some para terceiros e não edita
  ('mon_wait', 'profile', 'stu_sp', false),
  ('mon_wait', 'contact', 'stu_sp', false),
  ('mon_wait', 'manage', 'sp', false),
  ('mon_wait', 'unit', 'sp', false),
  ('mon_wait', 'unit', 'br', false),
  ('mon_wait', 'profile', 'mon_wait', true),
  ('mon_susp', 'profile', 'stu_b', false),
  ('mon_susp', 'contact', 'stu_b', false),
  ('mon_susp', 'manage', 'team_b', false),
  ('mon_susp', 'unit', 'team_b', false),
  ('team_a_mon', 'profile', 'stu_susp', false),
  ('team_a_mon', 'contact', 'stu_susp', false),
  ('team_a_mon', 'profile', 'stu_pend', false),
  ('stu_susp', 'profile', 'stu_susp', true),
  ('stu_susp', 'edit', 'stu_susp', false),
  ('stu_pend', 'profile', 'stu_pend', true),
  ('stu_pend', 'edit', 'stu_pend', true),
  ('stu_pend', 'unit', 'team_a', false),
  ('stu_wait', 'unit', 'team_a', false),
  ('stu_blocked', 'unit', 'team_a', false),
  -- Lista de autorizados (#26): só o gestor da raiz importa
  ('nat_mgr', 'import', 'br', true),
  ('sp_mgr', 'import', 'br', false),
  ('abc_mgr', 'import', 'br', false),
  ('team_a_mon', 'import', 'br', false),
  ('tech', 'import', 'br', false),
  ('tech_wait', 'import', 'br', false),
  ('revoked_mgr', 'import', 'br', false),
  ('stu_wait', 'import', 'br', false),
  ('outsider', 'import', 'br', false),
  -- Ciclos (#607): só a coordenação nacional lê os eventos de ciclo e de janela; ninguém mais.
  ('nat_mgr', 'audit_cycle', 'br', true),
  ('sp_mgr', 'audit_cycle', 'br', false),
  ('abc_mgr', 'audit_cycle', 'br', false),
  ('team_a_mon', 'audit_cycle', 'br', false),
  ('house_nat', 'audit_cycle', 'br', false),
  ('tech', 'audit_cycle', 'br', false),
  ('outsider', 'audit_cycle', 'br', false),
  ('anon', 'import', 'br', false),
  -- Fila de espera (#26): o gestor com escopo sobre o vínculo de quem espera decide; sem
  -- vínculo, só o gestor da raiz; monitor, porta-voz e admin técnico não
  ('nat_mgr', 'decide', 'stu_wait', true),
  ('sp_mgr', 'decide', 'stu_wait', true),
  ('abc_mgr', 'decide', 'stu_wait', true),
  -- Totem e pedidos de análise (ADR 0014): só a coordenação nacional, sobre pessoa ativa
  ('nat_mgr', 'quest_data', 'stu_ah', true),
  ('nat_mgr', 'quest_data', 'stu_wait', false),
  ('sp_mgr', 'quest_data', 'stu_ah', false),
  ('abc_mgr', 'quest_data', 'stu_ah', false),
  ('house_nat', 'quest_data', 'stu_ah', false),
  ('stu_ah', 'quest_data', 'stu_ah', true),
  ('stu_ah', 'quest_data', 'stu_bh', false),
  ('mg_mgr', 'decide', 'stu_wait', false),
  ('team_a_mon', 'decide', 'stu_wait', false),
  ('house_mon', 'decide', 'stu_wait', false),
  ('spokes_a', 'decide', 'stu_wait', false),
  ('tech', 'decide', 'stu_wait', false),
  ('revoked_mgr', 'decide', 'stu_wait', false),
  ('mon_wait', 'decide', 'stu_wait', false),
  ('stu_a', 'decide', 'stu_wait', false),
  ('stu_wait', 'decide', 'stu_wait', false),
  ('outsider', 'decide', 'stu_wait', false),
  ('anon', 'decide', 'stu_wait', false),
  ('sp_mgr', 'decide', 'stu_a', false),
  ('sp_mgr', 'decide', 'stu_blocked', false),
  ('sp_mgr', 'decide', 'stu_pend', false),
  ('nat_mgr', 'decide', 'mon_wait', true),
  ('sp_mgr', 'decide', 'mon_wait', false),
  ('nat_mgr', 'decide', 'tech_wait', true),
  -- Auditoria (#26): importação só para o gestor da raiz; decisão, para o gestor no escopo
  ('nat_mgr', 'audit_import', 'br', true),
  ('sp_mgr', 'audit_import', 'br', false),
  ('tech', 'audit_import', 'br', false),
  ('sp_mgr', 'audit_decision', 'stu_wait', true),
  ('abc_mgr', 'audit_decision', 'stu_wait', true),
  ('mg_mgr', 'audit_decision', 'stu_wait', false),
  ('team_a_mon', 'audit_decision', 'stu_a', false),
  ('tech', 'audit_decision', 'stu_a', false),
  ('stu_a', 'audit_decision', 'stu_a', false),
  ('nat_mgr', 'audit_decision', 'nat_mgr', false),
  ('nat_mgr', 'decide', 'nat_mgr', false),
  ('anon', 'audit_decision', 'stu_wait', false),
  -- Checagem de mutação (#113): cada linha abaixo derruba uma guarda que antes não tinha teste
  -- Quem vê o contato (#119, ADR 0010). A coordenação vê qualquer tipo, sem depender da escolha
  ('team_a_mon', 'contact_email', 'stu_a', true),
  ('team_a_mon', 'contact_social', 'stu_ah', true),
  ('house_mon', 'contact_email', 'stu_bh', true),
  ('house_mon', 'contact_email', 'stu_ah2', true),
  ('sp_mgr', 'contact_email', 'stu_m', false),
  -- Colega de equipe: sem autorização não vê; com `team`, vê só aquele contato
  ('stu_ah', 'contact', 'stu_a', false),
  ('stu_ah', 'contact_email', 'stu_a', false),
  ('stu_a', 'contact', 'stu_ah', true),
  ('stu_a', 'contact_social', 'stu_ah', true),
  ('stu_a', 'contact_email', 'stu_ah', false),
  ('stu_hpend', 'contact', 'stu_ah', false), -- sem casa aceita, não é membro de verdade (ADR 0017)
  ('stu_a', 'contact', 'stu_hpend', true),
  -- Colega de casa: `team` não alcança a casa; `team_house` alcança, de qualquer equipe da
  -- mesma região, com os dois na casa há 7 dias ou mais (stu_h aceitou hoje e não tem equipe)
  ('stu_bh', 'contact', 'stu_ah', false),
  ('stu_h', 'contact', 'stu_ah', false),
  ('stu_bh', 'contact_social', 'stu_ah', true),
  ('stu_h', 'contact_social', 'stu_ah', false),
  ('stu_ah', 'contact', 'stu_bh', true),
  ('stu_h', 'contact_email', 'stu_bh', false),
  ('stu_bh', 'contact', 'stu_a', false),
  -- Outra casa e outra equipe: nada; casa sem aceite não conta (dos dois lados)
  ('stu_ah2', 'contact', 'stu_bh', false),
  ('stu_c', 'contact', 'stu_bh', false),
  ('stu_hpend', 'contact', 'stu_bh', false),
  ('stu_h', 'contact', 'stu_hpend', false),
  ('stu_bh', 'contact', 'stu_hpend', false),
  -- Ex-colega: o vínculo fechado deixa de valer na hora (equipe e casa)
  ('stu_a', 'contact', 'stu_moved', false),
  ('stu_m', 'contact', 'stu_moved', true),
  ('stu_a', 'contact', 'stu_gone', false),
  ('stu_moved', 'contact', 'stu_ah', false),
  ('stu_gone', 'contact_social', 'stu_ah', false),
  ('stu_h', 'contact', 'stu_hleft', false),
  ('stu_ah', 'contact', 'stu_hleft', false),
  ('stu_hleft', 'contact_social', 'stu_ah', false),
  -- Porta-voz e admin técnico: nem com a autorização da pessoa
  ('spokes_a', 'contact', 'stu_ah', false),
  ('spokes_a', 'contact_social', 'stu_bh', false),
  ('tech', 'contact', 'stu_bh', false),
  ('tech', 'contact_email', 'stu_bh', false),
  -- Quem não está ativo não vê nem é visto, mesmo autorizado
  ('stu_a', 'contact', 'stu_wait', false),
  ('stu_a', 'contact', 'stu_susp', false),
  ('stu_a', 'contact', 'stu_blocked', false),
  ('stu_a', 'contact', 'stu_pend', false),
  ('stu_wait', 'contact', 'stu_ah', false),
  ('stu_susp', 'contact', 'stu_ah', false),
  ('stu_blocked', 'contact', 'stu_ah', false),
  ('stu_pend', 'contact', 'stu_ah', false),
  ('wait_hpend', 'contact', 'stu_bh', false),
  -- O próprio vê todos os seus contatos; anônimo e logado sem vínculo, nenhum
  ('stu_a', 'contact_email', 'stu_a', true),
  ('stu_wait', 'contact_email', 'stu_wait', true),
  ('outsider', 'contact_social', 'stu_ah', false),
  ('anon', 'contact_email', 'stu_bh', false),
  -- Contato: vínculo encerrado não dá escopo
  ('team_a_mon', 'contact', 'stu_moved', false),
  ('sp_mgr', 'contact', 'stu_moved', false),
  ('mg_mgr', 'contact', 'stu_moved', true),
  -- Unidades: tech_admin revogado não vê a estrutura; vínculo encerrado não mostra a unidade
  ('tech_rev', 'unit', 'team_a', false),
  ('tech_rev', 'unit', 'br', false),
  ('stu_gone', 'unit', 'team_a', false),
  ('stu_moved', 'unit', 'team_a', false),
  ('stu_moved', 'unit', 'team_m', true),
  -- Monitor na raiz: vê e gerencia tudo, mas nunca concede, revoga, importa nem decide
  ('nat_mon', 'profile', 'stu_m', true),
  ('nat_mon', 'contact', 'stu_a', true),
  ('nat_mon', 'manage', 'sp', true),
  ('nat_mon', 'grant_monitor', 'team_a', false),
  ('nat_mon', 'grant_spokesperson', 'sp', false),
  ('nat_mon', 'revoke', 'sp', false),
  ('nat_mon', 'import', 'br', false),
  ('nat_mon', 'audit_import', 'br', false),
  ('nat_mon', 'decide', 'stu_wait', false),
  -- tech_admin só cria manager na raiz, nunca em outra unidade sem manager
  ('tech', 'grant_manager', 'team_a', false),
  -- Fila: o vínculo encerrado não dá escopo para decidir; vale o aberto
  ('sp_mgr', 'decide', 'wait_moved', false),
  ('abc_mgr', 'decide', 'wait_moved', false),
  ('sp_mgr', 'audit_decision', 'wait_moved', false),
  ('mg_mgr', 'decide', 'wait_moved', true),
  -- Revogar: só o que concedeu, ou manager estritamente acima e no mesmo ramo
  ('sp_mgr', 'revoke', 'team_a', true),
  ('nat_mgr', 'revoke', 'mg', true),
  ('tech', 'revoke_own', 'br', true),
  ('sp_mgr', 'revoke', 'sp', false),
  ('sp_mgr', 'revoke', 'team_m', false),
  ('abc_mgr', 'revoke', 'zl', false),
  ('team_a_mon', 'revoke', 'team_a', false),
  ('spokes_a', 'revoke', 'team_a', false),
  ('tech', 'revoke', 'team_a', false),
  ('revoked_mgr', 'revoke', 'team_m', false),
  ('stu_a', 'revoke', 'team_a', false),
  ('anon', 'revoke', 'team_a', false),
  -- Bloquear quem está ativo / desbloquear (#26): gestor no escopo, nunca a si nem quem tem
  -- papel no seu nível ou acima (o gestor da raiz alcança house_coordinator e tech_admin na
  -- raiz); só alvo ativo (bloquear) ou bloqueado (desbloquear)
  ('sp_mgr', 'block', 'stu_a', true),
  ('abc_mgr', 'block', 'stu_a', true),
  ('nat_mgr', 'block', 'stu_m', true),
  ('nat_mgr', 'block', 'sp_mgr', true),
  ('nat_mgr', 'block', 'spokes_a', true),
  ('mg_mgr', 'block', 'stu_a', false),
  ('abc_mgr', 'block', 'stu_c', false),
  ('sp_mgr', 'block', 'spokes_a', false),
  ('nat_mgr', 'block', 'tech', true),
  ('sp_mgr', 'block', 'house_sp', false),
  ('nat_mgr', 'block', 'house_sp', true),
  ('nat_mgr', 'block', 'tech_wait', false),
  ('nat_mgr', 'block', 'nat_mon', false),
  ('nat_mgr', 'block', 'house_nat', true),
  ('nat_mgr', 'block', 'nat_mgr', false),
  ('sp_mgr', 'block', 'sp_mgr', false),
  ('team_a_mon', 'block', 'stu_a', false),
  ('spokes_a', 'block', 'stu_a', false),
  ('house_mon', 'block', 'stu_ah', false),
  ('tech', 'block', 'stu_a', false),
  ('revoked_mgr', 'block', 'stu_m', false),
  ('mon_wait', 'block', 'stu_a', false),
  ('stu_a', 'block', 'stu_b', false),
  ('anon', 'block', 'stu_a', false),
  ('sp_mgr', 'block', 'stu_wait', false),
  ('sp_mgr', 'block', 'stu_blocked', false),
  ('sp_mgr', 'block', 'stu_pend', false),
  ('sp_mgr', 'unblock', 'stu_blocked', true),
  ('abc_mgr', 'unblock', 'stu_blocked', true),
  ('mg_mgr', 'unblock', 'stu_blocked', false),
  ('team_a_mon', 'unblock', 'stu_blocked', false),
  ('stu_blocked', 'unblock', 'stu_blocked', false),
  ('anon', 'unblock', 'stu_blocked', false),
  ('sp_mgr', 'unblock', 'stu_a', false),
  ('sp_mgr', 'unblock', 'stu_wait', false);

-- Missões e tarefas de equipe (#430, ADR 0019).
insert into matrix (actor, action, target, expected) values
  ('sp_mgr', 'team_see', 'team_a', true),
  ('sp_mgr', 'team_run', 'team_a', true),
  ('nat_mgr', 'team_run', 'team_m', true),
  ('team_a_mon', 'team_see', 'team_a', true),
  ('team_a_mon', 'team_run', 'team_a', true),
  ('team_a_mon', 'team_see', 'team_b', false),
  ('team_a_mon', 'team_run', 'team_b', false),
  ('mg_mgr', 'team_see', 'team_a', false),
  ('mg_mgr', 'team_run', 'team_a', false),
  ('revoked_mgr', 'team_see', 'team_m', false),
  ('stu_a', 'team_see', 'team_a', true),
  ('stu_a', 'team_run', 'team_a', false),
  ('stu_a', 'team_see', 'team_b', false),
  ('stu_moved', 'team_see', 'team_a', false),
  ('stu_moved', 'team_see', 'team_m', true),
  ('stu_gone', 'team_see', 'team_a', false),
  ('stu_wait', 'team_see', 'team_a', false),
  ('stu_blocked', 'team_see', 'team_a', false),
  ('stu_susp', 'team_see', 'team_a', false),
  ('mon_wait', 'team_run', 'team_a', false),
  ('mon_susp', 'team_run', 'team_b', false),
  ('spokes_a', 'team_see', 'team_a', false),
  ('spokes_a', 'team_run', 'team_a', false),
  ('house_mon', 'team_see', 'team_a', true),
  ('tech', 'team_see', 'team_a', false),
  ('tech', 'team_run', 'team_a', false),
  ('outsider', 'team_see', 'team_a', false),
  ('team_a_mon', 'team_see', 'abc', false),
  -- Histórico de unidades (#69, `person_history`): só monitor ou gestor com escopo sobre alguma unidade do histórico;
  -- o recorte por período (fora do escopo vira "outra equipe") está no team_history.test.sql.
  ('team_a_mon', 'history', 'stu_moved', true),
  ('mg_mgr', 'history', 'stu_moved', true),
  ('nat_mgr', 'history', 'stu_moved', true),
  ('abc_mgr', 'history', 'stu_a', true),
  ('team_a_mon', 'history', 'stu_m', false),
  ('spokes_a', 'history', 'stu_a', false),
  ('house_mon', 'history', 'stu_ah', true),
  ('tech', 'history', 'stu_a', false),
  ('outsider', 'history', 'stu_a', false),
  ('revoked_mgr', 'history', 'stu_m', false),
  ('mon_wait', 'history', 'stu_sp', false),
  ('stu_moved', 'history', 'stu_moved', false),
  ('anon', 'history', 'stu_a', false);

-- `person_history` responde 42501 a quem não pode; aqui vira falso.
create function pg_temp.can_read_history(p_person uuid) returns boolean language plpgsql as $$
begin
  perform 1 from public.person_history(p_person);
  return true;
exception when insufficient_privilege then
  return false;
end;
$$;

create function pg_temp.check_access(p_actor text, p_action text, p_target text)
returns boolean language plpgsql as $$
begin
  perform set_config(
    'request.jwt.claims',
    case when p_actor = 'anon' then '{"role": "anon"}'
         else json_build_object('sub', pg_temp.person(p_actor), 'role', 'authenticated')::text
    end,
    true
  );
  return case
    when p_action = 'profile' then app.can_view_profile(pg_temp.person(p_target))
    when p_action = 'contact' then app.can_view_contact(pg_temp.person(p_target), 'whatsapp')
    when p_action = 'contact_social' then app.can_view_contact(pg_temp.person(p_target), 'social')
    when p_action = 'contact_email' then app.can_view_contact(pg_temp.person(p_target), 'email')
    when p_action = 'manage' then app.can_manage_unit(pg_temp.unit(p_target))
    when p_action = 'history' then pg_temp.can_read_history(pg_temp.person(p_target))
    when p_action = 'team_see' then app.can_see_team_work(pg_temp.unit(p_target))
    when p_action = 'team_run' then app.can_run_team(pg_temp.unit(p_target))
    when p_action = 'unit' then app.can_view_unit(pg_temp.unit(p_target))
    when p_action = 'edit' then app.can_edit_profile(pg_temp.person(p_target))
    when p_action = 'import' then app.can_import_allowlist()
    when p_action = 'decide' then app.can_decide_access(pg_temp.person(p_target))
    when p_action = 'block' then app.can_block_member(pg_temp.person(p_target))
    when p_action = 'unblock' then app.can_unblock_member(pg_temp.person(p_target))
    when p_action = 'quest_data' then app.can_read_questionnaire_data(pg_temp.person(p_target))
    when p_action = 'house_list' then exists (
      select 1 from house_roles as h, lateral public.house_members_in(h.house_key, h.unit_id) as m
      where h.name = p_actor and m.profile_id = pg_temp.person(p_target))
    when p_action = 'audit_import' then app.can_read_audit('allowlist_imported', null)
    when p_action = 'audit_cycle' then app.can_read_audit('cycle_started', null)
    when p_action = 'audit_decision' then
      app.can_read_audit('access_granted', pg_temp.person(p_target))
    -- house_accepted de outra pessoa (alvo e ator), com a casa aberta dela (lida como dono)
    when p_action = 'audit_house' then
      app.can_read_audit('house_accepted', pg_temp.person(p_target), pg_temp.person(p_target),
                         (select h.house_key from house_of as h where h.name = p_target))
    -- house_accepted de uma casa que não é a aberta da pessoa (histórico)
    when p_action = 'audit_house_other' then
      app.can_read_audit('house_accepted', pg_temp.person(p_target), pg_temp.person(p_target),
                         'casa-t2')
    -- questionnaire_consented (sem alvo) com `p_target` como ator
    when p_action = 'audit_terms' then
      app.can_read_audit('questionnaire_consented', null, pg_temp.person(p_target), null)
    when p_action like 'grant\_%' then
      app.can_grant_role(substr(p_action, 7), pg_temp.unit(p_target),
                         pg_temp.person(case when p_action = 'grant_spokesperson' then 'atenas_ok' else 'outsider' end))
    when p_action like 'selfgrant\_%' then
      app.can_grant_role(substr(p_action, 11), pg_temp.unit(p_target), pg_temp.person(p_actor))
    when p_action = 'revoke' then
      app.can_revoke_role(pg_temp.unit(p_target), pg_temp.person('outsider'))
    -- Revogar com o papel (revisão do #141, M1): concedido por outra pessoa (outsider)
    when p_action = 'revoke_hc' then
      app.can_revoke_role(pg_temp.unit(p_target), pg_temp.person('outsider'), 'house_coordinator')
    when p_action = 'revoke_role_mgr' then
      app.can_revoke_role(pg_temp.unit(p_target), pg_temp.person('outsider'), 'manager')
    when p_action = 'revoke_role_mon' then
      app.can_revoke_role(pg_temp.unit(p_target), pg_temp.person('outsider'), 'monitor')
    when p_action = 'revoke_own' then
      app.can_revoke_role(pg_temp.unit(p_target), pg_temp.person(p_actor))
  end;
end;
$$;

-- Troca de usuário para a parte 2 (RLS).
create function pg_temp.login(p_name text) returns void language sql as $$
  select set_config('request.jwt.claims',
    json_build_object('sub', pg_temp.person(p_name), 'role', 'authenticated')::text, true);
$$;
grant select on people to authenticated;
-- Tenta encerrar o vínculo de casa de alguém pela RPC (#702); a recusa (42501) vira falso, para varrer todo mundo.
create function pg_temp.try_end(p_profile uuid) returns boolean language plpgsql as $$
begin
  perform public.end_house_membership(p_profile);
  return true;
exception when insufficient_privilege then
  return false;
end;
$$;

-- Todas as pessoas aceitaram o termo vigente (#11): `save_own_profile` exige o aceite.
insert into public.consent_acceptances (user_id, version) select id, 'v1' from auth.users;
-- Membro de verdade exige a casa aceita (ADR 0017): quem tem papel (coordenação) ganha uma casa só dele; os demais ficam como estão.
insert into public.houses (key, active) select 'g-' || profile_id::text, true from (select profile_id from public.role_assignments union select id from people where name in ('stu_a', 'stu_sp', 'stu_moved')) as r on conflict do nothing;
insert into public.house_members (profile_id, house_key, join_method, accepted_at)
select r.profile_id, 'g-' || r.profile_id::text, 'self', now() from (select profile_id from public.role_assignments union select id from people where name in ('stu_a', 'stu_sp', 'stu_moved')) as r
where not exists (select 1 from public.house_members as h where h.profile_id = r.profile_id and h.left_at is null) on conflict do nothing;
-- As casas de fixture (leitura rígida: a asserção das casas visíveis as lista, nenhuma 'g-' alheia some do conjunto esperado).
create temp table fixture_houses (key text primary key);
insert into fixture_houses select key from public.houses where key like 'g-%';
grant select on fixture_houses to authenticated;
-- Quem salva o próprio perfil pela função precisa da casa aceita (ADR 0017): o coordenador do teste a tem.
insert into public.house_members (profile_id, house_key, join_method, accepted_at)
select id, 'casa-t1', 'self', now() from people where name = 'team_a_mon' and not exists (select 1 from public.house_members h where h.profile_id = people.id and h.left_at is null);

-- Membros da casa (#540, PR 7b): os papéis de casa de cada pessoa, lidos como dono, para `house_list` chamar
-- `house_members_in` com cada um deles (a função recorta pelo papel da tela).
create temp table house_roles as
select p.name, r.house_key, r.unit_id
from public.role_assignments as r join people as p on p.id = r.profile_id
where r.role = 'house_coordinator';
grant select on house_roles to authenticated;
insert into matrix (actor, action, target, expected) values
  ('house_mon', 'house_list', 'stu_ah', true),        -- casa 1, equipe A (ABC)
  ('house_mon', 'house_list', 'stu_bh', true),        -- casa 1, equipe B (ABC)
  ('house_mon', 'house_list', 'stu_ah2', false),      -- casa 2
  ('house_mon', 'house_list', 'stu_hpend', false),    -- casa 1 sem aceite
  ('house_mon', 'house_list', 'stu_ch', false),       -- casa 1 em outra região de SP
  ('house_mon', 'house_list', 'stu_mh', false),       -- casa 1 em MG
  ('house_mon', 'house_list', 'stu_h', false),        -- casa 1 sem território
  ('house_mon', 'house_list', 'stu_a', false),        -- equipe A, outra casa
  ('house2_mon', 'house_list', 'stu_ah2', true),
  ('house2_mon', 'house_list', 'stu_ah', false),
  ('house_sp', 'house_list', 'stu_ah', true),
  ('house_sp', 'house_list', 'stu_ch', true),
  ('house_sp', 'house_list', 'stu_mh', false),
  ('house_nat', 'house_list', 'stu_ah', true),
  ('house_nat', 'house_list', 'stu_mh', true),
  ('house_mg', 'house_list', 'stu_mh', true),
  ('house_mg', 'house_list', 'stu_ah', false),
  ('house_rev', 'house_list', 'stu_ah', false),       -- papel revogado
  ('house_wait', 'house_list', 'stu_ah', false),      -- coordenador na espera
  ('team_a_mon', 'house_list', 'stu_ah', false),      -- monitor não usa a lista da casa
  ('abc_mgr', 'house_list', 'stu_ah', false),
  ('sp_mgr', 'house_list', 'stu_ah', false),
  ('nat_mgr', 'house_list', 'stu_ah', false),
  ('stu_ah', 'house_list', 'stu_bh', false),
  ('outsider', 'house_list', 'stu_ah', false);

select plan((select count(*)::int from matrix) + 294);

-- Nenhum id usado nos testes é nulo (#113): toda unidade e toda pessoa citada na matriz
-- existe nas tabelas lidas como dono, e as 10 unidades da árvore foram capturadas.
select is((select count(*)::int from unit_ids), 10, 'ids das 10 unidades lidos como dono do banco');
select is_empty(
  $$ select actor from matrix where actor <> 'anon' and actor not in (select name from people)
     union all
     select target from matrix
     where action in ('profile', 'contact', 'contact_social', 'contact_email', 'edit', 'decide',
                      'block', 'unblock', 'house_list',
                      'audit_decision', 'audit_house', 'audit_house_other', 'audit_terms')
       and target not in (select name from people)
     union all
     select target from matrix
     where (action in ('manage', 'unit', 'import', 'audit_import', 'revoke', 'revoke_own',
                       'revoke_hc', 'revoke_role_mgr', 'revoke_role_mon')
            or action like 'grant\_%' or action like 'selfgrant\_%')
       and target not in (select slug from unit_ids) $$,
  'toda pessoa e toda unidade citada na matriz tem id (nenhum id nulo)'
);
select is_empty(
  $$ select name from people where id is null
     union all select slug from unit_ids where id is null $$,
  'nenhum id de pessoa ou unidade é nulo'
);

select is(
  pg_temp.check_access(actor, action, target),
  expected,
  format('%s × %s × %s → %s', actor, action, target,
         case when expected then 'permitido' else 'negado' end)
)
from matrix
order by ord;

-- Casos de borda das funções (checagem de mutação, #113). O resultado tem que ser `false`,
-- não nulo: a RLS trata nulo como negado, mas quem chama a função pelo servidor não.
select set_config('request.jwt.claims', '{"role": "authenticated"}', true);
select is(app.can_read_municipalities(), false,
  'JWT sem `sub` (auth.uid() nulo) NÃO lê municípios');
select pg_temp.login('sp_mgr');
select is(app.can_grant_role('monitor', pg_temp.unit('team_a'), null), false,
  'conceder papel sem dizer a quem é negado (false, não nulo)');
select pg_temp.login('nat_mgr');
select is(app.manages_member(null), false,
  'gestor da raiz NÃO gerencia alvo nulo (false, não nulo)');
select pg_temp.login('tech');
select is_empty($$ select 1 from app.my_scopes() $$,
  'admin técnico não tem escopo de dados (my_scopes vazio)');
select is(app.is_house_coordinator_of(pg_temp.person('house_wait'), pg_temp.person('stu_ah')), false,
  'coordenador de casa que não está ativo NÃO coordena (a regra confere quem vê, não só quem chama)');

reset request.jwt.claims;

-- ---------------------------------------------------------------------------------------
-- Parte 2: as tabelas com RLS
-- ---------------------------------------------------------------------------------------

-- Coordenador da equipe A
set local role authenticated;
select pg_temp.login('team_a_mon');

select set_eq(
  $$ select profile_id from public.unit_members $$,
  $$ select id from people
     where name in ('stu_a', 'stu_moved', 'stu_gone', 'stu_ah', 'stu_ah2', 'stu_hpend',
                    'stu_hmoved') $$,
  'coordenador da equipe A lê os vínculos de perfis ativos da equipe A (inclusive o histórico)'
);
select is_empty(
  $$ select 1 from public.unit_members where unit_id = pg_temp.unit('team_b') $$,
  'coordenador da equipe A NÃO lê os vínculos da equipe B'
);
select set_eq(
  $$ select slug from public.units $$,
  array['br', 'sp', 'abc', 'team_a'],
  'coordenador da equipe A vê a sua equipe e o caminho até a raiz, não as vizinhas'
);
select set_eq(
  $$ select profile_id from public.role_assignments $$,
  $$ select id from people where name in ('team_a_mon', 'spokes_a') $$,
  'coordenador da equipe A vê os papéis da sua equipe e os seus'
);
select throws_ok(
  $$ update public.unit_members set member_role = 'lead'
     where profile_id = pg_temp.person('stu_a') $$,
  '42501', null,
  'vínculo não é editado por UPDATE direto: o papel no grupo vai por set_team_lead'
);
select throws_ok(
  $$ update public.unit_members set member_role = 'lead'
     where profile_id = pg_temp.person('stu_b') $$,
  '42501', null,
  'o UPDATE direto na equipe B também é negado (sem grant)'
);
select throws_ok(
  $$ update public.units set name = 'Equipe A renomeada' where slug = 'team_a' $$,
  '42501', 'permission denied for table units',
  'nem o coordenador da equipe A renomeia por UPDATE direto: units só é escrita por função'
);
select throws_ok(
  $$ insert into public.team_task_dependencies (task_id, depends_on, mission_id, unit_id)
     values (gen_random_uuid(), gen_random_uuid(), gen_random_uuid(), pg_temp.unit('team_a')) $$,
  '42501', 'permission denied for table team_task_dependencies',
  'nem o coordenador da equipe A liga tarefas por INSERT direto: só add_team_task_dependency (ADR 0024)'
);
select throws_ok(
  $$ delete from public.team_task_dependencies $$,
  '42501', 'permission denied for table team_task_dependencies',
  'nem desliga por DELETE direto: só remove_team_task_dependency (ADR 0024)'
);
select throws_ok(
  $$ insert into public.team_task_items (task_id, mission_id, unit_id, position, title)
     values (gen_random_uuid(), gen_random_uuid(), pg_temp.unit('team_a'), 1, 'Subitem') $$,
  '42501', 'permission denied for table team_task_items',
  'nem o coordenador da equipe A cria subitem por INSERT direto: só add_team_task_item (ADR 0025)'
);
select throws_ok(
  $$ update public.team_task_items set done_at = now() $$,
  '42501', 'permission denied for table team_task_items',
  'nem marca subitem por UPDATE direto: só set_team_task_item_done, que grava o evento (ADR 0025)'
);
select throws_ok(
  $$ insert into public.mission_templates (title, anchor_unit_id) values ('Modelo', pg_temp.unit('team_a')) $$,
  '42501', 'permission denied for table mission_templates',
  'nem o coordenador cria modelo por INSERT direto: só create_mission_template (ADR 0025)'
);
select throws_ok(
  $$ update public.mission_templates set status = 'archived' $$,
  '42501', 'permission denied for table mission_templates',
  'nem arquiva por UPDATE direto: só archive_mission_template (ADR 0025)'
);
select throws_ok(
  $$ update public.units set parent_id = pg_temp.unit('zl') where slug = 'team_a' $$,
  '42501', null,
  'mover unidade não é permitido pela API'
);
select throws_ok(
  $$ insert into public.role_assignments (profile_id, role, unit_id, granted_by)
     values (pg_temp.person('stu_a'), 'monitor', pg_temp.unit('team_a'),
             pg_temp.person('team_a_mon')) $$,
  '42501', null,
  'monitor não concede papel'
);
select throws_ok(
  $$ insert into public.unit_members (unit_id, profile_id)
     values (pg_temp.unit('team_a'), pg_temp.person('outsider')) $$,
  '42501', 'permission denied for table unit_members',
  'vínculo não é criado por INSERT direto (sem grant, não só pela RLS)'
);
select throws_ok(
  $$ update public.unit_members set left_at = null
     where profile_id = pg_temp.person('stu_gone') $$,
  '42501', null,
  'reabrir vínculo encerrado por UPDATE direto é negado'
);
select lives_ok(
  $$ update public.role_assignments set revoked_at = now()
     where profile_id = pg_temp.person('spokes_a') $$,
  'monitor tenta revogar papel que não concedeu: não alcança linha nenhuma'
);

-- Coordenação regional do ABC
select pg_temp.login('abc_mgr');
select throws_ok(
  $$ insert into public.role_assignments (profile_id, role, unit_id, granted_by)
     values (pg_temp.person('outsider'), 'monitor', pg_temp.unit('team_c'),
             pg_temp.person('abc_mgr')) $$,
  '42501', null,
  'coordenação do ABC NÃO concede papel em outra região'
);

-- Gestor de SP
select pg_temp.login('sp_mgr');
select lives_ok(
  $$ insert into public.role_assignments (profile_id, role, unit_id, granted_by)
     values (pg_temp.person('outsider'), 'monitor', pg_temp.unit('team_c'),
             pg_temp.person('sp_mgr')) $$,
  'gestor de SP concede monitor numa equipe do estado'
);
select throws_ok(
  $$ insert into public.role_assignments (profile_id, role, unit_id, granted_by)
     values (pg_temp.person('stu_c'), 'monitor', pg_temp.unit('team_c'),
             pg_temp.person('nat_mgr')) $$,
  '42501', null,
  'granted_by forjado é recusado'
);
select throws_ok(
  $$ insert into public.role_assignments (profile_id, role, unit_id, granted_by)
     values (pg_temp.person('outsider'), 'monitor', pg_temp.unit('team_m'),
             pg_temp.person('sp_mgr')) $$,
  '42501', null,
  'gestor de SP NÃO concede papel em MG'
);
select throws_ok(
  $$ insert into public.role_assignments (profile_id, role, unit_id, granted_by)
     values (pg_temp.person('outsider'), 'manager', pg_temp.unit('sp'),
             pg_temp.person('sp_mgr')) $$,
  '42501', null,
  'gestor de SP NÃO concede papel no próprio nível'
);
select throws_ok(
  $$ insert into public.role_assignments (profile_id, role, unit_id, granted_by)
     values (pg_temp.person('sp_mgr'), 'monitor', pg_temp.unit('team_c'),
             pg_temp.person('sp_mgr')) $$,
  '42501', null,
  'gestor de SP NÃO concede papel a si mesmo, nem numa unidade abaixo'
);
select lives_ok(
  $$ update public.role_assignments set revoked_at = now()
     where profile_id in (pg_temp.person('abc_mgr'), pg_temp.person('nat_mgr')) $$,
  'gestor de SP revoga papéis (só os abaixo dele são alcançados)'
);
select lives_ok(
  $$ update public.role_assignments set revoked_at = now() + interval '1 day'
     where profile_id = pg_temp.person('abc_mgr') $$,
  'tentativa de reescrever a data de um papel já revogado não alcança linha nenhuma'
);
select throws_ok(
  $$ update public.role_assignments set role = 'manager'
     where profile_id = pg_temp.person('outsider') $$,
  '42501', 'permission denied for table role_assignments',
  'role de um papel não muda por UPDATE'
);
select throws_ok(
  $$ update public.role_assignments set unit_id = pg_temp.unit('sp')
     where profile_id = pg_temp.person('outsider') $$,
  '42501', 'permission denied for table role_assignments',
  'unit_id de um papel não muda por UPDATE'
);
select throws_ok(
  $$ update public.role_assignments set profile_id = pg_temp.person('stu_c')
     where profile_id = pg_temp.person('outsider') $$,
  '42501', 'permission denied for table role_assignments',
  'profile_id de um papel não muda por UPDATE'
);
select throws_ok(
  $$ update public.role_assignments set granted_by = pg_temp.person('stu_c')
     where profile_id = pg_temp.person('outsider') $$,
  '42501', 'permission denied for table role_assignments',
  'granted_by de um papel não muda por UPDATE'
);
select throws_ok(
  $$ delete from public.role_assignments where profile_id = pg_temp.person('outsider') $$,
  '42501', null,
  'papel não é apagado, só revogado'
);

-- Membro sem papel
select pg_temp.login('stu_a');
select set_eq(
  $$ select profile_id from public.unit_members $$,
  array[pg_temp.person('stu_a')],
  'membro lê só o próprio vínculo'
);
select is_empty(
  $$ select 1 from public.role_assignments $$,
  'membro sem papel não lê papéis de ninguém'
);

-- Conferência como dono do banco (sem RLS)
reset role;
select results_eq(
  $$ select profile_id, member_role from public.unit_members
     where profile_id in (pg_temp.person('stu_a'), pg_temp.person('stu_b'))
     order by profile_id $$,
  $$ values (pg_temp.person('stu_a'), 'member'), (pg_temp.person('stu_b'), 'member') $$,
  'nenhum vínculo foi editado pela API'
);
select is_empty(
  $$ select slug from public.units where name = 'Equipe A renomeada' $$,
  'nenhuma unidade foi renomeada pela API'
);
select results_eq(
  $$ select (select revoked_at is not null from public.role_assignments
             where profile_id = pg_temp.person('abc_mgr')),
            (select revoked_at is null from public.role_assignments
             where profile_id = pg_temp.person('nat_mgr')) $$,
  $$ values (true, true) $$,
  'o gestor de SP revogou o papel no ABC, mas não o do gestor nacional'
);
select is(
  (select revoked_at from public.role_assignments where profile_id = pg_temp.person('abc_mgr')),
  now(),
  'a data de revogação não foi reescrita'
);
select ok(
  (select left_at is not null from public.unit_members
   where profile_id = pg_temp.person('stu_gone')),
  'o vínculo encerrado não foi reaberto'
);
select ok(
  (select revoked_at is null from public.role_assignments
   where profile_id = pg_temp.person('spokes_a')),
  'o papel do porta-voz não foi revogado pelo monitor'
);

-- Admin técnico: estrutura sim, dado pessoal não
set local role authenticated;
select pg_temp.login('tech');
select is_empty(
  $$ select 1 from public.unit_members $$,
  'admin técnico NÃO lê vínculos de ninguém'
);
select set_eq(
  $$ select profile_id from public.role_assignments $$,
  array[pg_temp.person('tech')],
  'admin técnico lê só o próprio papel'
);
select is(
  (select count(*)::int from public.units),
  10,
  'admin técnico vê a estrutura inteira (sem dado pessoal)'
);
select throws_ok(
  $$ insert into public.role_assignments (profile_id, role, unit_id, granted_by)
     values (pg_temp.person('outsider'), 'manager', pg_temp.unit('br'),
             pg_temp.person('tech')) $$,
  '42501', null,
  'admin técnico NÃO cria gestor nacional quando já existe um'
);

-- Sem gestor nacional ativo, o admin técnico cria o primeiro (e só um), nunca para si.
reset role;
update public.role_assignments set revoked_at = now()
where profile_id = pg_temp.person('nat_mgr');
set local role authenticated;
select pg_temp.login('tech_wait');
select is(
  app.can_grant_role('manager', pg_temp.unit('br'), pg_temp.person('outsider')),
  false,
  'admin técnico na espera NÃO cria o gestor nacional'
);
select throws_ok(
  $$ insert into public.role_assignments (profile_id, role, unit_id, granted_by)
     values (pg_temp.person('outsider'), 'manager', pg_temp.unit('br'),
             pg_temp.person('tech_wait')) $$,
  '42501', null,
  'admin técnico na espera NÃO insere o gestor nacional'
);
select is(
  app.can_revoke_role(pg_temp.unit('team_m'), pg_temp.person('tech_wait')),
  false,
  'quem está na espera NÃO revoga nem o papel que concedeu'
);
-- Sem manager na raiz, só o tech_admin ativo cria, e só o papel de manager.
select pg_temp.login('tech_rev');
select is(
  app.can_grant_role('manager', pg_temp.unit('br'), pg_temp.person('outsider')),
  false,
  'admin técnico revogado NÃO cria o gestor nacional'
);
select pg_temp.login('sp_mgr');
select is(
  app.can_grant_role('manager', pg_temp.unit('br'), pg_temp.person('outsider')),
  false,
  'gestor de SP NÃO cria o gestor nacional, nem com a raiz vaga'
);
select pg_temp.login('tech');
select is(
  app.can_grant_role('monitor', pg_temp.unit('br'), pg_temp.person('outsider')),
  false,
  'admin técnico NÃO concede monitor na raiz, nem com a raiz vaga'
);
select is(
  app.can_grant_role('spokesperson', pg_temp.unit('br'), pg_temp.person('outsider')),
  false,
  'admin técnico NÃO concede porta-voz na raiz, nem com a raiz vaga'
);
select throws_ok(
  $$ insert into public.role_assignments (profile_id, role, unit_id, granted_by)
     values ((select auth.uid()), 'manager', pg_temp.unit('br'), (select auth.uid())) $$,
  '42501', null,
  'admin técnico NÃO concede a si mesmo o papel de gestor nacional'
);
select lives_ok(
  $$ insert into public.role_assignments (profile_id, role, unit_id, granted_by)
     values (pg_temp.person('outsider'), 'manager', pg_temp.unit('br'),
             pg_temp.person('tech')) $$,
  'admin técnico cria o primeiro gestor nacional'
);

-- O trigger de bootstrap recusa um 2º manager da raiz pela API mesmo sem a RLS (é ele que
-- serializa dois INSERTs simultâneos; aqui o dono do banco pula a política).
reset role;
select throws_ok(
  $$ insert into public.role_assignments (profile_id, role, unit_id, granted_by)
     values (pg_temp.person('stu_c'), 'manager', pg_temp.unit('br'),
             pg_temp.person('tech')) $$,
  '42501', 'a raiz já tem um manager ativo',
  'trigger recusa segundo gestor nacional criado pela API'
);
select ok(
  exists (select 1 from pg_trigger where tgname = 'role_assignments_root_bootstrap'
          and tgrelid = 'public.role_assignments'::regclass),
  'trigger de bootstrap da raiz instalado'
);

-- Quem concedeu revoga o que concedeu, mesmo na raiz.
set local role authenticated;
select pg_temp.login('tech');
select lives_ok(
  $$ update public.role_assignments set revoked_at = now()
     where profile_id = pg_temp.person('outsider') and role = 'manager' $$,
  'admin técnico revoga o gestor nacional que ele mesmo concedeu'
);
-- Gestor de MG não revoga o que o gestor de SP concedeu em SP.
select pg_temp.login('mg_mgr');
select lives_ok(
  $$ update public.role_assignments set revoked_at = now()
     where profile_id = pg_temp.person('outsider') and role = 'monitor' $$,
  'gestor de MG tenta revogar papel em SP: não alcança linha nenhuma'
);
reset role;
select results_eq(
  $$ select role, revoked_at is not null from public.role_assignments
     where profile_id = pg_temp.person('outsider') order by role $$,
  $$ values ('manager', true), ('monitor', false) $$,
  'o gestor nacional foi revogado por quem concedeu; o monitor de SP continua'
);

-- Perfis e contatos pela RLS (#10)
reset role;
set local role authenticated;
select pg_temp.login('team_a_mon');
select set_eq(
  $$ select id from public.profiles $$,
  $$ select id from people
     where name in ('team_a_mon', 'stu_a', 'stu_ah', 'stu_ah2', 'stu_hpend') $$,
  'coordenador da equipe A lê o próprio perfil e os ativos da equipe (não espera, bloqueado nem ex-membros)'
);
select set_eq(
  $$ select profile_id from public.profile_contacts $$,
  array[pg_temp.person('team_a_mon')],
  'coordenador da equipe A lê pela tabela só o próprio contato (o dos outros, só por view_contact, auditado)'
);
select is_empty(
  $$ select 1 from public.profiles where id = pg_temp.person('stu_b') $$,
  'coordenador da equipe A NÃO lê perfil da equipe B'
);
-- Escrita de perfil e contato só por `save_own_profile` (#12): sem grant direto, e a função
-- não recebe o id do alvo (grava só a linha de quem chama).
select throws_ok(
  $$ update public.profiles set district_code = 330455705 where id = pg_temp.person('stu_a') $$,
  '42501', 'permission denied for table profiles',
  'coordenador NÃO edita perfil de membro direto pela API'
);
select throws_ok(
  $$ update public.profile_contacts set social_links_enc = whatsapp_enc
     where profile_id = pg_temp.person('stu_a') $$,
  '42501', 'permission denied for table profile_contacts',
  'coordenador NÃO edita contato de membro direto pela API'
);
select lives_ok(
  $$ select public.save_own_profile(
       p_display_name_enc => 'v1.AAAAAAAAAAAAAAAA.DDDDDDDDDDDDDDDDDDDDDD',
       p_municipality_code => 3304557, p_district_code => null,
       p_whatsapp_enc => 'v1.AAAAAAAAAAAAAAAA.DDDDDDDDDDDDDDDDDDDDDD',
       p_whatsapp_hmac => repeat('d', 64)) $$,
  'coordenador grava pela função: só alcança o próprio perfil'
);

select pg_temp.login('spokes_a');
select set_eq(
  $$ select id from public.profiles $$,
  $$ select id from people
     where name in ('spokes_a', 'stu_a', 'stu_ah', 'stu_ah2', 'stu_hpend') $$,
  'porta-voz lê os perfis ativos da equipe que o apoia'
);
select is_empty(
  $$ select 1 from public.profile_contacts $$,
  'porta-voz NÃO lê contatos'
);

select pg_temp.login('sp_mgr');
select set_eq(
  $$ select id from public.profiles $$,
  $$ select id from people
     where name in ('sp_mgr', 'stu_a', 'stu_b', 'stu_c', 'stu_sp', 'stu_ah', 'stu_ah2',
                    'stu_bh', 'stu_hpend', 'stu_hleft', 'stu_ch') $$,
  'gestor de SP lê os perfis ativos de SP; NÃO os de MG nem os da espera'
);

select pg_temp.login('tech');
select set_eq(
  $$ select id from public.profiles $$,
  array[pg_temp.person('tech')],
  'admin técnico lê só o próprio perfil'
);
select is_empty(
  $$ select 1 from public.profile_contacts $$,
  'admin técnico NÃO lê contatos'
);

select pg_temp.login('stu_a');
select set_eq(
  $$ select id from public.profiles $$,
  array[pg_temp.person('stu_a')],
  'membro lê só o próprio perfil (NÃO o dos colegas)'
);
select set_eq(
  $$ select profile_id from public.profile_contacts $$,
  array[pg_temp.person('stu_a')],
  'membro lê só o próprio contato'
);

select pg_temp.login('stu_wait');
select set_eq(
  $$ select id from public.profiles $$,
  array[pg_temp.person('stu_wait')],
  'quem está na espera lê só o próprio perfil'
);
select is_empty($$ select 1 from public.municipalities $$, 'quem está na espera NÃO lê municípios');
select is_empty($$ select 1 from public.unit_types $$, 'quem está na espera NÃO lê tipos de unidade');
select is_empty($$ select 1 from public.units $$, 'quem está na espera NÃO lê unidades');
select is_empty($$ select 1 from public.unit_members $$, 'quem está na espera NÃO lê nem o próprio vínculo');
select is_empty($$ select 1 from public.role_assignments $$, 'quem está na espera NÃO lê papéis');

-- Monitor de SP, mas na espera: o papel não vale
select pg_temp.login('mon_wait');
select set_eq(
  $$ select id from public.profiles $$,
  array[pg_temp.person('mon_wait')],
  'monitor na espera lê só o próprio perfil'
);
select is_empty($$ select 1 from public.profile_contacts $$, 'monitor na espera NÃO lê contatos');
select is_empty($$ select 1 from public.units $$, 'monitor na espera NÃO lê unidades');
select is_empty($$ select 1 from public.unit_members $$, 'monitor na espera NÃO lê vínculos');
select is_empty($$ select 1 from public.role_assignments $$, 'monitor na espera NÃO lê papéis, nem o próprio');
select is_empty($$ select 1 from app.my_scopes() $$, 'monitor na espera não tem escopo (my_scopes vazio)');
select is(
  app.has_scope_over('sp'::extensions.ltree, array['monitor']),
  false,
  'monitor na espera não tem escopo (has_scope_over)'
);

-- Pendente: ainda escolhe o município, mas não vê a estrutura
select pg_temp.login('stu_pend');
select isnt_empty($$ select 1 from public.municipalities $$, 'quem está pendente lê municípios (cadastro)');
select is_empty($$ select 1 from public.units $$, 'quem está pendente NÃO lê unidades');

-- Coordenador da equipe A e os vínculos de quem não está ativo
select pg_temp.login('team_a_mon');
select is_empty(
  $$ select 1 from public.unit_members
     where profile_id in (pg_temp.person('stu_wait'), pg_temp.person('stu_blocked'),
                          pg_temp.person('stu_pend'), pg_temp.person('stu_susp')) $$,
  'coordenador NÃO vê vínculo de quem está na espera, bloqueado, pendente ou suspenso'
);
select throws_ok(
  $$ update public.unit_members set member_role = 'lead' $$,
  '42501', null,
  'coordenador não altera vínculos em massa: sem grant de UPDATE'
);

reset role;
select results_eq(
  $$ select district_code, (select social_links_enc from public.profile_contacts
                            where profile_id = pg_temp.person('stu_a'))
     from public.profiles where id = pg_temp.person('stu_a') $$,
  $$ values (null::integer, null::text) $$,
  'perfil e contato do membro não foram alterados pelo coordenador'
);
select results_eq(
  $$ select p.id, c.whatsapp_hmac
     from public.profiles as p join public.profile_contacts as c on c.profile_id = p.id
     where c.whatsapp_hmac = repeat('d', 64) $$,
  $$ select pg_temp.person('team_a_mon'), repeat('d', 64) $$,
  'a gravação do coordenador pela função caiu só na linha dele'
);
select is_empty(
  $$ select 1 from public.unit_members where member_role = 'lead'
     and profile_id in (pg_temp.person('stu_wait'), pg_temp.person('stu_blocked'),
                        pg_temp.person('stu_pend'), pg_temp.person('stu_susp')) $$,
  'os vínculos de quem não está ativo não foram alterados'
);

-- Coordenador da casa 1 no ABC pela RLS (ADR 0011): os vínculos e perfis da casa no território.
-- No ABC como região ele é também monitor (#582, parte 1). Para este bloco cobrir o caminho só da casa pela
-- RLS, o ABC deixa de ser região até o fim dele: e a monitoria derivada some junto (o my_scopes vazio abaixo).
insert into public.unit_types (key, label, level) values ('zona_teste', 'Zona de teste', 2);
update public.units set type_id = (select id from public.unit_types where key = 'zona_teste') where slug = 'abc';
set local role authenticated;
select pg_temp.login('house_mon');
select set_eq(
  $$ select profile_id, house_key from public.house_members where not (profile_id = (select auth.uid()) and house_key like 'g-%') $$,
  $$ select id, 'casa-t1'::text from people where name in ('stu_ah', 'stu_bh') $$,
  'coordenador da casa 1 no ABC lê os vínculos aceitos da casa 1 de quem é do ABC e está ativo (não o histórico de outra casa)'
);
select is_empty($$ select 1 from app.my_scopes() $$,
  'coordenador de casa fora de região não tem escopo territorial: a unidade deixou de ser região, a monitoria sumiu (#582)');
select is_empty(
  $$ select 1 from public.house_members where house_key <> 'casa-t1' and not (profile_id = (select auth.uid()) and house_key like 'g-%') $$,
  'coordenador da casa 1 NÃO lê os vínculos da casa 2'
);
select set_eq(
  $$ select id from public.profiles $$,
  $$ select id from people where name in ('house_mon', 'stu_ah', 'stu_bh') $$,
  'coordenador da casa 1 lê os perfis da casa 1 no ABC, de qualquer equipe; NÃO outra casa, outra região, sem aceite nem quem não está ativo'
);
-- Formação e atividade (#304), ramo do coordenador da casa (`app.is_house_coordinator_of`): só os membros
-- da casa dele, de qualquer equipe. Fica aqui, antes dos testes que encerram vínculos de casa.
select set_eq(
  $$ select profile_id from public.profile_background $$,
  array[pg_temp.person('stu_ah'), pg_temp.person('stu_bh')],
  'coordenador da casa 1 lê a formação dos membros da casa 1 (equipes A e B); NÃO a da casa 2 nem de quem não é da casa'
);
select pg_temp.login('house2_mon');
select set_eq(
  $$ select profile_id from public.profile_background $$,
  array[pg_temp.person('stu_ah2')],
  'coordenador da casa 2 lê só a formação dos membros da casa 2'
);
-- Foto do perfil (#308, `app.can_view_photo`): a própria, ou a de perfil ativo para quem é membro de verdade
-- (casa aceita). Quem está na espera lê só a própria (e quem ainda não tem casa: profile_photo.test.sql).
select pg_temp.login('stu_ah');
select set_eq(
  $$ select profile_id from public.profile_photos $$,
  array[pg_temp.person('stu_a'), pg_temp.person('stu_ah'), pg_temp.person('stu_bh')],
  'membro ativo (casa aceita) lê a foto de perfis ativos e a própria; NÃO a de quem está na espera'
);
select pg_temp.login('stu_a');
select set_eq(
  $$ select profile_id from public.profile_photos $$,
  array[pg_temp.person('stu_a'), pg_temp.person('stu_ah'), pg_temp.person('stu_bh')],
  'outro membro ativo também lê a foto de perfis ativos (e não a de quem está na espera)'
);
select pg_temp.login('stu_wait');
select set_eq(
  $$ select profile_id from public.profile_photos $$,
  array[pg_temp.person('stu_wait')],
  'quem está na espera lê só a própria foto'
);
select pg_temp.login('house_mon');
select is_empty(
  $$ select 1 from public.unit_members $$,
  'coordenador da casa NÃO lê vínculos de território (não gerencia unidade)'
);
select is_empty(
  $$ select 1 from public.profile_contacts $$,
  'coordenador da casa NÃO lê contatos pela tabela (só por view_contact, auditado)'
);
select set_eq(
  $$ select slug from public.units $$,
  array['br', 'sp', 'abc', 'team_a', 'team_b'],
  'coordenador da casa no ABC vê o território (abaixo e o caminho até a raiz), não as vizinhas'
);
select set_eq(
  $$ select profile_id from public.role_assignments $$,
  array[pg_temp.person('house_mon')],
  'coordenador da casa lê só o próprio papel'
);
select results_eq(
  $$ select target_id, house_key from public.audit_log where event = 'house_accepted' order by 1 $$,
  $$ select id, 'casa-t1'::text from people where name in ('stu_ah', 'stu_bh') order by 1 $$,
  'coordenador da casa 1 lê house_accepted dos membros da casa 1 no ABC (#132); não outra casa, outra região nem quem saiu'
);
select is_empty(
  $$ select 1 from public.audit_log where event = 'questionnaire_consented' $$,
  'coordenador da casa NÃO lê o aceite do termo do questionário'
);
select throws_ok(
  $$ update public.house_members set accepted_at = now()
     where profile_id = pg_temp.person('stu_hpend') $$,
  '42501', 'permission denied for table house_members',
  'ninguém grava o aceite por UPDATE direto'
);
select throws_ok(
  $$ update public.house_members set house_key = 'casa-t2'
     where profile_id = pg_temp.person('stu_ah') $$,
  '42501', 'permission denied for table house_members',
  'nem troca a casa'
);
select throws_ok(
  $$ insert into public.house_members (profile_id, house_key, join_method, accepted_at)
     values (pg_temp.person('stu_a'), 'casa-t1', 'self', now()) $$,
  '42501', 'permission denied for table house_members',
  'vínculo de casa não é criado por INSERT direto (só por accept_house)'
);
select throws_ok(
  $$ insert into public.role_assignments (profile_id, role, unit_id, house_key, granted_by)
     values (pg_temp.person('outsider'), 'house_coordinator', pg_temp.unit('team_a'), 'casa-t1',
             pg_temp.person('house_mon')) $$,
  '42501', null,
  'coordenador de casa NÃO concede o papel'
);
-- O UPDATE direto acabou (#702): o encerramento é pela RPC auditada. Tentada com todo mundo, ela encerra só os
-- vínculos abertos e aceitos da casa 1 no ABC, de quem está ativo.
select throws_ok(
  $$ update public.house_members set left_at = now() $$,
  '42501', null,
  'coordenador da casa NÃO encerra vínculos pelo UPDATE direto'
);
select lives_ok(
  $$ select pg_temp.try_end(id) from people $$,
  'coordenador da casa 1 tenta encerrar o vínculo de todos pela RPC: só os do seu escopo são alcançados'
);

-- A pessoa com a casa ainda sem aceite: vê os próprios vínculos de casa
select pg_temp.login('stu_hpend');
select set_eq(
  $$ select house_key from public.house_members $$,
  array['casa-t1'],
  'a pessoa lê o próprio vínculo de casa, mesmo sem aceite'
);
select set_eq(
  $$ select slug from public.units $$,
  array[]::text[],
  'vínculo de casa sem aceite: não é membro de verdade e não vê unidade nenhuma (ADR 0017; a casa também não é unidade)'
);
select set_eq(
  $$ select key from public.houses $$,
  $$ select unnest(array['esparta', 'atenas', 'alexandria', 'siracusa', 'casa-t1', 'casa-t2', 'casa-off']) union select key from fixture_houses $$,
  'quem está ativo lê as chaves das casas (sem dado pessoal), as de fixture inclusive (conjunto rígido)'
);
select throws_ok(
  $$ insert into public.houses (key) values ('casa-nova') $$,
  '42501', null,
  'ninguém cria casa pela API'
);
-- A pessoa lê os próprios eventos de casa, não os dos outros (#132)
select pg_temp.login('stu_ah');
select set_eq(
  $$ select event from public.audit_log $$,
  array['house_accepted', 'questionnaire_consented', 'house_ended'],
  'a pessoa lê os próprios house_accepted, questionnaire_consented e o encerramento da casa (#702), e nada dos outros'
);
select pg_temp.login('stu_hwait');
select is_empty($$ select 1 from public.house_members $$, 'quem está na espera NÃO lê nem o próprio vínculo de casa');
select is_empty($$ select 1 from public.houses $$, 'quem está na espera NÃO lê as casas');

select pg_temp.login('spokes_a');
select is_empty($$ select 1 from public.house_members where not (profile_id = (select auth.uid()) and house_key like 'g-%') $$,
  'porta-voz NÃO lê vínculos de casa (não é coordenação)');

-- Gestor de SP: a coordenação territorial lê vínculos de casa (de qualquer casa) e
-- house_accepted de quem está no seu território; não o termo
select pg_temp.login('sp_mgr');
select set_eq(
  $$ select profile_id from public.house_members where not (profile_id = (select auth.uid()) and house_key like 'g-%') $$,
  -- stu_a e stu_sp (em SP) entram pela casa de fixture (ADR 0017): a leitura é rígida, só o vínculo do próprio gestor fica de fora.
  $$ select id from people where name in ('stu_ah', 'stu_ah2', 'stu_bh', 'stu_hleft', 'stu_ch', 'stu_a', 'stu_sp') $$,
  'gestor de SP lê os vínculos de casa aceitos (inclusive o histórico) de quem está em SP e ativo'
);
select set_eq(
  $$ select target_id from public.audit_log where event = 'house_accepted' $$,
  $$ select id from people where name in ('stu_ah', 'stu_ah2', 'stu_bh', 'stu_ch', 'stu_hleft') $$,
  'gestor de SP lê house_accepted de quem está em SP (#132)'
);
select is_empty(
  $$ select 1 from public.audit_log where event = 'questionnaire_consented' $$,
  'gestor NÃO lê o aceite do termo do questionário'
);
select throws_ok(
  $$ update public.house_members set left_at = now() $$,
  '42501', null,
  'gestor de SP NÃO encerra vínculos pelo UPDATE direto (#702)'
);
select lives_ok(
  $$ select pg_temp.try_end(id) from people $$,
  'gestor de SP tenta encerrar o vínculo de todos pela RPC: a casa ainda sem aceite não é alcançada'
);
-- Concessão do papel de coordenador de casa (ADR 0011 §5 e item 7): só a quem tem vínculo de casa aceito e aberto
-- com AQUELA casa e território vigente na unidade ou abaixo, seja quem for que nomeie (#540). Os vínculos de casa de
-- stu_ch e stu_hleft (equipe C, na zl) foram encerrados em massa acima: reabertos para caberem na regra.
reset role;
insert into public.house_members (profile_id, house_key, join_method, accepted_at) values
  (pg_temp.person('stu_ch'), 'casa-t1', 'self', now()),
  (pg_temp.person('stu_hleft'), 'casa-t1', 'self', now());
set local role authenticated;
select pg_temp.login('sp_mgr');
select lives_ok(
  $$ insert into public.role_assignments (profile_id, role, unit_id, house_key, granted_by)
     values (pg_temp.person('stu_ch'), 'house_coordinator', pg_temp.unit('zl'), 'casa-t1',
             pg_temp.person('sp_mgr')) $$,
  'gestor de SP concede coordenador de casa numa região do estado a quem é da casa e da região'
);
select throws_ok(
  $$ insert into public.role_assignments (profile_id, role, unit_id, house_key, granted_by)
     values (pg_temp.person('stu_c'), 'house_coordinator', pg_temp.unit('zl'), 'casa-t1',
             pg_temp.person('sp_mgr')) $$,
  '42501', null,
  'gestor de SP NÃO concede, numa região abaixo, a quem não é da casa (#540)'
);
select throws_ok(
  $$ insert into public.role_assignments (profile_id, role, unit_id, house_key, granted_by)
     values (pg_temp.person('stu_ch'), 'house_coordinator', pg_temp.unit('zl'), 'casa-t2',
             pg_temp.person('sp_mgr')) $$,
  '42501', null,
  'a mesma pessoa NÃO coordena uma casa que não é a dela (#540)'
);
select throws_ok(
  $$ insert into public.role_assignments (profile_id, role, unit_id, house_key, granted_by)
     values (pg_temp.person('stu_bh'), 'house_coordinator', pg_temp.unit('zl'), 'casa-t1',
             pg_temp.person('sp_mgr')) $$,
  '42501', null,
  'gestor de SP NÃO concede na zl a quem é da casa mas de outra região (#540)'
);
select lives_ok(
  $$ insert into public.role_assignments (profile_id, role, unit_id, house_key, granted_by)
     values (pg_temp.person('stu_hleft'), 'house_coordinator', pg_temp.unit('zl'), 'casa-t1',
             pg_temp.person('sp_mgr')) $$,
  'pode haver mais de um coordenador da mesma casa no mesmo território'
);
select throws_ok(
  $$ insert into public.role_assignments (profile_id, role, unit_id, house_key, granted_by)
     values (pg_temp.person('stu_ch'), 'house_coordinator', pg_temp.unit('zl'), 'casa-t1',
             pg_temp.person('sp_mgr')) $$,
  '23505', null,
  'o mesmo papel ativo (pessoa, casa e território) não se repete'
);
-- A restrição de tabela, sem a RLS (que já recusaria pela regra da casa).
reset role;
select throws_ok(
  $$ insert into public.role_assignments (profile_id, role, unit_id, granted_by)
     values (pg_temp.person('stu_c'), 'house_coordinator', pg_temp.unit('zl'),
             pg_temp.person('sp_mgr')) $$,
  '23514', null,
  'coordenador de casa sem casa é recusado'
);
set local role authenticated;
select pg_temp.login('sp_mgr');
select throws_ok(
  $$ insert into public.role_assignments (profile_id, role, unit_id, house_key, granted_by)
     values (pg_temp.person('stu_c'), 'monitor', pg_temp.unit('zl'), 'casa-t1',
             pg_temp.person('sp_mgr')) $$,
  '23514', null,
  'casa em outro papel é recusada'
);
select throws_ok(
  $$ insert into public.role_assignments (profile_id, role, unit_id, house_key, granted_by)
     values (pg_temp.person('stu_c'), 'house_coordinator', pg_temp.unit('team_c'), 'casa-off',
             pg_temp.person('sp_mgr')) $$,
  '42501', null,
  'coordenador de casa inativa é recusado'
);
select throws_ok(
  $$ insert into public.role_assignments (profile_id, role, unit_id, house_key, granted_by)
     values (pg_temp.person('stu_c'), 'house_coordinator', pg_temp.unit('team_c'), 'casa-inexistente',
             pg_temp.person('sp_mgr')) $$,
  '42501', null,
  'coordenador de casa inexistente é recusado'
);
select throws_ok(
  $$ insert into public.role_assignments (profile_id, role, unit_id, house_key, granted_by)
     values (pg_temp.person('stu_c'), 'house_coordinator', pg_temp.unit('team_c'), 'casa-t1',
             pg_temp.person('sp_mgr')) $$,
  '42501', null,
  'coordenador de casa numa equipe é recusado, mesmo com a casa aberta (#540)'
);
select throws_ok(
  $$ insert into public.role_assignments (profile_id, role, unit_id, house_key, granted_by)
     values (pg_temp.person('stu_c'), 'house_coordinator', pg_temp.unit('sp'), 'casa-t1',
             pg_temp.person('sp_mgr')) $$,
  '42501', null,
  'gestor de SP NÃO concede coordenador de casa no próprio estado a quem não é da casa (#540)'
);
select lives_ok(
  $$ insert into public.role_assignments (profile_id, role, unit_id, house_key, granted_by)
     values (pg_temp.person('stu_ch'), 'house_coordinator', pg_temp.unit('sp'), 'casa-t1',
             pg_temp.person('sp_mgr')) $$,
  'gestor de SP concede coordenador de casa no próprio estado a quem é da casa e do estado (#540)'
);
select throws_ok(
  $$ insert into public.role_assignments (profile_id, role, unit_id, house_key, granted_by)
     values (pg_temp.person('stu_mh'), 'house_coordinator', pg_temp.unit('mg'), 'casa-t1',
             pg_temp.person('sp_mgr')) $$,
  '42501', null,
  'gestor de SP NÃO concede coordenador de casa em outro estado'
);
select throws_ok(
  $$ insert into public.role_assignments (profile_id, role, unit_id, house_key, granted_by)
     values (pg_temp.person('sp_mgr'), 'house_coordinator', pg_temp.unit('zl'), 'casa-t1',
             pg_temp.person('sp_mgr')) $$,
  '42501', null,
  'gestor de SP NÃO se concede coordenador de casa'
);
select throws_ok(
  $$ insert into public.role_assignments (profile_id, role, unit_id, house_key, granted_by)
     values (pg_temp.person('stu_c'), 'house_coordinator', pg_temp.unit('central'), 'casa-t1',
             pg_temp.person('sp_mgr')) $$,
  '42501', null,
  'gestor de SP NÃO concede coordenador de casa em MG'
);
select lives_ok(
  $$ update public.role_assignments set revoked_at = now()
     where role = 'house_coordinator' and profile_id = pg_temp.person('stu_hleft') $$,
  'gestor de SP revoga um coordenador de casa abaixo dele'
);
select lives_ok(
  $$ update public.role_assignments set revoked_at = now()
     where role = 'house_coordinator' and profile_id in (pg_temp.person('house_nat'), pg_temp.person('house_mg')) $$,
  'gestor de SP tenta revogar coordenadores de casa na raiz e em MG: não alcança linha nenhuma'
);

reset role;
select set_eq(
  $$ select profile_id from public.house_members where left_at is not null and ended_by = pg_temp.person('house_mon') $$,
  $$ select id from people where name in ('stu_ah', 'stu_bh') $$,
  'o coordenador da casa 1 encerrou só os vínculos do seu escopo, e ficou registrado como quem encerrou'
);
select is(
  (select left_at from public.house_members where profile_id = pg_temp.person('stu_hpend')),
  null,
  'a casa sem aceite não foi encerrada pela coordenação'
);
select is_empty(
  $$ select 1 from public.house_members
     where left_at is not null and ended_by is not null
       and ended_by = pg_temp.person('house_mon')
       and profile_id in (select id from people where name in ('stu_ah2', 'stu_ch', 'stu_mh', 'stu_hpend',
                                                               'stu_hsusp', 'stu_hwait', 'stu_h')) $$,
  'outra casa, outra região, outro estado, sem aceite, sem território e quem não está ativo: nada foi encerrado'
);
-- O ABC volta a ser região (fim do bloco do caminho só da casa).
update public.units set type_id = (select id from public.unit_types where key = 'region') where slug = 'abc';
select results_eq(
  $$ select profile_id, revoked_at is not null from public.role_assignments
     where role = 'house_coordinator'
       and profile_id in (pg_temp.person('stu_hleft'), pg_temp.person('house_nat'), pg_temp.person('house_mg'))
     order by 1 $$,
  $$ values (pg_temp.person('stu_hleft'), true), (pg_temp.person('house_nat'), false),
            (pg_temp.person('house_mg'), false) $$,
  'o gestor de SP revogou só o coordenador de casa abaixo dele'
);

-- Revogar o coordenador NACIONAL de casa (revisão do #141, M1). Quem concedeu exclui a conta
-- (granted_by vira nulo) e não há ninguém acima da raiz: o manager ativo da raiz revoga.
reset role;
insert into public.role_assignments (profile_id, role, unit_id, house_key, granted_by)
values (pg_temp.person('stu_a'), 'house_coordinator', pg_temp.unit('br'), 'casa-t1',
        pg_temp.person('gone_granter'));
delete from auth.users where id = pg_temp.person('gone_granter');
select is(
  (select granted_by from public.role_assignments
   where profile_id = pg_temp.person('stu_a') and role = 'house_coordinator'),
  null,
  'quem concedeu o coordenador nacional excluiu a conta: granted_by ficou nulo'
);
-- Neste ponto a raiz não tem manager ativo (revogados acima); root_mgr2 passa a ser.
insert into public.role_assignments (profile_id, role, unit_id)
values (pg_temp.person('root_mgr2'), 'manager', pg_temp.unit('br'));
-- (ADR 0017) o novo manager da raiz também precisa da casa aceita para valer como membro.
insert into public.houses (key, active) values ('g-root2', true) on conflict do nothing;
insert into fixture_houses values ('g-root2') on conflict do nothing;
insert into public.house_members (profile_id, house_key, join_method, accepted_at) values (pg_temp.person('root_mgr2'), 'g-root2', 'self', now()) on conflict do nothing;
set local role authenticated;
select pg_temp.login('sp_mgr');
select lives_ok(
  $$ update public.role_assignments set revoked_at = now()
     where role = 'house_coordinator' and unit_id = pg_temp.unit('br') $$,
  'gestor de SP tenta revogar coordenadores nacionais de casa: não alcança linha nenhuma'
);
select pg_temp.login('root_mgr2');
select lives_ok(
  $$ update public.role_assignments set revoked_at = now()
     where role = 'house_coordinator' and unit_id = pg_temp.unit('br')
       and profile_id in (pg_temp.person('stu_a'), pg_temp.person('house_nat')) $$,
  'o manager da raiz revoga coordenadores nacionais de casa que não concedeu (inclusive com granted_by nulo)'
);
reset role;
select results_eq(
  $$ select profile_id, revoked_at is not null from public.role_assignments
     where role = 'house_coordinator' and unit_id = pg_temp.unit('br')
       and profile_id in (pg_temp.person('stu_a'), pg_temp.person('house_nat'), pg_temp.person('house_wait'))
     order by 1 $$,
  $$ values (pg_temp.person('stu_a'), true), (pg_temp.person('house_nat'), true),
            (pg_temp.person('house_wait'), false) $$,
  'só os dois coordenadores nacionais escolhidos foram revogados, pelo manager da raiz (não pelo de SP)'
);

-- Lista de autorizados e HMACs da espera (#26): nenhum papel lê pela API
set local role authenticated;
select pg_temp.login('nat_mgr');
select throws_ok($$ select 1 from public.access_allowlist $$, '42501', null,
  'gestor nacional NÃO lê a lista de autorizados');
select throws_ok($$ select 1 from public.access_waitlist_hmac $$, '42501', null,
  'gestor nacional NÃO lê os HMACs da espera');
select pg_temp.login('tech');
select throws_ok($$ select 1 from public.access_waitlist_hmac $$, '42501', null,
  'admin técnico NÃO lê os HMACs da espera');
select pg_temp.login('stu_wait');
select throws_ok($$ select 1 from public.access_waitlist_hmac $$, '42501', null,
  'quem está na espera NÃO lê os HMACs da espera');

-- Tentativas de WhatsApp repetido (#127): só `save_own_profile` usa; nenhum papel lê pela API,
-- nem o gestor nacional, nem o admin técnico, nem a própria pessoa.
select pg_temp.login('nat_mgr');
select throws_ok($$ select 1 from app.profile_save_attempts $$, '42501', null,
  'gestor nacional NÃO lê as tentativas de WhatsApp repetido');
select pg_temp.login('tech');
select throws_ok($$ select 1 from app.profile_save_attempts $$, '42501', null,
  'admin técnico NÃO lê as tentativas de WhatsApp repetido');
select pg_temp.login('team_a_mon');
select throws_ok($$ delete from app.profile_save_attempts $$, '42501', null,
  'coordenador NÃO apaga tentativas (nem para liberar o limite de um membro)');

-- "Baixar meus dados" (#20): escopo não alcança a exportação. Quem gerencia todo mundo
-- recebe só os próprios vínculos e papéis; nunca os de quem está no seu escopo.
set local role authenticated;
select pg_temp.login('nat_mgr');
select is(
  (select jsonb_array_length(d->'memberships') || '/' || jsonb_array_length(d->'roles') || '/'
          || (d->'roles'->0->>'unit_name') from public.export_own_data() as d),
  '0/1/br',
  'gestor nacional exporta só o próprio papel, sem os vínculos de quem está no escopo'
);
select pg_temp.login('team_a_mon');
select is(
  (select jsonb_array_length(d->'memberships') || '/' || (d->'roles'->0->>'role')
     from public.export_own_data() as d),
  '0/monitor',
  'monitor da equipe NÃO recebe os vínculos dos alunos da equipe na exportação'
);

-- "Excluir minha conta" (#18): a função só apaga a conta de quem chama (não recebe alvo) e
-- exige login recente. Nem o gestor nacional apaga a conta ou o perfil de alguém do escopo.
select pg_temp.login('nat_mgr');
select throws_ok(
  $$ delete from public.profiles where id = (select pg_temp.person('stu_a')) $$,
  '42501', null,
  'gestor nacional NÃO apaga o perfil de um aluno do escopo'
);
select throws_ok(
  $$ select public.delete_own_account() $$,
  'PT401', null,
  'gestor nacional sem login recente NÃO exclui nem a própria conta'
);

-- Formação e atividade (#304, `app.can_view_background`): dono e coordenação do escopo, só de perfil ativo
reset role;
set local role authenticated;
select pg_temp.login('stu_a');
select set_eq(
  $$ select profile_id from public.profile_background $$,
  array[pg_temp.person('stu_a')],
  'membro lê só a própria formação e atividade'
);
select pg_temp.login('team_a_mon');
select set_eq(
  $$ select profile_id from public.profile_background $$,
  array[pg_temp.person('stu_a'), pg_temp.person('stu_ah'), pg_temp.person('stu_ah2')],
  'monitor da equipe A lê a formação de quem é da equipe A (e só dela)'
);
select pg_temp.login('sp_mgr');
select set_eq(
  $$ select profile_id from public.profile_background $$,
  array[pg_temp.person('stu_a'), pg_temp.person('stu_b'), pg_temp.person('stu_ah'), pg_temp.person('stu_ah2'), pg_temp.person('stu_bh')],
  'gestor de SP lê a de membros ativos de SP; NÃO a de quem está na espera'
);
select pg_temp.login('mg_mgr');
select is_empty(
  $$ select 1 from public.profile_background $$,
  'gestor de OUTRO estado (fora do escopo) NÃO lê'
);
select pg_temp.login('spokes_a');
select is_empty($$ select 1 from public.profile_background $$, 'porta-voz NÃO lê');
select pg_temp.login('tech');
select is_empty($$ select 1 from public.profile_background $$, 'admin técnico NÃO lê');

-- Visitante anônimo
set local role anon;
set local request.jwt.claims to '{"role": "anon"}';
select throws_ok(
  $$ select 1 from public.units $$,
  '42501', null,
  'visitante anônimo não lê unidades'
);
select throws_ok(
  $$ select 1 from public.profiles $$,
  '42501', null,
  'visitante anônimo não lê perfis'
);
select throws_ok(
  $$ select 1 from public.profile_contacts $$,
  '42501', null,
  'visitante anônimo não lê contatos'
);
select throws_ok(
  $$ select 1 from public.profile_background $$,
  '42501', null,
  'visitante anônimo não lê formação e atividade'
);
select throws_ok(
  $$ select 1 from public.profile_photos $$,
  '42501', null,
  'visitante anônimo não lê fotos'
);

select throws_ok(
  $$ select public.export_own_data() $$,
  '42501', null,
  'visitante anônimo NÃO exporta dados'
);
select throws_ok(
  $$ select public.delete_own_account() $$,
  '42501', null,
  'visitante anônimo NÃO exclui conta'
);

reset role;
-- O líder (marca no vínculo, ADR 0019) conduz só a própria equipe, sem virar papel.
update public.unit_members set member_role = 'lead' where profile_id = pg_temp.person('stu_a') and left_at is null;
-- Casa aceita de novo (ADR 0017): as seções acima encerraram a dele.
insert into public.house_members (profile_id, house_key, join_method, accepted_at)
values (pg_temp.person('stu_a'), 'casa-t1', 'self', now());
set local role authenticated;
select pg_temp.login('stu_a');
select ok(app.can_run_team(pg_temp.unit('team_a')), 'o líder conduz as missões da própria equipe');
select ok(not app.can_run_team(pg_temp.unit('team_b')), 'o líder NÃO conduz outra equipe');
select ok(not app.can_manage_unit(pg_temp.unit('team_a')), 'ser líder NÃO dá gestão da equipe');
reset role;

-- O papel do ABC foi revogado mais acima: volta antes dos casos de cobertura e de área, senão o negativo do
-- gestor da própria região rodaria sem papel e não provaria nada.
insert into public.role_assignments (profile_id, role, unit_id) values (pg_temp.person('abc_mgr'), 'manager', pg_temp.unit('abc'));

-- Cobertura das regiões (#528, ADR 0020): só o gestor do estado da região, ou acima, redesenha.
set local role authenticated;
select pg_temp.login('sp_mgr');
select ok(app.can_set_coverage(pg_temp.unit('abc')), 'o gestor estadual redesenha a região do seu estado');
select pg_temp.login('root_mgr2');  -- o manager da raiz vigente nesta altura do arquivo
select ok(app.can_set_coverage(pg_temp.unit('abc')), 'o gestor nacional redesenha qualquer região');
select pg_temp.login('abc_mgr');
select ok(app.can_manage_unit(pg_temp.unit('abc')), 'o gestor da região tem o papel de volta (o negativo abaixo vale)');
select ok(not app.can_set_coverage(pg_temp.unit('abc')), 'o gestor da própria região NÃO redesenha');
select pg_temp.login('mg_mgr');
select ok(not app.can_set_coverage(pg_temp.unit('abc')), 'gestor de outro estado NÃO redesenha (fora do escopo)');
select pg_temp.login('team_a_mon');
select ok(not app.can_set_coverage(pg_temp.unit('abc')), 'monitor NÃO redesenha');
-- Onde se cria equipe (#528, ADR 0020 §6): estadual só o manager do estado; nacional só o da raiz.
select pg_temp.login('sp_mgr');
select ok(app.can_create_team_under(pg_temp.unit('sp')), 'o gestor estadual cria equipe estadual');
select ok(not app.can_create_team_under(pg_temp.unit('br')), 'o gestor estadual NÃO cria equipe nacional');
select pg_temp.login('root_mgr2');
select ok(app.can_create_team_under(pg_temp.unit('br')), 'o gestor nacional cria equipe nacional');
select pg_temp.login('sp_mgr');
select ok(app.can_create_team_under(pg_temp.unit('abc')), 'quem coordena a região (aqui, o estadual) cria equipe nela');
select pg_temp.login('team_a_mon');
select ok(not app.can_create_team_under(pg_temp.unit('sp')), 'monitor de equipe NÃO cria equipe estadual');
reset role;

-- Criar região (#528, PR 4a): só o manager do estado ou acima. O id de SP fica guardado antes, porque quem é de outro
-- estado não enxerga a unidade pela RLS (e a recusa tem de ser por escopo, não por estado inexistente).
create temp table sp_unit as select pg_temp.unit('sp') as id;
grant select on sp_unit to authenticated;
set local role authenticated;
select pg_temp.login('sp_mgr');
select lives_ok($$ select public.create_region((select id from sp_unit), 'Região da matriz') $$, 'o gestor estadual cria região no seu estado');
select pg_temp.login('root_mgr2');
select lives_ok($$ select public.create_region((select id from sp_unit), 'Região da nacional') $$, 'o gestor nacional cria região em qualquer estado');
select pg_temp.login('abc_mgr');
select throws_ok($$ select public.create_region((select id from sp_unit), 'Região do regional') $$, '42501', null, 'o coordenador regional NÃO cria região');
select pg_temp.login('mg_mgr');
select throws_ok($$ select public.create_region((select id from sp_unit), 'Região de fora') $$, '42501', null, 'gestor de outro estado NÃO cria região (fora do escopo)');
select pg_temp.login('team_a_mon');
select throws_ok($$ select public.create_region((select id from sp_unit), 'Região do monitor') $$, '42501', null, 'monitor NÃO cria região');
reset role;

-- Cobertura do estado inteiro (#541): a mesma regra de `app.can_set_coverage`, região por região do pedido. Só prévia
-- (p_dry_run), para não mexer na cobertura que os casos abaixo usam.
create temp table abc_unit as select pg_temp.unit('abc') as id;
grant select on abc_unit to authenticated;
create function pg_temp.state_coverage_preview() returns jsonb language sql as $$
  select public.set_state_coverage((select id from sp_unit),
    jsonb_build_object((select id from abc_unit)::text, jsonb_build_object('municipalities', '[]'::jsonb)),
    public.state_coverage_version((select id from sp_unit)), '{}', true)
$$;
set local role authenticated;
select pg_temp.login('sp_mgr');
select lives_ok($$ select pg_temp.state_coverage_preview() $$, 'o gestor estadual redesenha as regiões do seu estado');
select pg_temp.login('root_mgr2');
select lives_ok($$ select pg_temp.state_coverage_preview() $$, 'o gestor nacional redesenha as regiões de qualquer estado');
select pg_temp.login('abc_mgr');
select throws_ok($$ select pg_temp.state_coverage_preview() $$, '42501', null, 'o coordenador regional NÃO redesenha o estado');
select pg_temp.login('mg_mgr');
select throws_ok($$ select pg_temp.state_coverage_preview() $$, '42501', null, 'gestor de outro estado NÃO redesenha (fora do escopo)');
select pg_temp.login('team_a_mon');
select throws_ok($$ select pg_temp.state_coverage_preview() $$, '42501', null, 'monitor NÃO redesenha o estado');
-- A versão da cobertura do estado (o Salvar do mapa a devolve): só quem redesenha o estado a lê.
select pg_temp.login('sp_mgr');
select lives_ok($$ select public.state_coverage_version((select id from sp_unit)) $$, 'o gestor estadual lê a versão da cobertura do seu estado');
select pg_temp.login('abc_mgr');
select throws_ok($$ select public.state_coverage_version((select id from sp_unit)) $$, '42501', null, 'o coordenador regional NÃO lê a versão do estado');
select pg_temp.login('mg_mgr');
select throws_ok($$ select public.state_coverage_version((select id from sp_unit)) $$, '42501', null, 'gestor de outro estado NÃO lê a versão');
select pg_temp.login('team_a_mon');
select throws_ok($$ select public.state_coverage_version((select id from sp_unit)) $$, '42501', null, 'monitor NÃO lê a versão do estado');
reset role;

-- Visibilidade pela área (#528, parte 3c): `stu_area` está numa equipe estadual (sob SP) e mora no município que a
-- região ABC cobre. A coordenação do ABC vê e acompanha; não age. Outro estado não vê.
insert into people values ('stu_area', '00000000-0000-0000-0000-0000005280c1');
insert into public.unit_coverage (unit_id, municipality_code) values (pg_temp.unit('abc'), 3547809);
insert into auth.users (id) values (pg_temp.person('stu_area'));
insert into public.profiles (id, display_name_enc, municipality_code, consent_version)
values (pg_temp.person('stu_area'), 'v1.AAAAAAAAAAAAAAAA.BBBBBBBBBBBBBBBBBBBBBB', 3547809, 'v1');
update public.profiles set access_status = 'active', status = 'active' where id = pg_temp.person('stu_area');
insert into public.consent_acceptances (user_id, version) values (pg_temp.person('stu_area'), app.current_consent_version());
insert into public.house_members (profile_id, house_key, join_method, accepted_at)
values (pg_temp.person('stu_area'), 'casa-t1', 'self', now());
select pg_temp.add_unit('team', 'sp', 'team_sp');
update public.unit_members set left_at = now(), left_reason = 'moved' where profile_id = pg_temp.person('stu_area') and left_at is null;
insert into public.unit_members (unit_id, profile_id)
values ((select id from public.units where slug = 'team_sp'), pg_temp.person('stu_area'));
set local role authenticated;
select pg_temp.login('abc_mgr');
select ok(app.can_view_profile(pg_temp.person('stu_area')), 'a coordenação do ABC vê quem está em equipe estadual na sua área');
select ok(app.can_view_contact(pg_temp.person('stu_area'), 'whatsapp'), 'e o contato');
select ok(not app.can_block_member(pg_temp.person('stu_area')), 'mas NÃO bloqueia (agir fica com quem coordena a equipe)');
select pg_temp.login('mg_mgr');
select ok(not app.can_view_profile(pg_temp.person('stu_area')), 'gestor de outro estado NÃO vê (fora do escopo)');
select ok(not app.can_read_audit('member_moved', pg_temp.person('stu_area')), 'nem lê o rastro (fora do escopo)');

-- "Reportar problema" (#604): a fila é só do tech_admin ativo; papel de gestão não basta.
select pg_temp.login('tech');
select ok(app.can_read_problem_reports(), 'o tech_admin lê os relatos de problema');
select pg_temp.login('nat_mgr');
select ok(not app.can_read_problem_reports(), 'o gestor da raiz não lê (fora do escopo)');
select pg_temp.login('tech_rev');
select ok(not app.can_read_problem_reports(), 'tech_admin revogado não lê');
reset role;

-- Pedido de troca de equipe (#607): a pessoa e a coordenação da equipe atual veem e decidem; fora do escopo, não.
update public.cycle_windows set swap_mode = 'open' where singleton;
set local role authenticated;
select pg_temp.login('stu_a');
select lives_ok($$ select public.request_team_swap(null) $$, 'o membro da equipe A pede troca na janela aberta');
reset role;
create temp table swap_req as select id from public.team_swap_requests where profile_id = pg_temp.person('stu_a');
grant select on swap_req to authenticated;
set local role authenticated;
select pg_temp.login('stu_b');
select is((select count(*)::int from public.team_swap_requests), 0, 'membro de outra equipe NÃO vê o pedido');
select pg_temp.login('abc_mgr');
select is((select count(*)::int from public.team_swaps_to_decide()), 1, 'a coordenação do ABC vê o pedido na fila');
select is((select count(*)::int from public.team_swap_requests), 1, 'e na tabela');
select pg_temp.login('mg_mgr');
select is((select count(*)::int from public.team_swaps_to_decide()), 0, 'gestor de outro estado NÃO vê (fora do escopo)');
select throws_ok(
  format('select public.decide_team_swap(%L, %L)', (select id from swap_req), 'refuse'),
  'PT422', 'team_swap_unavailable', 'nem decide (fora do escopo, resposta neutra)');
reset role;

-- Novidades (#307, ADR 0022): o gestor publica no próprio escopo; fora dele, ninguém arquiva, publica como casa nem marca
-- como lida o que não vê.
set local role authenticated;
select pg_temp.login('abc_mgr');
select lives_ok($$ select public.publish_news(pg_temp.unit('abc'), 'Aviso do ABC', 'Texto curto.') $$, 'o gestor do ABC publica no ABC');
reset role;
create temp table abc_news as select id from public.news where title = 'Aviso do ABC';
grant select on abc_news to authenticated;
set local role authenticated;
select pg_temp.login('mg_mgr');
select throws_ok(format('select public.archive_news(%L)', (select id from abc_news)), '42501', null,
  'gestor de outro estado NÃO arquiva a novidade do ABC');
select throws_ok($$ select public.publish_news(pg_temp.unit('mg'), 'Da casa', 'Texto.', null, null, 'atenas') $$, '42501', null,
  'gestor NÃO publica como casa (só o líder dela)');
select throws_ok(format('select public.mark_news_read(%L)', (select id from abc_news)), 'PT422', 'news_unavailable',
  'nem marca como lida o que não vê');
select is((select count(*)::int from public.news_reads), 0, 'e não vê leitura de ninguém');
reset role;

-- Bloqueado que exclui a conta (#703): só a própria conta, e a lista só muda se ela está bloqueada (o caso inteiro está
-- em blocked_delete_account.test.sql). Fora disso, negado: o anônimo não chama, e a conta ativa não mexe na lista.
create temp table allowlist_before as
  select count(*)::int as n, coalesce(min(email_hmac), repeat('b', 64)) as sample from public.access_allowlist;
grant select on allowlist_before to authenticated;
set local role anon;
select throws_ok($$ select public.delete_own_account(repeat('a', 64)) $$, '42501', null, 'anônimo NÃO exclui conta nem mexe na lista');
set local role authenticated;
select pg_temp.login('outsider');
select throws_ok(format('select public.delete_own_account(%L)', (select sample from allowlist_before)), 'PT401', null,
  'conta ativa sem login recente NÃO exclui, e o HMAC de outra pessoa não tira ninguém da lista');
reset role;
select is((select count(*)::int from public.access_allowlist), (select n from allowlist_before), 'a lista de autorizados continua igual');

-- Cursos da casa (#740, ADR 0026): o líder cria só para a própria casa e unidade, o de outra casa não edita, e os
-- detalhes (com o link da aula online) não se leem direto.
set local role authenticated;
select pg_temp.login('house_mon');
select lives_ok($$ select public.create_course(pg_temp.unit('abc'), 'casa-t1', 'Curso da casa', null, current_date + 7, 'video', 'unit',
  'https://youtu.be/abc123', null, null, null) $$, 'o líder da casa 1 no ABC cria curso da própria casa');
select pg_temp.login('house_mg');
select throws_ok($$ select public.create_course(pg_temp.unit('abc'), 'casa-t1', 'Curso da casa', null, current_date + 7, 'video', 'unit',
  'https://youtu.be/abc123', null, null, null) $$, '42501', null, 'líder da mesma casa em outra unidade NÃO cria no ABC (fora do escopo)');
select pg_temp.login('house2_mon');
select throws_ok(format('select public.update_course(%L, %L, null, current_date + 7, %L, %L, %L, null, null, null)',
  (select a.id from public.activities as a where a.title = 'Curso da casa'), 'Outro', 'video', 'unit', 'https://youtu.be/x'),
  '42501', null, 'líder de outra casa NÃO edita o curso (fora do escopo)');
select throws_ok($$ select count(*) from public.activity_courses $$, '42501', null, 'ninguém lê os detalhes do curso direto pela API');
reset role;
-- O curso aberto vai a Novidades (#746) de quem ele alcança e não é da casa de origem; a tela o deriva desta leitura.
-- Pessoas próprias: as de cima já tiveram a casa encerrada nos blocos anteriores.
insert into people values
  ('curso_h1', '00000000-0000-0000-0000-000000074601'),  -- casa de origem, no ABC
  ('curso_h2', '00000000-0000-0000-0000-000000074602'),  -- outra casa, no ABC
  ('curso_mg', '00000000-0000-0000-0000-000000074603');  -- outra casa, em MG
insert into auth.users (id) select id from people where name like 'curso\__%';
insert into public.profiles (id, display_name_enc, municipality_code, consent_version)
select id, 'v1.AAAAAAAAAAAAAAAA.BBBBBBBBBBBBBBBBBBBBBB', 3550308, 'v1' from people where name like 'curso\__%';
update public.profiles set access_status = 'active', status = 'active' where id in (select id from people where name like 'curso\__%');
insert into public.consent_acceptances (user_id, version) select id, app.current_consent_version() from people where name like 'curso\__%';
insert into public.house_members (profile_id, house_key, join_method, accepted_at)
select id, case name when 'curso_h1' then 'casa-t1' else 'casa-t2' end, 'self', now() from people where name like 'curso\__%';
update public.unit_members set left_at = now(), left_reason = 'moved'
where profile_id in (select id from people where name like 'curso\__%') and left_at is null;
insert into public.unit_members (unit_id, profile_id)
select pg_temp.unit(case name when 'curso_mg' then 'central' else 'abc' end), id from people where name like 'curso\__%';
set local role authenticated;
select pg_temp.login('curso_h2');
select is((select required from public.house_courses() where title = 'Curso da casa'), false, 'outra casa do ABC recebe o curso aberto, como optativo');
select pg_temp.login('curso_h1');
select is((select required from public.house_courses() where title = 'Curso da casa'), true, 'a casa de origem o recebe como obrigatório (sem aviso)');
select pg_temp.login('curso_mg');
select ok(app.is_active_member() and not exists (select 1 from public.house_courses() where title = 'Curso da casa'),
  'membro ativo de MG NÃO recebe o curso do ABC (fora do escopo)');
reset role;

-- Links das redes (#742, ADR 0027): a fila da atividade é lida por quem não confirma (monitor, gestor de região); os
-- links não saem nela nem pela função de leitura para esses papéis.
set local role authenticated;
select pg_temp.login('team_a_mon');
select throws_ok(format('select * from public.activity_response_links_for(%L, %L)',
  (select a.id from public.activities as a where a.title = 'Curso da casa'), pg_temp.person('stu_ah')),
  '42501', null, 'monitor NÃO lê os links das redes de ninguém');
select pg_temp.login('abc_mgr');
select throws_ok(format('select * from public.activity_response_links_for(%L, %L)',
  (select a.id from public.activities as a where a.title = 'Curso da casa'), pg_temp.person('stu_ah')),
  '42501', null, 'gestor de região NÃO lê os links das redes de ninguém');
reset role;

-- Habilidades e portfólio no perfil (#305, ADR 0007 §5.1): fora do escopo, só com a escolha da pessoa. Pessoas próprias.
insert into people values
  ('perfil_abc', '00000000-0000-0000-0000-000000305101'),
  ('perfil_mg',  '00000000-0000-0000-0000-000000305102');
insert into auth.users (id) select id from people where name like 'perfil\__%';
insert into public.profiles (id, display_name_enc, municipality_code, consent_version)
select id, 'v1.AAAAAAAAAAAAAAAA.BBBBBBBBBBBBBBBBBBBBBB', 3550308, 'v1' from people where name like 'perfil\__%';
update public.profiles set access_status = 'active', status = 'active' where id in (select id from people where name like 'perfil\__%');
insert into public.consent_acceptances (user_id, version) select id, app.current_consent_version() from people where name like 'perfil\__%';
insert into public.house_members (profile_id, house_key, join_method, joined_at, accepted_at)
select id, 'casa-t1', 'self', now() - interval '8 days', now() - interval '8 days' from people where name like 'perfil\__%';
update public.unit_members set left_at = now(), left_reason = 'moved'
where profile_id in (select id from people where name like 'perfil\__%') and left_at is null;
insert into public.unit_members (unit_id, profile_id)
select pg_temp.unit(case name when 'perfil_mg' then 'central' else 'abc' end), id from people where name like 'perfil\__%';
insert into public.portfolio_items (profile_id, url_enc, kind, title, position)
values (pg_temp.person('perfil_abc'), 'v1.AAAAAAAAAAAAAAAA.CCCCCCCCCCCCCCCCCCCCCC', 'video', 'Item', 1);
set local role authenticated;
select pg_temp.login('perfil_mg');
select is((select count(*)::int from public.profile_portfolio_of(pg_temp.person('perfil_abc'))), 0, 'membro de MG NÃO vê o portfólio de quem é do ABC (fora do escopo)');
select pg_temp.login('perfil_abc');
select public.set_profile_item_visibility('portfolio', 'team_house');
select pg_temp.login('perfil_mg');
select is((select count(*)::int from public.profile_portfolio_of(pg_temp.person('perfil_abc'))), 0, 'nem com "equipe e casa": mesma casa, outro estado');
select pg_temp.login('perfil_abc');
select public.set_profile_item_visibility('portfolio', 'members');
select pg_temp.login('perfil_mg');
select is((select count(*)::int from public.profile_portfolio_of(pg_temp.person('perfil_abc'))), 1, 'com "todos os membros", vê');
select is((select count(*)::int from public.profile_skills_of(pg_temp.person('perfil_abc'))), 0, 'e abrir o portfólio NÃO abre as habilidades');
reset role;

-- Remanejamento (#743, ADR 0028): só o manager do estado (origem e destino) e a Nacional. Monitor, gestor de região,
-- líder de casa e o manager de outro estado não remanejam.
create temp table relocation_ids as select pg_temp.person('stu_ah') as person, pg_temp.unit('sp') as unit;
grant select on relocation_ids to authenticated;
set local role authenticated;
select pg_temp.login('team_a_mon');
select throws_ok((select format('select public.relocate_person(%L, %L)', r.person, r.unit) from relocation_ids as r),
  '42501', null, 'team_a_mon NÃO remaneja');
select pg_temp.login('abc_mgr');
select throws_ok((select format('select public.relocate_person(%L, %L)', r.person, r.unit) from relocation_ids as r),
  '42501', null, 'abc_mgr NÃO remaneja');
select pg_temp.login('house_mon');
select throws_ok((select format('select public.relocate_person(%L, %L)', r.person, r.unit) from relocation_ids as r),
  '42501', null, 'house_mon NÃO remaneja');
select pg_temp.login('mg_mgr');
select throws_ok((select format('select public.relocate_person(%L, %L)', r.person, r.unit) from relocation_ids as r),
  '42501', null, 'mg_mgr NÃO remaneja');
reset role;

-- Pontos (#32, ADR 0006): o extrato inteiro é da pessoa e de quem é monitor ou gestor NOMEADO acima dela (`see`); corrigir é
-- só do gestor sobre a unidade do lançamento, nunca o próprio (`adjust`); o líder vê só o creditado à casa dele, no
-- território dele (`leads`). As funções não têm EXECUTE pela API: rodam aqui como dono, com o JWT de cada ator.
-- Na raiz, `root_mgr2`: o papel de `nat_mgr` foi revogado nas seções acima.
create temp table points_matrix (kind text, actor text, person text, house text, unit text, expected boolean);
insert into points_matrix values
  ('see', 'stu_a', 'stu_a', null, null, true),
  ('see', 'team_a_mon', 'stu_a', null, null, true),
  ('see', 'abc_mgr', 'stu_a', null, null, true),
  ('see', 'sp_mgr', 'stu_a', null, null, true),
  ('see', 'root_mgr2', 'stu_m', null, null, true),
  ('see', 'mg_mgr', 'stu_a', null, null, false),
  ('see', 'team_a_mon', 'stu_b', null, null, false),
  ('see', 'stu_b', 'stu_a', null, null, false),
  ('see', 'house_mon', 'stu_a', null, null, false),
  ('see', 'house_mon', 'stu_ah', null, null, false),
  ('see', 'revoked_mgr', 'stu_m', null, null, false),
  ('see', 'outsider', 'stu_a', null, null, false),
  ('adjust', 'abc_mgr', 'stu_a', null, 'abc', true),
  ('adjust', 'sp_mgr', 'stu_a', null, 'team_a', true),
  ('adjust', 'root_mgr2', 'stu_a', null, 'abc', true),
  ('adjust', 'mg_mgr', 'stu_a', null, 'abc', false),
  ('adjust', 'abc_mgr', 'stu_a', null, 'sp', false),
  ('adjust', 'team_a_mon', 'stu_a', null, 'team_a', false),
  ('adjust', 'house_mon', 'stu_ah', null, 'abc', false),
  ('adjust', 'abc_mgr', 'abc_mgr', null, 'abc', false),
  ('adjust', 'revoked_mgr', 'stu_m', null, 'mg', false),
  ('leads', 'house_mon', null, 'casa-t1', 'abc', true),
  ('leads', 'house_mon', null, 'casa-t1', 'team_a', true),
  ('leads', 'house_mon', null, 'casa-t2', 'abc', false),
  ('leads', 'house2_mon', null, 'casa-t1', 'abc', false),
  ('leads', 'house_mg', null, 'casa-t1', 'abc', false),
  ('leads', 'house_rev', null, 'casa-t1', 'abc', false),
  ('leads', 'abc_mgr', null, 'casa-t1', 'abc', false),
  ('leads', 'stu_ah', null, 'casa-t1', 'abc', false);
create function pg_temp.points_case(p_kind text, p_actor text, p_person text, p_house text, p_unit text) returns boolean language plpgsql as $$
begin
  perform pg_temp.login(p_actor);
  return case p_kind
    when 'see' then app.can_see_points(pg_temp.person(p_person))
    when 'adjust' then app.can_adjust_points(pg_temp.person(p_person), pg_temp.unit(p_unit))
    else app.leads_points(p_house, pg_temp.unit(p_unit)) end;
end $$;
select is(pg_temp.points_case(m.kind, m.actor, m.person, m.house, m.unit), m.expected,
  concat_ws(' ', 'pontos:', m.actor, case when m.expected then '' else 'NÃO' end, m.kind, m.person, m.house, m.unit))
from points_matrix as m;
-- Pedido de remanejamento (#753, ADR 0028 §7): pede só o manager da regional da pessoa; decide o estado (dentro dele) e a
-- Nacional. A pessoa atua no ABC.
insert into public.profile_region_overrides (profile_id, unit_id) values (pg_temp.person('stu_ah'), pg_temp.unit('abc'))
on conflict (profile_id) do update set unit_id = excluded.unit_id;
create temp table ask_sql as
select format('select public.request_relocation(%L, %L, %L)', pg_temp.person('stu_ah'), pg_temp.unit('zl'), 'house_balance') as txt;
grant select on ask_sql to authenticated;
set local role authenticated;
select pg_temp.login('team_a_mon');
select throws_ok((select txt from ask_sql), '42501', null, 'team_a_mon NÃO pede remanejamento');
select pg_temp.login('house_mon');
select throws_ok((select txt from ask_sql), '42501', null, 'house_mon NÃO pede remanejamento');
select pg_temp.login('sp_mgr');
select throws_ok((select txt from ask_sql), '42501', null, 'sp_mgr NÃO pede: remaneja direto');
select pg_temp.login('mg_mgr');
select throws_ok((select txt from ask_sql), '42501', null, 'mg_mgr NÃO pede (fora do escopo)');
select pg_temp.login('abc_mgr');
select lives_ok((select txt from ask_sql), 'abc_mgr pede remanejamento de quem atua no ABC');
reset role;
create temp table decide_sql as
select format('select public.decide_relocation_request(%L, false)', r.id) as txt
from public.relocation_requests as r where r.profile_id = pg_temp.person('stu_ah') and r.status = 'pending';
grant select on decide_sql to authenticated;
set local role authenticated;
select pg_temp.login('abc_mgr');
select throws_ok((select txt from decide_sql), '42501', null, 'abc_mgr NÃO decide o pedido');
select pg_temp.login('mg_mgr');
select throws_ok((select txt from decide_sql), '42501', null, 'mg_mgr NÃO decide (fora do escopo)');
select is((select count(*)::int from public.relocation_requests_to_decide()), 0, 'nem vê o pedido na fila');
select pg_temp.login('sp_mgr');
select lives_ok((select txt from decide_sql), 'sp_mgr decide dentro do estado');
reset role;

-- Cadastro fora do período (#701, ADR 0016 item 11): só a nacional abre o cadastro e lê quantas pessoas esperam; a
-- liberação e a lista de quem espera não se chamam direto.
set local role authenticated;
select pg_temp.login('sp_mgr');
select throws_ok($$ select public.set_cycle_window('registration', 'open') $$, '42501', null, 'gestor de estado NÃO abre o cadastro (fora do escopo)');
select throws_ok($$ select * from public.cycle_admin_state() $$, '42501', null, 'gestor de estado NÃO lê quantas pessoas esperam o cadastro');
select throws_ok($$ select * from app.registration_waiters() $$, '42501', null, 'gestor de estado NÃO lê quem espera o cadastro');
select pg_temp.login('stu_wait');
select throws_ok($$ select app.release_registration_waiters(null) $$, '42501', null, 'quem está na espera NÃO se libera');
select is(public.waiting_for_registration(), false, 'quem espera a coordenação só lê o próprio motivo');
reset role;
-- O gestor da raiz já perdeu o papel a esta altura do arquivo; a abertura por ele está em cadastro_fora_do_periodo.
select lives_ok($$ update public.cycle_windows set registration_mode = 'open' where singleton $$, 'o cadastro abre');
select is((select access_status from public.profiles where id = pg_temp.person('stu_wait')), 'waitlisted',
  'abrir o cadastro NÃO libera quem está fora da lista');

select * from finish();
rollback;
