-- A chave de nome de habilidade (#412): sem caixa, sem acento, sem espaço nas pontas nem repetido no meio. Os casos
-- são os de src/modules/skills/domain/skill-name.test.ts, para a tela e o banco darem a mesma chave.
begin;
create extension if not exists pgtap with schema extensions;
set search_path = public, extensions;
select plan(6);

select is(app.norm_text('  Solda   Fina '), 'solda fina', 'junta os espaços do meio e tira os das pontas');
select is(app.norm_text('Eletrônica  e   CIRCUITOS'), 'eletronica e circuitos', 'sem caixa e sem acento');
select is(app.norm_text('Excel'), 'excel', 'nome simples');

insert into public.skills (category, name, aliases) values ('Teste de chave', 'Solda fina', array['Ferro   de solda', 'ferro de solda']);
select is((select aliases from public.skills where name = 'Solda fina'), array['ferro de solda'], 'sinônimos que só diferem em espaços viram um');
select throws_ok($$ insert into public.skills (category, name) values ('Teste de chave', 'Solda   Fina') $$, '23505', null, 'nome que só difere em espaços é o mesmo nome');
select is((select count(*)::int from pg_index where indexrelid in ('public.skills_name_norm_key'::regclass, 'public.skill_suggestions_open_name_idx'::regclass) and indisvalid), 2, 'os índices da chave seguem válidos');

select * from finish();
rollback;
