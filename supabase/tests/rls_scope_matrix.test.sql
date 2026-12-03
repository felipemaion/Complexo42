-- Matriz gerada papel × tabela × operação (#154, parte b; AGENTS.md R5 e R16). A parte (a), rls_matrix.test.sql, confere o
-- PRIVILÉGIO de cada tabela; a permissions_matrix.test.sql confere as regras caso a caso. Aqui cada operação é EXECUTADA,
-- como cada papel, sobre uma linha dentro e uma fora do escopo, e o resultado vem da declaração abaixo.
--
-- Papéis (todos membros ativos, com casa aceita):
--   aluno        `aluno`, membro da equipe A (SP)
--   lider        líder da equipe A
--   coordenacao  gestor de SP (a equipe A está abaixo; a equipe M, de Minas, não), SEM delegação do questionário
-- Linha DENTRO: do aluno ou da equipe A. Linha FORA: de `fora`, na equipe M, ou da própria equipe M.
--
-- Célula "dentro/fora": letras das operações que dão certo (S select, I insert, U update, D delete). O que falta é negado,
-- e negado quer dizer 42501 ou nenhuma linha: qualquer outro erro reprova. Cada operação é desfeita logo depois.
-- Falha fechado: tabela ou visão de `public` sem linha reprova, e nada de `app` pode ser alcançado direto pelo navegador.
begin;
create extension if not exists pgtap with schema extensions;

truncate public.news, public.questionnaire_data_grants, public.role_assignments, public.unit_members, public.house_members,
  public.team_tasks, public.team_missions, public.units;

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

create temp table people (name text primary key, id uuid not null unique);
insert into people values
  ('aluno',       '00000000-0000-0000-0000-00000000b001'),
  ('lider',       '00000000-0000-0000-0000-00000000b002'),
  ('coordenacao', '00000000-0000-0000-0000-00000000b003'),
  ('fora',        '00000000-0000-0000-0000-00000000b004'),
  ('delegada',    '00000000-0000-0000-0000-00000000b005'),  -- gestão de SP com delegação do questionário (ADR 0014)
  ('novo',        '00000000-0000-0000-0000-00000000b006');  -- alvo das concessões de papel

insert into auth.users (id) select id from people;
insert into public.profiles (id, display_name_enc, municipality_code, consent_version)
select id, 'v1.AAAAAAAAAAAAAAAA.BBBBBBBBBBBBBBBBBBBBBB', 3304557, 'v1' from people;
update public.profiles set access_status = 'active', status = 'active' where id in (select id from people);
insert into public.consent_acceptances (user_id, version) select id, 'v1' from people;
insert into public.houses (key, active) select 'casa-' || replace(name, '_', '-'), true from people;
insert into public.house_members (profile_id, house_key, join_method, accepted_at)
select id, 'casa-' || replace(name, '_', '-'), 'self', now() from people;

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
from (values ('aluno', 'team_a', 'member'), ('lider', 'team_a', 'lead'), ('fora', 'team_m', 'member')) as v (person, unit, member_role)
join people as p on p.name = v.person join public.units as u on u.slug = v.unit;

insert into public.role_assignments (profile_id, role, unit_id)
select p.id, v.role, u.id
from (values ('coordenacao', 'manager', 'sp'), ('delegada', 'manager', 'sp'),
             ('aluno', 'spokesperson', 'team_a'), ('fora', 'spokesperson', 'team_m')) as v (person, role, unit)
join people as p on p.name = v.person join public.units as u on u.slug = v.unit;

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
insert into public.profile_contacts (profile_id, whatsapp_enc, whatsapp_hmac) select person, enc, repeat(hex, 64) from side;
insert into public.profile_background (profile_id, education_level_enc) select person, enc from side;
insert into public.profile_photos (profile_id, photo_enc) select person, enc from side;
insert into public.profile_academy_years (profile_id, year_hmac, year_enc, state) select person, repeat(hex, 64), enc, 'pending' from side;
insert into public.profile_badge_prefs (profile_id, badge_kind, position) select person, 'house', 1 from side;
insert into public.skills (name, category) values ('Habilidade da matriz', 'Teste');
insert into public.profile_skills (profile_id, skill_id) select person, (select id from public.skills where name = 'Habilidade da matriz') from side;
insert into public.skill_suggestions (profile_id, name) select person, 'Sugestão ' || hex from side;
insert into public.questionnaire_consents (profile_id, term_version) select person, 'termo-exemplo-1' from side;
insert into public.questionnaire_results (profile_id, term_version, house_key, source, totem_state)
select s.person, 'termo-exemplo-1', h.house_key, 'questionnaire', 'undecided'
from side as s join public.house_members as h on h.profile_id = s.person;
insert into public.house_analysis_requests (profile_id, term_version, tied_axes, answers_enc, status)
select person, 'termo-exemplo-1', array['house1'], enc, 'open' from side;
insert into public.news (unit_id, title, body) select unit, 'Novidade', 'Texto' from side;
insert into public.team_missions (id, unit_id, title, owner_id, due_on) select row_id, unit, 'Missão', person, current_date from side;
insert into public.team_tasks (mission_id, unit_id, title, assignee_id, due_on) select row_id, unit, 'Tarefa', person, current_date from side;
insert into public.team_task_events (unit_id, mission_id, event, subject_id) select unit, row_id, 'mission_created', person from side;

-- ---------------------------------------------------------------------------------------
-- A declaração. Colunas: tabela; filtro da linha dentro; filtro da linha fora (nulo: catálogo, sem linha de outra pessoa
-- nem de outra equipe); célula de cada papel; e, só onde o navegador escreve, o SET do update e o INSERT de cada lado.
-- Sem esses três, o teste tenta a escrita mais simples, que tem de ser recusada.
-- ---------------------------------------------------------------------------------------
create temp table declared (
  tbl text primary key, dentro text not null, fora text,
  aluno text not null, lider text not null, coordenacao text not null,
  upd text, ins_dentro text, ins_fora text
);
insert into declared (tbl, dentro, fora, aluno, lider, coordenacao) values
  ('access_allowlist',        $$email_hmac = repeat('a', 64)$$, $$email_hmac = repeat('f', 64)$$, '/', '/', '/'),
  ('access_waitlist_hmac',    'profile_id = {aluno}', 'profile_id = {fora}', '/', '/', '/'),
  ('audit_log',               $$target_id = {aluno} and event = 'member_blocked'$$, $$target_id = {fora} and event = 'member_blocked'$$, '/', '/', 'S/'),
  ('consent_acceptances',     'user_id = {aluno}', 'user_id = {fora}', 'S/', '/', '/'),
  ('contact_visibility',      'profile_id = {aluno}', 'profile_id = {fora}', 'S/', '/', '/'),
  ('house_analysis_requests', 'profile_id = {aluno}', 'profile_id = {fora}', 'S/', '/', '/'),
  ('profile_academy_years',   'profile_id = {aluno}', 'profile_id = {fora}', 'S/', '/', 'S/'),
  ('profile_badge_prefs',     'profile_id = {aluno}', 'profile_id = {fora}', 'S/', '/', '/'),
  ('profile_contacts',        'profile_id = {aluno}', 'profile_id = {fora}', 'S/', '/', '/'),
  -- A miniatura é vista por todo membro ativo (#308); apagar, só a própria.
  ('profile_photos',          'profile_id = {aluno}', 'profile_id = {fora}', 'SD/S', 'S/S', 'S/S'),
  -- Liderar a equipe não abre perfil (ADR 0019): o nome vem só pela função da tela da equipe.
  ('profile_skills',          'profile_id = {aluno}', 'profile_id = {fora}', 'S/', '/', 'S/'),
  ('profiles',                'id = {aluno}', 'id = {fora}', 'S/', '/', 'S/'),
  ('questionnaire_consents',  'profile_id = {aluno}', 'profile_id = {fora}', 'S/', '/', '/'),
  -- A concessão só é lida por quem a recebeu e pela raiz: nenhum dos três papéis.
  ('questionnaire_data_grants', 'grantee_id = {delegada}', null, '/', '/', '/'),
  ('questionnaire_results',   'profile_id = {aluno}', 'profile_id = {fora}', 'S/', '/', '/'),
  ('skill_suggestions',       'profile_id = {aluno}', 'profile_id = {fora}', 'S/', '/', '/'),
  ('news',                    'unit_id = {team_a}', 'unit_id = {team_m}', 'S/', 'S/', '/'),
  ('team_missions',           'unit_id = {team_a}', 'unit_id = {team_m}', 'S/', 'S/', 'S/'),
  ('team_tasks',              'unit_id = {team_a}', 'unit_id = {team_m}', 'S/', 'S/', 'S/'),
  ('team_task_events',        'unit_id = {team_a}', 'unit_id = {team_m}', 'S/', 'S/', 'S/'),
  ('unit_members',            'unit_id = {team_a} and profile_id = {aluno}', 'unit_id = {team_m} and profile_id = {fora}', 'S/', '/', 'S/'),
  -- Catálogos: todo membro lê; ninguém escreve pelo navegador.
  ('districts',               'code = (select min(code) from public.districts)', null, 'S/', 'S/', 'S/'),
  ('municipalities',          'code = 3304557', null, 'S/', 'S/', 'S/'),
  ('houses',                  $$key = 'casa-aluno'$$, null, 'S/', 'S/', 'S/'),
  ('house_transfer_window',   'is_open is not null', null, 'S/', 'S/', 'S/'),
  ('skills',                  $$name = 'Habilidade da matriz'$$, null, 'S/', 'S/', 'S/'),
  ('unit_types',              $$key = 'team'$$, null, 'S/', 'S/', 'S/');

insert into declared values
  ('house_members', 'profile_id = {aluno}', 'profile_id = {fora}', 'S/', '/', 'SU/', 'left_at = now()', null, null),
  ('units', 'id = {team_a}', 'id = {team_m}', 'S/', 'S/', 'SU/', 'name = name', null, null),
  ('profile_background', 'profile_id = {aluno}', 'profile_id = {fora}', 'SIU/', '/', 'S/', 'occupation_enc = occupation_enc',
    '(profile_id) values ({aluno})', '(profile_id) values ({fora})'),
  ('role_assignments', $$profile_id = {aluno} and role = 'spokesperson'$$, $$profile_id = {fora} and role = 'spokesperson'$$,
    'S/', '/', 'SIU/', 'revoked_at = now()',
    $$(profile_id, role, unit_id, granted_by) values ({novo}, 'monitor', {team_a}, auth.uid())$$,
    $$(profile_id, role, unit_id, granted_by) values ({novo}, 'monitor', {team_m}, auth.uid())$$);

-- Uma operação como uma pessoa, sempre desfeita: `ok`, `negado` ou o erro inesperado.
create function pg_temp.attempt(p_actor text, p_sql text) returns text language plpgsql as $$
declare
  actor_id text := (select val from refs where key = p_actor);
  command text := pg_temp.fill(p_sql);
  n bigint := 0;
  result text;
begin
  begin
    perform set_config('request.jwt.claims', json_build_object('sub', actor_id, 'role', 'authenticated')::text, true);
    set local role authenticated;
    execute command;
    get diagnostics n = row_count;
    result := case when n > 0 then 'ok' else 'negado' end;
    raise exception 'desfazer' using errcode = 'P0154';
  exception
    when sqlstate 'P0154' then null;
    when insufficient_privilege then result := 'negado';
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
    foreach actor in array array['aluno', 'lider', 'coordenacao'] loop
      cell := case actor when 'aluno' then d.aluno when 'lider' then d.lider else d.coordenacao end;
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
              got := pg_temp.attempt(actor, command);
              raise exception 'desfazer' using errcode = 'P0155';
            exception when sqlstate 'P0155' then null;
            end;
          else
            got := pg_temp.attempt(actor, command);
          end if;
          insert into results values (d.tbl, actor, side_name, o, case when position(o in allowed) > 0 then 'ok' else 'negado' end, got);
        end loop;
      end loop;
    end loop;
  end loop;
end;
$$;

select plan(6);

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
       and (has_table_privilege(r.role, c.oid, 'select, insert, update, delete')
            or has_any_column_privilege(r.role, c.oid, 'select, insert, update')) $$,
  'nenhuma tabela ou visão de app é alcançada direto por anon ou authenticated'
);

select is_empty('select * from pg_temp.missing_rows()', 'cada linha declarada (dentro e fora) existe');

select pg_temp.run_matrix();

select is_empty(
  'select * from results where obtido <> esperado order by 1, 2, 3, 4',
  'cada operação de cada papel, dentro e fora do escopo, dá o resultado declarado'
);

select is(
  (select count(*) from results),
  (select 12 * (count(*) + count(fora)) from declared),
  'a matriz inteira foi executada (tabela × 3 papéis × 4 operações × dentro e fora)'
);

-- R16: cada papel tem leitura negada fora do escopo.
select is(
  (select count(distinct papel) from results where alvo = 'fora' and op = 'S' and obtido = 'negado'),
  3::bigint, 'cada papel tem leitura fora do escopo negada'
);

select * from finish();
rollback;
