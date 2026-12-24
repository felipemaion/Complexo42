-- Trilha da série inicial (#762, ADR 0029 §4 e §5): a pessoa na D salva e entrega; quem muda a série confirma ou devolve; o que
-- é pessoal some ao confirmar, ao sair da D e 30 dias depois do prazo final ou do envio, menos os links confirmados, que ficam
-- enquanto a pessoa estiver na casa; ler de outra pessoa é registrado.
-- Dados fictícios.
begin;
create extension if not exists pgtap with schema extensions;

select plan(59);

truncate public.badge_images, public.profile_badges, public.badges, public.questionnaire_data_grants, public.role_assignments, public.unit_members, public.series_trail_items, public.series_trail_links, public.series_trail_videos, public.series_events, public.house_members, public.news_reads, public.news,
  public.mission_template_items, public.mission_template_dependencies, public.mission_template_tasks, public.mission_template_spheres, public.mission_templates, public.team_task_items, public.team_task_dependencies, public.team_tasks, public.team_missions, public.unit_coverage, public.contact_requests, public.team_swap_requests, public.profile_region_overrides, public.relocation_requests, public.activity_link_checks, public.activity_response_links, public.activity_courses, public.activity_responses, public.activities, public.units;
delete from public.cycles;

create function pg_temp.add_unit(p_type text, p_parent text, p_slug text, p_state char(2) default null)
returns void language sql as $$
  insert into public.units (type_id, parent_id, slug, name, state_code, path)
  select t.id, (select u.id from public.units as u where u.slug = p_parent), p_slug, p_slug, p_state, p_slug::extensions.ltree
  from public.unit_types as t where t.key = p_type
$$;
select pg_temp.add_unit('national', null, 'br');
select pg_temp.add_unit('state', 'br', 'sp', 'SP');
select pg_temp.add_unit('region', 'sp', 'abc');
select pg_temp.add_unit('team', 'abc', 'eq1');
select pg_temp.add_unit('region', 'sp', 'zl');
select pg_temp.add_unit('team', 'zl', 'eqz');

create temp table unit_ids (slug text primary key, id uuid not null);
insert into unit_ids select slug, id from public.units;
grant select on unit_ids to authenticated;
create function pg_temp.unit(p_slug text) returns uuid language sql stable as $$ select id from unit_ids where slug = p_slug $$;

create temp table people (name text primary key, id uuid not null unique);
insert into people values
  ('lider', '00000000-0000-0000-0000-000000060501'),  -- líder da casa de Atenas no ABC
  ('lzl',   '00000000-0000-0000-0000-000000060502'),  -- líder da casa de Atenas na ZL (outra região)
  ('mon',   '00000000-0000-0000-0000-000000060503'),  -- monitor do ABC
  ('spm',   '00000000-0000-0000-0000-000000060504'),  -- gestor de SP
  ('nat',   '00000000-0000-0000-0000-000000060505'),  -- gestora da Nacional
  ('ana',   '00000000-0000-0000-0000-000000060506'),  -- membro, Atenas, ABC
  ('bia',   '00000000-0000-0000-0000-000000060507'),  -- membro, Atenas, ABC
  ('rui',   '00000000-0000-0000-0000-000000060508');  -- membro, casa sem séries, ABC
insert into auth.users (id, email) select id, name || '.605@exemplo.org' from people;
create function pg_temp.person(p_name text) returns uuid language sql stable as $$ select id from people where name = p_name $$;
create function pg_temp.login(p_name text) returns void language sql security definer as $$
  select set_config('request.jwt.claims', json_build_object('sub', pg_temp.person(p_name), 'role', 'authenticated')::text, true);
$$;
grant select on people to authenticated;

insert into public.profiles (id, display_name_enc, municipality_code, state_code, consent_version)
select id, 'v1.AAAAAAAAAAAAAAAA.BBBBBBBBBBBBBBBBBBBBBB', 3550308, 'SP', 'v1' from people;
insert into public.consent_acceptances (user_id, version) select id, app.current_consent_version() from public.profiles on conflict do nothing;
update public.profiles set access_status = 'active', status = 'active' where id in (select id from people);
insert into public.houses (key, active) values ('atenas', true), ('casa-x605', true) on conflict (key) do nothing;
insert into public.houses (key, active) select 'g-' || id::text, true from people on conflict do nothing;
insert into public.house_members (profile_id, house_key, join_method, joined_at, accepted_at)
select p.id,
       case when p.name in ('lider', 'lzl', 'ana', 'bia') then 'atenas' when p.name = 'rui' then 'casa-x605' else 'g-' || p.id::text end,
       'self', now() - interval '20 days', now() - interval '19 days'
from people as p on conflict do nothing;
delete from public.unit_members where profile_id in (select id from people);
insert into public.unit_members (unit_id, profile_id)
select case when name = 'lzl' then pg_temp.unit('eqz') else pg_temp.unit('eq1') end, id from people;
insert into public.role_assignments (profile_id, role, unit_id) values
  (pg_temp.person('mon'), 'monitor', pg_temp.unit('abc')),
  (pg_temp.person('spm'), 'manager', pg_temp.unit('sp')),
  (pg_temp.person('nat'), 'manager', pg_temp.unit('br'));
insert into public.role_assignments (profile_id, role, unit_id, house_key) values
  (pg_temp.person('lider'), 'house_coordinator', pg_temp.unit('abc'), 'atenas'),
  (pg_temp.person('lzl'), 'house_coordinator', pg_temp.unit('zl'), 'atenas');

insert into public.series_trail_houses (house_key, active_since) values ('atenas', now() - interval '19 days')
on conflict (house_key) do update set active_since = excluded.active_since;
create function pg_temp.enc() returns text language sql immutable as $$ select 'v1.AAAAAAAAAAAAAAAA.BBBBBBBBBBBBBBBBBBBBBB' $$;
create function pg_temp.links() returns jsonb language sql security definer as $$
  select jsonb_object_agg(n, pg_temp.enc()) from unnest(app.link_check_networks()) as n
$$;
grant execute on function pg_temp.links(), pg_temp.enc() to authenticated;
create function pg_temp.save(p_item text, p_value jsonb) returns text language sql as $$
  select format('select public.save_series_item(%L, %L::jsonb, true)', p_item, p_value)
$$;

select ok(not has_function_privilege('anon', 'public.save_series_item(text, jsonb, boolean)', 'execute'), 'anônimo não salva');
select ok(not has_table_privilege('authenticated', 'public.series_trail_items', 'select'), 'itens não se leem pela API');
select ok(not has_table_privilege('authenticated', 'public.series_trail_links', 'select'), 'nem os links');
select ok(not has_table_privilege('authenticated', 'public.series_trail_videos', 'select'), 'nem o vídeo');

set local role authenticated;
select pg_temp.login('rui');
select throws_ok($$ select public.save_series_item('columns', '["nature"]'::jsonb) $$, '42501', null, 'casa sem trilha não salva');
select pg_temp.login('ana');
select throws_ok(pg_temp.save('columns', '["nature","health"]'), '22023', null, 'entregar pede três colunas');
select throws_ok(pg_temp.save('networks', jsonb_build_object('youtube', pg_temp.enc())), '22023', null, 'entregar pede todas as redes');
select throws_ok(pg_temp.save('analysis', '"texto em claro"'), '22023', null, 'análise só cifrada');
select lives_ok(pg_temp.save('networks', pg_temp.links()), 'entrega as redes');
select lives_ok(pg_temp.save('columns', '["nature","health","technology"]'), 'entrega as colunas');
select lives_ok(pg_temp.save('analysis', to_jsonb(pg_temp.enc())), 'entrega a análise');
select throws_ok(pg_temp.save('analysis', to_jsonb(pg_temp.enc())), 'C8103', null, 'entregue não se troca');
select throws_ok(format($$ select public.series_trail_for(%L) $$, pg_temp.person('ana')), '42501', null, 'ninguém lê a própria como revisor');

-- O vídeo é um por pessoa
select pg_temp.login('ana');
select throws_ok(format($$ select public.set_series_video(%L, 'https://youtu.be/a') $$, pg_temp.person('ana')), '42501', null, 'ninguém informa o próprio vídeo');
select pg_temp.login('lzl');
select throws_ok(format($$ select public.set_series_video(%L, 'https://youtu.be/a') $$, pg_temp.person('ana')), '42501', null, 'nem líder de outra região');
select pg_temp.login('lider');
select throws_ok(format($$ select public.set_series_video(%L, 'https://exemplo.org/a') $$, pg_temp.person('ana')), '22023', null, 'só vídeo de endereço aceito');
select lives_ok(format($$ select public.set_series_video(%L, 'https://youtu.be/a') $$, pg_temp.person('ana')), 'o líder informa o vídeo da pessoa');
select pg_temp.login('ana');
select is(public.my_series_trail() ->> 'video_url', 'https://youtu.be/a', 'a pessoa vê o vídeo dela');
select pg_temp.login('bia');
select is(public.my_series_trail() ->> 'video_url', null, 'a colega do mesmo território não');
select pg_temp.login('lider');
select is(jsonb_array_length(public.my_series_trail() -> 'items'), 0, 'o líder também tem trilha');

select pg_temp.login('mon');
select is((select count(*)::int from public.series_trail_pending_in('atenas', pg_temp.unit('abc'))), 0, 'monitor não vê o que falta confirmar');
select throws_ok(format($$ select public.series_trail_for(%L) $$, pg_temp.person('ana')), '42501', null, 'monitor não lê');
select pg_temp.login('lider');
select is((select delivered from public.series_trail_pending_in('atenas', pg_temp.unit('abc')) where profile_id = pg_temp.person('ana')), 3, 'o líder vê três itens a confirmar');
select throws_ok(format($$ select public.set_series(%L, 'c', 'trail_done') $$, pg_temp.person('ana')), '22023', null, 'sem tudo confirmado não passa');
select is(jsonb_array_length(public.series_trail_for(pg_temp.person('ana')) -> 'links'), 5, 'o líder lê os links');
select throws_ok(format($$ select public.review_series_item(%L, 'columns', 'porque sim') $$, pg_temp.person('ana')), '22023', null, 'motivo fora da lista');
select lives_ok(format($$ select public.review_series_item(%L, 'networks', null) $$, pg_temp.person('ana')), 'confirma as redes');

reset role;
select is((select count(*)::int from public.series_trail_links), 5, 'confirmadas, os links ficam');
select is((select count(*)::int from public.audit_log where event = 'series_trail_viewed' and target_id = pg_temp.person('ana')), 1, 'a leitura fica registrada');
set local role authenticated;
select pg_temp.login('ana');
select is((select count(*)::int from public.list_contact_views()), 1, 'a pessoa vê quem leu');
select pg_temp.login('lider');
select lives_ok(format($$ select public.review_series_item(%L, 'columns', null) $$, pg_temp.person('ana')), 'confirma as colunas');
select lives_ok(format($$ select public.set_series(%L, 'b', 'direct_entry') $$, pg_temp.person('ana')), 'ingresso direto sai da D');
reset role;
select is((select count(*)::int from public.series_trail_items where analysis_enc is not null), 0, 'ao sair da D, a análise some');
select is((select count(*)::int from public.series_trail_links), 5, 'e os links confirmados ficam');

-- Fora da D, só quem pode mudar a série lê os links, e cada leitura é registrada.
set local role authenticated;
select pg_temp.login('nat');
select is(jsonb_array_length(public.series_trail_for(pg_temp.person('ana')) -> 'links'), 5, 'quem muda a série ainda lê os links');
select pg_temp.login('mon');
select throws_ok(format($$ select public.series_trail_for(%L) $$, pg_temp.person('ana')), '42501', null, 'o monitor continua sem ler');
select pg_temp.login('ana');
select is(jsonb_array_length(public.export_own_data() -> 'series_trail_links'), 5, 'a pessoa os leva em Baixar meus dados');
reset role;
select is((select count(*)::int from public.audit_log where event = 'series_trail_viewed' and actor_id = pg_temp.person('nat') and target_id = pg_temp.person('ana')), 1,
  'a leitura dos links guardados fica registrada');

-- Voltar à D recomeça a trilha; links sem confirmação não sobrevivem à saída da D; encerrar o vínculo apaga tudo.
set local role authenticated;
select pg_temp.login('lider');
select lives_ok(format($$ select public.set_series(%L, 'd', 'other') $$, pg_temp.person('ana')), 'volta à D');
reset role;
select is((select count(*)::int from public.series_trail_links), 0, 'e os links guardados são apagados');
set local role authenticated;
select pg_temp.login('ana');
select public.save_series_item('networks', pg_temp.links(), true);
reset role;
-- Direto na tabela: quem já foi rebaixado não tem ingresso direto em set_series.
insert into public.series_events (house_member_id, from_level, to_level, reason)
select h.id, 'd', 'b', 'direct_entry' from public.house_members as h where h.profile_id = pg_temp.person('ana') and h.left_at is null;
select is((select count(*)::int from public.series_trail_links), 0, 'links que ninguém confirmou somem ao sair da D');
insert into public.series_trail_links (house_member_id, network, url_enc)
select h.id, 'youtube', pg_temp.enc() from public.house_members as h where h.profile_id = pg_temp.person('ana') and h.left_at is null;
select is((select count(*)::int from public.series_trail_links), 1, 'um link guardado, para o teste da saída da casa');
update public.house_members set left_at = now() where profile_id = pg_temp.person('ana') and left_at is null;
select is((select count(*)::int from public.series_trail_links), 0, 'ao sair da casa, os links guardados são apagados');

-- Depois dos quatro meses: a pessoa continua na D e ainda envia; o que não for conferido fica 30 dias.
update public.series_trail_houses set active_since = now() - interval '5 months';
update public.house_members set joined_at = now() - interval '6 months', accepted_at = now() - interval '6 months' where profile_id = pg_temp.person('bia');
set local role authenticated;
select pg_temp.login('bia');
select lives_ok(pg_temp.save('networks', pg_temp.links()), 'fora do prazo ainda envia as redes');
select lives_ok(pg_temp.save('columns', '["nature","health","technology"]'), 'e as colunas');
select lives_ok(format('select public.save_series_item(%L, %L::jsonb, false)', 'analysis', to_jsonb(pg_temp.enc())), 'e salva a análise sem enviar');
select is((select (i ->> 'keep_until')::timestamptz from jsonb_array_elements(public.my_series_trail() -> 'items') as i where i ->> 'item' = 'networks'),
  now() + interval '30 days', 'a entrega atrasada fica 30 dias');
select pg_temp.login('lider');
select is((select (i ->> 'keep_until')::timestamptz from jsonb_array_elements(public.series_trail_for(pg_temp.person('bia')) -> 'items') as i where i ->> 'item' = 'networks'),
  now() + interval '30 days', 'e o líder vê até quando');
select results_eq($$ select delivered, overdue, has_video, erase_at from public.series_trail_pending_in('atenas', pg_temp.unit('abc')) where profile_id = pg_temp.person('bia') $$,
  $$ values (2, true, false, now() + interval '30 days') $$, 'a lista avisa atraso, falta do vídeo e quando o envio é apagado');
select is_empty($$ select 1 from public.series_trail_pending_in('atenas', pg_temp.unit('abc')) where profile_id = pg_temp.person('lider') $$, 'e não traz o próprio líder');

-- Entregue antes do prazo final: 30 dias depois dele. Rascunho parado: só até o prazo final.
reset role;
update public.series_trail_houses set active_since = now() - interval '4 months' - interval '20 days';
update public.series_trail_items set delivered_at = now() - interval '3 months', updated_at = now() - interval '3 months';
set local role authenticated;
select pg_temp.login('bia');
select is((select array_agg(i ->> 'item' order by i ->> 'item') from jsonb_array_elements(public.my_series_trail() -> 'items') as i), array['columns', 'networks'],
  'passado o prazo final, o rascunho parado some e a entrega não');
select is(jsonb_array_length(public.my_series_trail() -> 'links'), 5, 'os links seguem a entrega das redes');
reset role;
update public.series_trail_houses set active_since = now() - interval '5 months' - interval '5 days';
set local role authenticated;
select pg_temp.login('bia');
select is(jsonb_array_length(public.export_own_data() -> 'series_trail_links'), 0, 'o que venceu não sai na exportação, mesmo sem ninguém abrir a trilha');
select is((select array_agg(i ->> 'item') from jsonb_array_elements(public.my_series_trail() -> 'items') as i), array['columns'], '30 dias depois do prazo final, a entrega não conferida some');
select is(jsonb_array_length(public.my_series_trail() -> 'links'), 0, 'com os links');
select lives_ok(pg_temp.save('networks', pg_temp.links()), 'e a pessoa pode enviar de novo');

-- A chamada diária do operador apaga sem ninguém abrir a trilha.
reset role;
update public.series_trail_items set delivered_at = now() - interval '3 months' where item = 'networks';
select app.purge_series_trail();
select is((select count(*)::int from public.series_trail_links), 0, 'a purga diária apaga os links vencidos');

-- Apagar um link do rascunho; o rascunho da etapa opcional não segura a passagem.
set local role authenticated;
select pg_temp.login('bia');
select public.save_series_item('networks', jsonb_build_object('youtube', pg_temp.enc(), 'instagram', pg_temp.enc()));
select public.save_series_item('networks', jsonb_build_object('youtube', pg_temp.enc()));
select is(jsonb_array_length(public.my_series_trail() -> 'links'), 1, 'o link que a pessoa apagou sai do rascunho');
select public.save_series_item('old_profile', '"other"');
reset role;
insert into public.series_trail_items (house_member_id, item, status)
select h.id, x, 'approved' from public.house_members as h, unnest(array['networks', 'columns', 'analysis']) as x
where h.profile_id = pg_temp.person('bia') and h.left_at is null
on conflict (house_member_id, item) do update set status = 'approved';
set local role authenticated;
select pg_temp.login('lider');
select lives_ok(format($$ select public.set_series(%L, 'c', 'trail_done') $$, pg_temp.person('bia')), 'com as três confirmadas, o rascunho do perfil antigo não segura a passagem');

select * from finish();
rollback;
