-- Matriz gerada papel × tabela × operação (#154, parte b; AGENTS.md R5 e R16). A parte (a), rls_matrix.test.sql, confere o
-- PRIVILÉGIO de cada tabela; a permissions_matrix.test.sql confere as regras caso a caso. Aqui cada operação é EXECUTADA,
-- como cada papel, sobre uma linha dentro e uma fora do escopo, e o resultado vem da declaração abaixo.
--
-- Atores:
--   aluno        membro comum da equipe A (SP): é o dono das linhas DENTRO
--   porta_voz    colega da equipe A com o papel de porta-voz
--   lider        líder da equipe A
--   coordenacao  gestão de SP (a equipe A está abaixo; a equipe M, de Minas, não), sem delegação do questionário
--   delegada     gestão de SP com a delegação do questionário sobre SP (ADR 0014)
--   nacional     gestão da raiz
--   espera       na equipe A e na lista de espera
--   bloqueado    na equipe A e bloqueado
--   anon         sem sessão
--   monitor      coordenação da equipe A
--   coord_casa   coordenação, em SP, da casa do aluno (ADR 0011)
-- Linha DENTRO: do aluno ou da equipe A (em role_assignments e questionnaire_data_grants, o papel da porta-voz e a
-- concessão da delegada). Linha FORA: de `fora`, na equipe M, ou da própria equipe M.
--
-- Célula "dentro/fora": letras das operações que dão certo (S select, I insert, U update, D delete). O que falta é negado,
-- e negado quer dizer nenhuma linha, a política recusando a linha nova, ou 42501 onde o ator não tem o privilégio. Onde
-- ele tem (mesmo só em coluna), recusa do GRANT reprova: o comando testado não chegou à RLS. Qualquer outro erro reprova.
-- Cada operação é desfeita logo depois.
-- Falha fechado: tabela ou visão de `public` sem linha reprova, e nada de `app` pode ser alcançado direto pelo navegador.
--
-- FICA FORA: as funções chamadas por RPC (cada uma tem o próprio teste) e os outros esquemas (auth, storage, realtime,
-- extensions). A matriz cobre o acesso direto às tabelas.
begin;
create extension if not exists pgtap with schema extensions;

truncate public.badge_images, public.profile_badges, public.badges, public.news_reads, public.news, public.questionnaire_data_grants, public.role_assignments, public.unit_members, public.contact_requests, public.team_swap_requests, public.house_members,
  public.mission_template_items, public.mission_template_dependencies, public.mission_template_tasks, public.mission_template_spheres, public.mission_templates, public.team_task_items, public.team_task_dependencies, public.team_tasks, public.team_missions, public.unit_coverage, public.profile_region_overrides, public.relocation_requests, public.activity_link_checks, public.activity_response_links, public.activity_courses, public.activity_responses, public.activities, public.units, public.series_events, public.series_trail_items, public.series_trail_links, public.series_trail_videos;

create function pg_temp.add_unit(p_type text, p_parent text, p_slug text, p_state char(2) default null) returns void language sql as $$
  insert into public.units (type_id, parent_id, slug, name, state_code, path)
  select t.id, u.id, p_slug, p_slug, p_state, (coalesce(u.path::text || '.', '') || p_slug)::extensions.ltree
  from public.unit_types as t left join public.units as u on u.slug = p_parent where t.key = p_type
$$;
select pg_temp.add_unit('national', null, 'br');
select pg_temp.add_unit('state', 'br', 'sp', 'SP');
select pg_temp.add_unit('state', 'br', 'mg', 'MG');
select pg_temp.add_unit('team', 'sp', 'team_a');
select pg_temp.add_unit('team', 'mg', 'team_m');
-- Regiões (#528), só para a cobertura: as equipes continuam logo abaixo dos estados.
select pg_temp.add_unit('region', 'sp', 'reg_a');
select pg_temp.add_unit('region', 'mg', 'reg_m');

create temp table people (name text primary key, id uuid not null unique);
insert into people values
  ('aluno',       '00000000-0000-0000-0000-00000000b001'),
  ('lider',       '00000000-0000-0000-0000-00000000b002'),
  ('coordenacao', '00000000-0000-0000-0000-00000000b003'),
  ('fora',        '00000000-0000-0000-0000-00000000b004'),
  ('delegada',    '00000000-0000-0000-0000-00000000b005'),
  ('porta_voz',   '00000000-0000-0000-0000-00000000b007'),
  ('nacional',    '00000000-0000-0000-0000-00000000b008'),
  ('espera',      '00000000-0000-0000-0000-00000000b009'),
  ('bloqueado',   '00000000-0000-0000-0000-00000000b00a'),
  ('monitor',     '00000000-0000-0000-0000-00000000b00b'),
  ('coord_casa',  '00000000-0000-0000-0000-00000000b00c'),
  ('novo',        '00000000-0000-0000-0000-00000000b006');  -- alvo das concessões de papel

insert into auth.users (id) select id from people;
insert into public.profiles (id, display_name_enc, municipality_code, consent_version)
select id, 'v1.AAAAAAAAAAAAAAAA.BBBBBBBBBBBBBBBBBBBBBB', 3304557, 'v1' from people;
update public.profiles set access_status = 'active', status = 'active' where id in (select id from people);
insert into public.consent_acceptances (user_id, version) select id, 'v1' from people;
insert into public.houses (key, active) select 'casa-' || replace(name, '_', '-'), true from people;
insert into public.house_members (profile_id, house_key, join_method, accepted_at)
select id, 'casa-' || replace(name, '_', '-'), 'self', now() from people;

update public.profiles set access_status = 'waitlisted' where id = (select id from people where name = 'espera');
update public.profiles set access_status = 'blocked' where id = (select id from people where name = 'bloqueado');

-- Os marcadores `{nome}` das declarações viram ids. Lidos como dono, antes de qualquer troca de papel (#113).
create temp table refs (key text primary key, val text not null);
insert into refs select name, id::text from people;
insert into refs select slug, id::text from public.units;
create function pg_temp.fill(p_sql text) returns text language plpgsql stable as $$
declare
  r record;
  out_sql text := p_sql;
begin
  for r in select key, val from refs loop
    out_sql := replace(out_sql, '{' || r.key || '}', quote_literal(r.val));
  end loop;
  if out_sql ~ '\{[a-z_]+\}' then raise exception 'marcador desconhecido: %', out_sql; end if;
  return out_sql;
end;
$$;

insert into public.unit_members (unit_id, profile_id, member_role)
select u.id, p.id, v.member_role
from (values ('aluno', 'team_a', 'member'), ('porta_voz', 'team_a', 'member'), ('lider', 'team_a', 'lead'),
             ('espera', 'team_a', 'member'), ('bloqueado', 'team_a', 'member'), ('fora', 'team_m', 'member')) as v (person, unit, member_role)
join people as p on p.name = v.person join public.units as u on u.slug = v.unit;

insert into public.role_assignments (profile_id, role, unit_id)
select p.id, v.role, u.id
from (values ('coordenacao', 'manager', 'sp'), ('delegada', 'manager', 'sp'), ('nacional', 'manager', 'br'),
             ('porta_voz', 'spokesperson', 'team_a'), ('monitor', 'monitor', 'team_a'), ('fora', 'spokesperson', 'team_m')) as v (person, role, unit)
join people as p on p.name = v.person join public.units as u on u.slug = v.unit;

insert into public.role_assignments (profile_id, role, unit_id, house_key)
select p.id, 'house_coordinator', u.id, 'casa-aluno' from people as p join public.units as u on u.slug = 'sp' where p.name = 'coord_casa';

insert into public.questionnaire_data_grants (grantee_id, unit_id, role_assignment_id)
select r.profile_id, r.unit_id, r.id from public.role_assignments as r join people as p on p.id = r.profile_id
where p.name = 'delegada';

-- Uma linha dentro e uma fora em cada tabela de pessoa ou de equipe. Valores cifrados só no formato.
create temp view side as
  select p.id as person, u.id as unit, v.hex, 'v1.AAAAAAAAAAAAAAAA.CCCCCCCCCCCCCCCCCCCCCC'::text as enc,
         ('00000000-0000-0000-0000-00000000c00' || v.hex)::uuid as row_id
  from (values ('aluno', 'team_a', 'a'), ('fora', 'team_m', 'f')) as v (person, unit, hex)
  join people as p on p.name = v.person join public.units as u on u.slug = v.unit;

insert into public.access_allowlist (email_hmac, source) select repeat(hex, 64), 'manual' from side;
insert into public.access_waitlist_hmac (profile_id, email_hmac) select person, repeat(hex, 64) from side;
insert into public.audit_log (event, target_id) select 'member_blocked', person from side;
insert into public.contact_visibility (profile_id, kind, scope) select person, 'whatsapp', 'none' from side;
insert into public.contact_requests (requester_id, owner_id, team_id)
select (select id from people where name = 'porta_voz'), person, unit from side;
insert into public.team_swap_requests (profile_id, from_team_id) select person, unit from side;
insert into public.profile_contacts (profile_id, whatsapp_enc, whatsapp_hmac) select person, enc, repeat(hex, 64) from side;
insert into public.profile_background (profile_id, education_level_enc) select person, enc from side;
insert into public.profile_photos (profile_id, photo_enc) select person, enc from side;
insert into public.profile_academy_years (profile_id, year_hmac, year_enc, state) select person, repeat(hex, 64), enc, 'pending' from side;
insert into public.profile_badge_prefs (profile_id, badge_kind, position) select person, 'house', 1 from side;
insert into public.profile_item_visibility (profile_id, item, scope) select person, 'skills', 'none' from side;
insert into public.problem_reports (reporter_id, route, message) select person, '/inicio', 'matriz' from side;
-- Mensagens diretas (ADR 0023): uma conversa de cada lado, com uma mensagem visível e outra apagada da própria caixa.
insert into public.conversations (id, started_by) select row_id, person from side;
insert into public.conversation_participants (conversation_id, profile_id) select row_id, person from side;
insert into public.messages (id, conversation_id, sender_id, body_enc)
select ('00000000-0000-4000-8000-00000000e0' || n || hex)::uuid, row_id, person, enc from side, generate_series(1, 2) as n;
insert into public.message_hidden (message_id, profile_id, reason)
select ('00000000-0000-4000-8000-00000000e02' || hex)::uuid, person, 'deleted' from side;
insert into public.message_blocks (blocker_id, blocked_id) select person, (select id from people where name = 'porta_voz') from side;
insert into public.message_retained (message_id, body_enc) select ('00000000-0000-4000-8000-00000000e01' || hex)::uuid, enc from side;
insert into public.message_reports (conversation_id, reporter_id) select row_id, person from side;
insert into public.portfolio_items (profile_id, url_enc, kind, title, position) select person, enc, 'video', 'matriz', 1 from side;
insert into public.skills (name, category) values ('Habilidade da matriz', 'Teste');
insert into public.series_events (house_member_id, from_level, to_level, reason)
select h.id, 'd', 'c', 'trail_done' from side as s join public.house_members as h on h.profile_id = s.person;
insert into public.series_trail_videos (house_member_id, url)
select h.id, 'https://youtu.be/video-da-analise' from side as s join public.house_members as h on h.profile_id = s.person;
insert into public.series_trail_items (house_member_id, item)
select h.id, 'columns' from side as s join public.house_members as h on h.profile_id = s.person;
insert into public.series_trail_links (house_member_id, network, url_enc)
select h.id, 'youtube', 'v1.AAAAAAAAAAAAAAAA.BBBBBBBBBBBBBBBBBBBBBB' from side as s join public.house_members as h on h.profile_id = s.person;
insert into public.profile_skills (profile_id, skill_id) select person, (select id from public.skills where name = 'Habilidade da matriz') from side;
insert into public.skill_suggestions (profile_id, name) select person, 'Sugestão ' || hex from side;
insert into public.questionnaire_consents (profile_id, term_version) select person, 'termo-exemplo-1' from side;
insert into public.questionnaire_results (profile_id, term_version, house_key, source, totem_state)
select s.person, 'termo-exemplo-1', h.house_key, 'questionnaire', 'undecided'
from side as s join public.house_members as h on h.profile_id = s.person;
insert into public.house_analysis_requests (profile_id, term_version, tied_axes, answers_enc, status)
select person, 'termo-exemplo-1', array['house1'], enc, 'open' from side;
insert into public.news (unit_id, title, body, expires_at) select unit, 'Novidade', 'Texto', now() + interval '14 days' from side;
insert into public.news_reads (profile_id, news_id) select s.person, n.id from side as s join public.news as n on n.unit_id = s.unit;
-- Um ciclo (#607), para a leitura dos membros.
insert into public.cycles (number) values (1);
insert into public.badges (id, scope_unit_id, name) select row_id, unit, 'Medalha ' || hex from side;
insert into public.badge_images (badge_id, image_enc) select row_id, 'v1.AAAAAAAAAAAAAAAA.BBBBBBBBBBBBBBBBBBBBBB' from side;
insert into public.profile_badges (profile_id, badge_id, seq, reason) select person, row_id, 1, 'Motivo' from side;
insert into public.team_missions (id, unit_id, title, owner_id, due_on) select row_id, unit, 'Missão', person, current_date from side;
insert into public.team_tasks (mission_id, unit_id, title, assignee_id, due_on) select row_id, unit, 'Tarefa', person, current_date from side;
-- Dependências (ADR 0024): uma anterior por missão.
insert into public.team_tasks (mission_id, unit_id, title, assignee_id, due_on) select row_id, unit, 'Anterior', person, current_date from side;
insert into public.team_task_dependencies (task_id, depends_on, mission_id, unit_id)
select t.id, b.id, t.mission_id, t.unit_id from public.team_tasks as t
join public.team_tasks as b on b.mission_id = t.mission_id and b.title = 'Anterior' where t.title = 'Tarefa';
-- Subitens (ADR 0025): um por tarefa.
insert into public.team_task_items (task_id, mission_id, unit_id, position, title)
select id, mission_id, unit_id, 1, 'Subitem' from public.team_tasks where title = 'Tarefa';
insert into public.team_task_events (unit_id, mission_id, event, subject_id) select unit, row_id, 'mission_created', person from side;
-- Modelos de missão (ADR 0025): um por lado, ancorado na equipe, para quem a conduz (`team`), sem dono.
insert into public.mission_templates (title, anchor_unit_id) select 'Modelo', unit from side;
insert into public.mission_template_spheres (template_id, sphere) select id, 'team' from public.mission_templates;
insert into public.mission_template_tasks (template_id, position, title) select id, p, 'Tarefa ' || p from public.mission_templates, generate_series(1, 2) as p;
insert into public.mission_template_dependencies (template_id, task_id, depends_on)
select t.template_id, t.id, b.id from public.mission_template_tasks as t
join public.mission_template_tasks as b on b.template_id = t.template_id and b.position = 2 where t.position = 1;
insert into public.mission_template_items (template_task_id, position, title) select id, 1, 'Subitem' from public.mission_template_tasks where position = 1;
-- Atividades (#527): a individual, da casa da pessoa, no estado dela, com a resposta e um evento.
insert into public.activities (id, unit_id, house_key, assignee_id, title, due_on)
select s.row_id, u.id, 'casa-' || replace(p.name, '_', '-'), s.person, 'Atividade', current_date
from side as s join people as p on p.id = s.person join public.units as u on u.slug = case p.name when 'aluno' then 'sp' else 'mg' end;
insert into public.activity_responses (activity_id, profile_id, status) select row_id, person, 'doing' from side;
insert into public.activity_events (activity_id, unit_id, event, subject_id)
select a.id, a.unit_id, 'activity_created', a.assignee_id from public.activities as a;
-- Cursos (#740): uma linha de detalhes por atividade, só para a matriz conferir que ninguém a lê nem grava direto.
insert into public.activity_courses (activity_id, format, audience, url) select row_id, 'video', 'house', 'https://youtu.be/abc' from side;
-- Links das redes (#742): uma segunda atividade por pessoa (o curso e o pedido não convivem na mesma), com o pedido, a
-- resposta e um link cifrado, só para a matriz conferir que ninguém os lê nem grava direto.
insert into public.activities (unit_id, house_key, assignee_id, title, due_on)
select a.unit_id, a.house_key, a.assignee_id, 'Atividade com links', current_date from public.activities as a join side as s on s.row_id = a.id;
insert into public.activity_responses (activity_id, profile_id, status)
select a.id, a.assignee_id, 'doing' from public.activities as a where a.title = 'Atividade com links';
insert into public.activity_link_checks (activity_id, networks) select id, array['youtube'] from public.activities where title = 'Atividade com links';
insert into public.activity_response_links (activity_id, profile_id, network, url_enc)
select id, assignee_id, 'youtube', 'v1.AAAAAAAAAAAAAAAA.' || rpad('link', 22, 'x') from public.activities where title = 'Atividade com links';
-- Pontos (#32): um lançamento por pessoa, só para a matriz conferir que ninguém lê nem grava o livro direto.
insert into public.points_ledger (profile_id, unit_id, points, reason) select person, unit, 5, 'activity' from side;
-- Remanejamento (#743, ADR 0028): uma exceção por pessoa, só para a matriz conferir que ninguém a lê nem grava direto.
insert into public.profile_region_overrides (profile_id, unit_id) select person, unit from side;
-- Pedido de remanejamento (#753): um por pessoa, só para a matriz conferir que ninguém o lê nem grava direto.
insert into public.relocation_requests (profile_id, from_unit_id, to_unit_id, reason)
select s.person, s.unit, u.id, 'house_balance' from side as s join public.units as u on u.slug = 'reg_a';
insert into public.member_map_counts (counted_on, unit_id, area_kind, area_code, people) select current_date, unit, 'municipality', 3550308, 5 from side;
insert into public.unit_coverage (unit_id, municipality_code)
select id, case slug when 'reg_a' then 3550308 else 3106200 end from public.units where slug in ('reg_a', 'reg_m');

-- ---------------------------------------------------------------------------------------
-- A declaração. Colunas: tabela; filtro da linha dentro; filtro da linha fora (nulo: sem linha de outra pessoa nem de
-- outra equipe); a célula de cada ator; e, onde o navegador escreve, o SET do update e o INSERT de cada lado (obrigatórios
-- onde há privilégio). Sem privilégio, o teste tenta a escrita mais simples, que o GRANT tem de recusar.
-- Quem está na espera ou bloqueado só lê o próprio perfil (MODELO_DADOS, `profiles`): nada daqui. `anon`, nada.
-- Monitor e coordenador de casa (ADR 0002 e 0011; MODELO_DADOS, `house_members` e `audit_log`): leem os alunos do escopo
-- ou da casa; a trilha de bloqueio é só do gestor; o coordenador de casa não vê o trabalho nem os vínculos de território.
-- ---------------------------------------------------------------------------------------
create temp table declared (
  tbl text primary key, dentro text not null, fora text,
  aluno text not null, porta_voz text not null, lider text not null, coordenacao text not null, delegada text not null,
  nacional text not null, espera text not null, bloqueado text not null, anon text not null, monitor text not null,
  coord_casa text not null,
  upd text, ins_dentro text, ins_fora text
);
insert into declared (tbl, dentro, fora, aluno, porta_voz, lider, coordenacao, delegada, nacional, espera, bloqueado, anon, monitor, coord_casa) values
  ('access_allowlist', $$email_hmac = repeat('a', 64)$$, $$email_hmac = repeat('f', 64)$$, '/', '/', '/', '/', '/', '/', '/', '/', '/', '/', '/'),
  -- Cursos (#740, ADR 0026): os detalhes, com o link da aula online, só saem pelas funções; ninguém lê nem grava direto.
  ('activity_courses', $$activity_id in (select a.id from public.activities as a where a.assignee_id = {aluno})$$,
    $$activity_id in (select a.id from public.activities as a where a.assignee_id = {fora})$$, '/', '/', '/', '/', '/', '/', '/', '/', '/', '/', '/'),
  -- Links das redes (#742, ADR 0027): o pedido e os links só saem pelas funções; ninguém lê nem grava direto.
  ('activity_link_checks', $$activity_id in (select a.id from public.activities as a where a.assignee_id = {aluno})$$,
    $$activity_id in (select a.id from public.activities as a where a.assignee_id = {fora})$$, '/', '/', '/', '/', '/', '/', '/', '/', '/', '/', '/'),
  ('activity_response_links', 'profile_id = {aluno}', 'profile_id = {fora}', '/', '/', '/', '/', '/', '/', '/', '/', '/', '/', '/'),
  -- Pontos (#32, ADR 0006 §4): o livro só sai e entra pelas funções; ninguém lê nem grava direto.
  ('points_ledger', 'profile_id = {aluno}', 'profile_id = {fora}', '/', '/', '/', '/', '/', '/', '/', '/', '/', '/', '/'),
  -- Remanejamento (#743, ADR 0028): a exceção só sai e entra pelas funções; ninguém lê nem grava direto.
  ('profile_region_overrides', 'profile_id = {aluno}', 'profile_id = {fora}', '/', '/', '/', '/', '/', '/', '/', '/', '/', '/', '/'),
  -- Pedido de remanejamento (#753, ADR 0028 §7): só pelas funções; nem a própria pessoa lê.
  ('relocation_requests', 'profile_id = {aluno}', 'profile_id = {fora}', '/', '/', '/', '/', '/', '/', '/', '/', '/', '/', '/'),
  -- Mapa dos membros (#24): contagem só pela RPC `member_map`, que devolve faixas; ninguém lê a tabela.
  ('member_map_counts', 'unit_id = {team_a}', 'unit_id = {team_m}', '/', '/', '/', '/', '/', '/', '/', '/', '/', '/', '/'),
  -- Séries (#605, ADR 0029): a trilha de mudanças só sai pelas funções; ninguém lê nem grava direto.
  ('series_events', $$house_member_id in (select h.id from public.house_members as h where h.profile_id = {aluno})$$, $$house_member_id in (select h.id from public.house_members as h where h.profile_id = {fora})$$, '/', '/', '/', '/', '/', '/', '/', '/', '/', '/', '/'),
  -- Trilha da série inicial (#762, ADR 0029 §4): só pelas funções.
  ('series_trail_houses', 'true', null, '/', '/', '/', '/', '/', '/', '/', '/', '/', '/', '/'),
  ('series_trail_videos', $$house_member_id in (select h.id from public.house_members as h where h.profile_id = {aluno})$$, $$house_member_id in (select h.id from public.house_members as h where h.profile_id = {fora})$$, '/', '/', '/', '/', '/', '/', '/', '/', '/', '/', '/'),
  ('series_trail_items', $$house_member_id in (select h.id from public.house_members as h where h.profile_id = {aluno})$$, $$house_member_id in (select h.id from public.house_members as h where h.profile_id = {fora})$$, '/', '/', '/', '/', '/', '/', '/', '/', '/', '/', '/'),
  ('series_trail_links', $$house_member_id in (select h.id from public.house_members as h where h.profile_id = {aluno})$$, $$house_member_id in (select h.id from public.house_members as h where h.profile_id = {fora})$$, '/', '/', '/', '/', '/', '/', '/', '/', '/', '/', '/'),
  ('access_waitlist_hmac', 'profile_id = {aluno}', 'profile_id = {fora}', '/', '/', '/', '/', '/', '/', '/', '/', '/', '/', '/'),
  -- MODELO_DADOS, `audit_log`, "Quem lê": evento sobre uma pessoa, só o gestor com escopo sobre ela; ela mesma só lê
  -- `house_accepted` e `questionnaire_consented`, e aqui o evento é `member_blocked`.
  ('audit_log', $$target_id = {aluno} and event = 'member_blocked'$$, $$target_id = {fora} and event = 'member_blocked'$$, '/', '/', '/', 'S/', 'S/', 'S/S', '/', '/', '/', '/', '/'),
  ('consent_acceptances', 'user_id = {aluno}', 'user_id = {fora}', 'S/', '/', '/', '/', '/', '/', '/', '/', '/', '/', '/'),
  ('contact_visibility', 'profile_id = {aluno}', 'profile_id = {fora}', 'S/', '/', '/', '/', '/', '/', '/', '/', '/', '/', '/'),
  -- Pedido de contato (#534): só o dono lê; quem pediu (aqui a porta-voz) vê só pela RPC `contact_request_state`.
  ('contact_requests', 'owner_id = {aluno}', 'owner_id = {fora}', 'S/', '/', '/', '/', '/', '/', '/', '/', '/', '/', '/'),
  -- Mensagens diretas (ADR 0023): nem a coordenação lê a tabela; a conversa denunciada sai só pela função auditada.
  ('conversations', 'started_by = {aluno}', 'started_by = {fora}', 'S/', '/', '/', '/', '/', '/', '/', '/', '/', '/', '/'),
  ('conversation_participants', 'profile_id = {aluno}', 'profile_id = {fora}', 'S/', '/', '/', '/', '/', '/', '/', '/', '/', '/', '/'),
  ('messages', 'sender_id = {aluno}', 'sender_id = {fora}', 'S/', '/', '/', '/', '/', '/', '/', '/', '/', '/', '/'),
  ('message_hidden', 'profile_id = {aluno}', 'profile_id = {fora}', 'S/', '/', '/', '/', '/', '/', '/', '/', '/', '/', '/'),
  ('message_blocks', 'blocker_id = {aluno}', 'blocker_id = {fora}', 'S/', '/', '/', '/', '/', '/', '/', '/', '/', '/', '/'),
  ('message_retained', $$message_id::text like '%e01a'$$, $$message_id::text like '%e01f'$$, '/', '/', '/', '/', '/', '/', '/', '/', '/', '/', '/'),
  ('message_reports', 'reporter_id = {aluno}', 'reporter_id = {fora}', '/', '/', '/', '/', '/', '/', '/', '/', '/', '/', '/'),
  -- Pedido de troca de equipe (#607): a própria pessoa e a gestão (não o monitor) com alcance sobre a equipe atual.
  -- Escrita só por RPC.
  ('team_swap_requests', 'profile_id = {aluno}', 'profile_id = {fora}', 'S/', '/', '/', 'S/', 'S/', 'S/S', '/', '/', '/', '/', '/'),
  -- ADR 0014: a própria pessoa, a coordenação nacional e quem ela delegou.
  ('house_analysis_requests', 'profile_id = {aluno}', 'profile_id = {fora}', 'S/', '/', '/', '/', 'S/', 'S/S', '/', '/', '/', '/', '/'),
  ('questionnaire_results', 'profile_id = {aluno}', 'profile_id = {fora}', 'S/', '/', '/', '/', 'S/', 'S/S', '/', '/', '/', '/', '/'),
  ('questionnaire_consents', 'profile_id = {aluno}', 'profile_id = {fora}', 'S/', '/', '/', '/', '/', '/', '/', '/', '/', '/', '/'),
  -- MODELO_DADOS: a concessão é lida pela coordenação nacional e por quem a recebeu.
  ('questionnaire_data_grants', 'grantee_id = {delegada}', null, '/', '/', '/', '/', 'S/', 'S/', '/', '/', '/', '/', '/'),
  ('profile_academy_years', 'profile_id = {aluno}', 'profile_id = {fora}', 'S/', '/', '/', 'S/', 'S/', 'S/S', '/', '/', '/', 'S/', 'S/'),
  ('profile_item_visibility', 'profile_id = {aluno}', 'profile_id = {fora}', 'S/', '/', '/', '/', '/', '/', '/', '/', '/', '/', '/'),
  ('profile_badge_prefs', 'profile_id = {aluno}', 'profile_id = {fora}', 'S/', '/', '/', '/', '/', '/', '/', '/', '/', '/', '/'),
  -- MODELO_DADOS: contato de outra pessoa só pela função auditada, nunca direto na tabela.
  ('profile_contacts', 'profile_id = {aluno}', 'profile_id = {fora}', 'S/', '/', '/', '/', '/', '/', '/', '/', '/', '/', '/'),
  -- A miniatura é vista por todo membro ativo (#308); apagar, só a própria.
  ('profile_photos', 'profile_id = {aluno}', 'profile_id = {fora}', 'SD/S', 'S/S', 'S/S', 'S/S', 'S/S', 'S/S', '/', '/', '/', 'S/S', 'S/S'),
  ('profile_skills', 'profile_id = {aluno}', 'profile_id = {fora}', 'S/', 'S/', '/', 'S/', 'S/', 'S/S', '/', '/', '/', 'S/', 'S/'),
  -- ADR 0019 (alternativas: "Líder como papel" foi recusado porque abriria perfil e contato) e §7: colega, porta-voz e
  -- líder não leem o perfil na tabela; o nome vem por `team_roster`. A coordenação lê o escopo (ADR 0002), e o porta-voz
  -- vê nome e habilidades dos alunos do escopo, sem contato (ADR 0002, matriz de acesso; ADR 0007, "Porta-voz").
  ('profiles', 'id = {aluno}', 'id = {fora}', 'S/', 'S/', '/', 'S/', 'S/', 'S/S', '/', '/', '/', 'S/', 'S/'),
  ('skill_suggestions', 'profile_id = {aluno}', 'profile_id = {fora}', 'S/', '/', '/', '/', '/', 'S/S', '/', '/', '/', '/', '/'),
  -- MODELO_DADOS, "Novidades" (#307): o membro ativo lê a da própria unidade e as de cima. Gestão sem vínculo na equipe
  -- não a lê na tabela (a tela de gestão usa `list_managed_news`).
  ('news', 'unit_id = {team_a}', 'unit_id = {team_m}', 'S/', 'S/', 'S/', '/', '/', '/', '/', '/', '/', '/', '/'),
  -- Lidas (#307, ADR 0022): só a própria pessoa lê as suas; grava só `mark_news_read`.
  ('news_reads', 'profile_id = {aluno}', 'profile_id = {fora}', 'S/', '/', '/', '/', '/', '/', '/', '/', '/', '/', '/'),
  -- MODELO_DADOS, `badges` e `profile_badges` (#34): o catálogo é de todo membro ativo; a concedida, na tabela, só a
  -- própria pessoa e monitor ou gestor da unidade da medalha. Líder, porta-voz e coordenador de casa não.
  ('badges', 'scope_unit_id = {team_a}', 'scope_unit_id = {team_m}', 'S/S', 'S/S', 'S/S', 'S/S', 'S/S', 'S/S', '/', '/', '/', 'S/S', 'S/S'),
  ('badge_images', 'badge_id in (select id from public.badges where scope_unit_id = {team_a})', 'badge_id in (select id from public.badges where scope_unit_id = {team_m})', 'S/S', 'S/S', 'S/S', 'S/S', 'S/S', 'S/S', '/', '/', '/', 'S/S', 'S/S'),
  ('profile_badges', 'profile_id = {aluno}', 'profile_id = {fora}', 'S/', '/', '/', 'S/', 'S/', 'S/S', '/', '/', '/', 'S/', '/'),
  -- ADR 0019 §7: vê o trabalho quem é da equipe e a coordenação acima dela.
  ('team_missions', 'unit_id = {team_a}', 'unit_id = {team_m}', 'S/', 'S/', 'S/', 'S/', 'S/', 'S/S', '/', '/', '/', 'S/', '/'),
  ('team_tasks', 'unit_id = {team_a}', 'unit_id = {team_m}', 'S/', 'S/', 'S/', 'S/', 'S/', 'S/S', '/', '/', '/', 'S/', '/'),
  -- ADR 0024 §4: as dependências seguem a leitura do trabalho da equipe (sem a exceção do ex-responsável).
  ('team_task_dependencies', 'unit_id = {team_a}', 'unit_id = {team_m}', 'S/', 'S/', 'S/', 'S/', 'S/', 'S/S', '/', '/', '/', 'S/', '/'),
  -- ADR 0025 §6: o modelo é de quem tem papel DA ÂNCORA PARA BAIXO numa esfera marcada. Aqui a âncora é a equipe e a
  -- esfera, `team`: o líder e o monitor dela veem; a coordenação do estado e a nacional, acima, não.
  ('mission_templates', 'anchor_unit_id = {team_a}', 'anchor_unit_id = {team_m}', '/', '/', 'S/', '/', '/', '/', '/', '/', '/', 'S/', '/'),
  ('mission_template_spheres', 'template_id in (select id from public.mission_templates where anchor_unit_id = {team_a})', 'template_id in (select id from public.mission_templates where anchor_unit_id = {team_m})', '/', '/', 'S/', '/', '/', '/', '/', '/', '/', 'S/', '/'),
  ('mission_template_tasks', 'template_id in (select id from public.mission_templates where anchor_unit_id = {team_a})', 'template_id in (select id from public.mission_templates where anchor_unit_id = {team_m})', '/', '/', 'S/', '/', '/', '/', '/', '/', '/', 'S/', '/'),
  ('mission_template_dependencies', 'template_id in (select id from public.mission_templates where anchor_unit_id = {team_a})', 'template_id in (select id from public.mission_templates where anchor_unit_id = {team_m})', '/', '/', 'S/', '/', '/', '/', '/', '/', '/', 'S/', '/'),
  ('mission_template_items', 'template_task_id in (select id from public.mission_template_tasks where template_id in (select id from public.mission_templates where anchor_unit_id = {team_a}))', 'template_task_id in (select id from public.mission_template_tasks where template_id in (select id from public.mission_templates where anchor_unit_id = {team_m}))', '/', '/', 'S/', '/', '/', '/', '/', '/', '/', 'S/', '/'),
  -- ADR 0025 §6: os subitens seguem a mesma leitura do trabalho da equipe.
  ('team_task_items', 'unit_id = {team_a}', 'unit_id = {team_m}', 'S/', 'S/', 'S/', 'S/', 'S/', 'S/S', '/', '/', '/', 'S/', '/'),
  -- ADR 0019 §7: a trilha direta é da coordenação, do líder e de quem é ator ou alvo (aqui o aluno é o alvo).
  ('team_task_events', 'unit_id = {team_a}', 'unit_id = {team_m}', 'S/', '/', 'S/', 'S/', 'S/', 'S/S', '/', '/', '/', 'S/', '/'),
  -- MODELO_DADOS, `unit_members`, e ADR 0019: cada pessoa lê o próprio vínculo e a gestão o do escopo. Liderar não é
  -- papel: o líder vê os nomes por `team_roster`.
  ('unit_members', 'unit_id = {team_a} and profile_id = {aluno}', 'unit_id = {team_m} and profile_id = {fora}', 'S/', '/', '/', 'S/', 'S/', 'S/S', '/', '/', '/', 'S/', '/'),
  -- MODELO_DADOS, `unit_coverage` (#528): lê quem coordena a região ou acima (monitor ou gestor); ninguém escreve direto.
  ('unit_coverage', 'unit_id = {reg_a}', 'unit_id = {reg_m}', '/', '/', '/', 'S/', 'S/', 'S/S', '/', '/', '/', '/', '/'),
  -- Catálogos: todo membro ativo lê (MODELO_DADOS: "quem chama também precisa estar ativo"); ninguém escreve pelo navegador.
  ('districts', 'code = (select min(code) from public.districts)', null, 'S/', 'S/', 'S/', 'S/', 'S/', 'S/', '/', '/', '/', 'S/', 'S/'),
  ('municipalities', 'code = 3304557', null, 'S/', 'S/', 'S/', 'S/', 'S/', 'S/', '/', '/', '/', 'S/', 'S/'),
  ('houses', $$key = 'casa-aluno'$$, null, 'S/', 'S/', 'S/', 'S/', 'S/', 'S/', '/', '/', '/', 'S/', 'S/'),
  -- Ciclos (#607): todo membro lê número, estado e datas; as janelas, ninguém lê direto (só pelas funções).
  ('cycles', 'number = 1', null, 'S/', 'S/', 'S/', 'S/', 'S/', 'S/', '/', '/', '/', 'S/', 'S/'),
  ('cycle_windows', 'singleton', null, '/', '/', '/', '/', '/', '/', '/', '/', '/', '/', '/'),
  ('skills', $$name = 'Habilidade da matriz'$$, null, 'S/', 'S/', 'S/', 'S/', 'S/', 'S/', '/', '/', '/', 'S/', 'S/'),
  ('unit_types', $$key = 'team'$$, null, 'S/', 'S/', 'S/', 'S/', 'S/', 'S/', '/', '/', '/', 'S/', 'S/');

insert into declared (tbl, dentro, fora, aluno, porta_voz, lider, coordenacao, delegada, nacional, espera, bloqueado, anon, monitor, coord_casa, upd, ins_dentro, ins_fora) values
  -- MODELO_DADOS, `house_members`, "Quem lê e encerra": a pessoa lê o próprio vínculo; a coordenação territorial acima lê.
  -- Ninguém grava pela API: o encerramento é só por `end_house_membership`, que audita (#702). Colega, porta-voz e líder
  -- não leem.
  ('house_members', 'profile_id = {aluno}', 'profile_id = {fora}',
    'S/', '/', '/', 'S/', 'S/', 'S/S', '/', '/', '/', 'S/', 'S/', 'left_at = now()', null, null),
  -- Leitura: cada um vê o seu ramo e o caminho até a raiz (migration 20261119130200). Escrita: MODELO_DADOS, "Equipes"
  -- (#28): só as funções escrevem em units, sem INSERT ou UPDATE direto.
  ('units', 'id = {team_a}', 'id = {team_m}',
    'S/', 'S/', 'S/', 'S/', 'S/', 'S/S', '/', '/', '/', 'S/', 'S/', null, null, null),
  -- Formação (#304): a pessoa grava a própria; a coordenação do escopo lê.
  ('profile_background', 'profile_id = {aluno}', 'profile_id = {fora}',
    'SIU/', '/', '/', 'S/', 'S/', 'S/S', '/', '/', '/', 'S/', 'S/', 'occupation_enc = occupation_enc',
    '(profile_id) values ({aluno})', '(profile_id) values ({fora})'),
  -- Atividades (#527): quem recebe lê a própria; publica, cuida ou aprova quem o ADR 0021 §6 diz; nada de escrita direta.
  ('activities', 'assignee_id = {aluno}', 'assignee_id = {fora}',
    'S/', '/', '/', 'S/', 'S/', 'S/S', '/', '/', '/', '/', 'S/', null, null, null),
  ('activity_responses', 'profile_id = {aluno}', 'profile_id = {fora}',
    'S/', '/', '/', 'S/', 'S/', 'S/S', '/', '/', '/', 'S/', 'S/', null, null, null),
  ('activity_events', 'subject_id = {aluno}', 'subject_id = {fora}',
    'S/', '/', '/', 'S/', 'S/', 'S/S', '/', '/', '/', '/', 'S/', null, null, null),
  -- Portfólio (#70): a pessoa adiciona e apaga o próprio; lê quem vê o perfil pelo escopo, como as habilidades.
  ('portfolio_items', 'profile_id = {aluno}', 'profile_id = {fora}',
    'SID/', 'S/', '/', 'S/', 'S/', 'S/S', '/', '/', '/', 'S/', 'S/', 'title = title',
    $$(profile_id, url_enc, kind, title, position) values ({aluno}, 'v1.AAAAAAAAAAAAAAAA.CCCCCCCCCCCCCCCCCCCCCC', 'video', 't', 2)$$,
    $$(profile_id, url_enc, kind, title, position) values ({fora}, 'v1.AAAAAAAAAAAAAAAA.CCCCCCCCCCCCCCCCCCCCCC', 'video', 't', 2)$$),
  -- "Reportar problema" (#604): cada um só cria o próprio; ler e tratar é do tech_admin, que não é ator desta matriz
  -- (problem_reports.test.sql).
  ('problem_reports', 'reporter_id = {aluno}', 'reporter_id = {fora}',
    'I/', '/', '/', '/', '/', '/', '/', '/', '/', '/', '/', $$status = 'handled'$$,
    $$(reporter_id, route, message) values ({aluno}, '/x', 'y')$$, $$(reporter_id, route, message) values ({fora}, '/x', 'y')$$),
  -- ADR 0002: quem tem papel lê o próprio; a gestão lê, concede e revoga abaixo.
  ('role_assignments', $$profile_id = {porta_voz} and role = 'spokesperson'$$, $$profile_id = {fora} and role = 'spokesperson'$$,
    '/', 'S/', '/', 'SIU/', 'SIU/', 'SIU/SIU', '/', '/', '/', 'S/', '/', 'revoked_at = now()',
    $$(profile_id, role, unit_id, granted_by) values ({novo}, 'monitor', {team_a}, auth.uid())$$,
    $$(profile_id, role, unit_id, granted_by) values ({novo}, 'monitor', {team_m}, auth.uid())$$);

-- O banco concede a operação ao papel, na tabela ou em alguma coluna?
create function pg_temp.granted(p_role text, p_tbl text, p_op text) returns boolean language sql stable as $$
  select case p_op
    when 'D' then has_table_privilege(p_role, t.oid, 'delete')
    else has_table_privilege(p_role, t.oid, t.priv) or has_any_column_privilege(p_role, t.oid, t.priv) end
  from (select ('public.' || quote_ident(p_tbl))::regclass::oid as oid,
               case p_op when 'S' then 'select' when 'I' then 'insert' when 'U' then 'update' else 'delete' end as priv) as t
$$;

-- Uma operação como um ator, sempre desfeita: `ok`, `negado` ou o erro inesperado.
create function pg_temp.attempt(p_actor text, p_tbl text, p_op text, p_sql text) returns text language plpgsql as $$
declare
  actor_id text := (select val from refs where key = p_actor);
  db_role text := case p_actor when 'anon' then 'anon' else 'authenticated' end;
  has_grant boolean := pg_temp.granted(case p_actor when 'anon' then 'anon' else 'authenticated' end, p_tbl, p_op);
  command text := pg_temp.fill(p_sql);
  n bigint := 0;
  result text;
begin
  begin
    perform set_config('request.jwt.claims', json_strip_nulls(json_build_object('sub', actor_id, 'role', db_role))::text, true);
    perform set_config('role', db_role, true);
    execute command;
    get diagnostics n = row_count;
    result := case when n > 0 then 'ok' else 'negado' end;
    raise exception 'desfazer' using errcode = 'P0154';
  exception
    when sqlstate 'P0154' then null;
    when insufficient_privilege then
      -- Recusa do GRANT e política recusando a linha nova têm o mesmo SQLSTATE (42501), e o PL/pgSQL não expõe de onde
      -- veio: resta a mensagem, que depende de `lc_messages`. O banco de teste fala inglês; em outro idioma o teste falha
      -- fechado (a recusa da política vira "erro" e reprova), nunca passa por engano.
      result := case when not has_grant or sqlerrm like 'new row violates row-level security policy%' then 'negado'
                     else 'erro 42501 com o privilégio concedido: ' || sqlerrm end;
    when others then result := 'erro ' || sqlstate || ': ' || sqlerrm;
  end;
  return result;
end;
$$;

-- O comando de uma operação sobre a linha (dentro ou fora) de uma tabela.
create function pg_temp.command(p_tbl text, p_upd text, p_op text, p_where text, p_insert text) returns text language sql stable as $$
  select case p_op
    when 'S' then format('select 1 from public.%I where %s', p_tbl, p_where)
    when 'I' then format('insert into public.%I %s', p_tbl, coalesce(p_insert, 'default values'))
    when 'U' then format('update public.%I set %s where %s', p_tbl, coalesce(p_upd,
      (select format('%1$I = %1$I', a.attname) from pg_attribute as a
       where a.attrelid = ('public.' || quote_ident(p_tbl))::regclass and a.attnum > 0 and not a.attisdropped
         and a.attidentity = '' and a.attgenerated = ''
       order by a.attnum limit 1)), p_where)
    when 'D' then format('delete from public.%I where %s', p_tbl, p_where)
  end
$$;

-- As linhas da declaração existem: sem isso um "negado" passaria por falta de dado.
create function pg_temp.missing_rows() returns setof text language plpgsql as $$
declare
  d record;
  w text;
  present boolean;
begin
  for d in select * from declared loop
    foreach w in array array_remove(array[d.dentro, d.fora], null) loop
      execute pg_temp.fill(format('select exists (select 1 from public.%I where %s)', d.tbl, w)) into present;
      if not present then return next d.tbl || ': ' || w; end if;
    end loop;
  end loop;
end;
$$;

create temp table results (tbl text, papel text, alvo text, op text, esperado text, obtido text);

create function pg_temp.run_matrix() returns void language plpgsql as $$
declare
  d record;
  actor text;
  cell text;
  side_name text;
  w text;
  allowed text;
  o text;
  command text;
  got text;
begin
  for d in select * from declared order by declared.tbl loop
    foreach actor in array array['aluno', 'porta_voz', 'lider', 'coordenacao', 'delegada', 'nacional', 'espera', 'bloqueado', 'anon', 'monitor', 'coord_casa'] loop
      cell := to_jsonb(d) ->> actor;
      foreach side_name in array array['dentro', 'fora'] loop
        w := case side_name when 'dentro' then d.dentro else d.fora end;
        continue when w is null;
        allowed := split_part(cell, '/', case side_name when 'dentro' then 1 else 2 end);
        foreach o in array array['S', 'I', 'U', 'D'] loop
          command := pg_temp.command(d.tbl, d.upd, o, w, case side_name when 'dentro' then d.ins_dentro else d.ins_fora end);
          if o = 'I' and d.tbl = 'profile_background' then
            -- Uma linha por pessoa: o insert é tentado com a vaga aberta, e a linha volta em seguida.
            begin
              execute pg_temp.fill(format('delete from public.profile_background where %s', w));
              got := pg_temp.attempt(actor, d.tbl, o, command);
              raise exception 'desfazer' using errcode = 'P0155';
            exception when sqlstate 'P0155' then null;
            end;
          else
            got := pg_temp.attempt(actor, d.tbl, o, command);
          end if;
          insert into results values (d.tbl, actor, side_name, o, case when position(o in allowed) > 0 then 'ok' else 'negado' end, got);
        end loop;
      end loop;
    end loop;
  end loop;
end;
$$;

select plan(8);

select is_empty(
  $$ select coalesce(c.tbl, d.tbl) as tbl, case when d.tbl is null then 'sem linha na declaração' else 'não existe' end as problema
     from (select relname::text as tbl from pg_class where relnamespace = 'public'::regnamespace and relkind in ('r', 'p', 'v', 'm', 'f')) as c
     full join declared as d on d.tbl = c.tbl
     where c.tbl is null or d.tbl is null $$,
  'toda tabela ou visão de public está na matriz, e só elas (falha fechado)'
);

select is_empty(
  $$ select c.relname, r.role
     from pg_class as c cross join (values ('anon'), ('authenticated')) as r (role)
     where c.relnamespace = 'app'::regnamespace and c.relkind in ('r', 'p', 'v', 'm', 'f')
       and (has_table_privilege(r.role, c.oid, 'select, insert, update, delete, truncate, references, trigger')
            or has_any_column_privilege(r.role, c.oid, 'select, insert, update, references')) $$,
  'nenhuma tabela ou visão de app é alcançada direto por anon ou authenticated'
);

select is_empty(
  $$ select tbl, 'falta o SET do update' as problema from declared where upd is null and pg_temp.granted('authenticated', tbl, 'U')
     union all
     select tbl, 'falta o INSERT' from declared where (ins_dentro is null or (fora is not null and ins_fora is null))
       and pg_temp.granted('authenticated', tbl, 'I') $$,
  'onde o navegador pode inserir ou alterar, o comando testado é declarado'
);

select is_empty('select * from pg_temp.missing_rows()', 'cada linha declarada (dentro e fora) existe');

select pg_temp.run_matrix();

select is_empty(
  'select * from results where obtido <> esperado order by 1, 2, 3, 4',
  'cada operação de cada papel, dentro e fora do escopo, dá o resultado declarado'
);

select is(
  (select count(*) from results),
  (select 44 * (count(*) + count(fora)) from declared),
  'a matriz inteira foi executada (tabela × 11 atores × 4 operações × dentro e fora)'
);

-- R16: cada ator tem leitura negada fora do escopo.
select is(
  (select count(distinct papel) from results where alvo = 'fora' and op = 'S' and obtido = 'negado'),
  11::bigint, 'cada ator tem leitura fora do escopo negada'
);

-- O portão (ADR 0008 §1): quem está na espera ou bloqueado lê o próprio perfil e nem o próprio vínculo de território.
select results_eq(
  $$ select a.actor, pg_temp.attempt(a.actor, 'profiles', 'S', 'select 1 from public.profiles where id = {' || a.actor || '}'),
            pg_temp.attempt(a.actor, 'unit_members', 'S', 'select 1 from public.unit_members where profile_id = {' || a.actor || '}')
     from (values ('bloqueado'), ('espera')) as a (actor) order by 1 $$,
  $$ values ('bloqueado', 'ok', 'negado'), ('espera', 'ok', 'negado') $$,
  'na espera ou bloqueado: só o próprio perfil'
);

select * from finish();
rollback;
