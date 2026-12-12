-- A conversão da antiga `house_transfer_window` em `cycle_windows` (#607, ADR 0016; pedida na revisão do #616):
-- janela aberta vira troca "aberta" (forçada), fechada vira "automático" (sem ciclo com data, continua fechada), e
-- quem mudou e quando são mantidos. A migration já rodou, então aqui a tabela antiga é recriada só nesta transação
-- e as duas instruções da conversão rodam de novo. tests/cycle-windows-conversion.test.ts confere que elas são, letra
-- por letra, as de supabase/migrations/20261212150000_ciclos.sql.
begin;
create extension if not exists pgtap with schema extensions;

select plan(7);

create table public.house_transfer_window (
  singleton boolean primary key default true check (singleton),
  is_open boolean not null,
  changed_at timestamptz,
  changed_by uuid
);

create function pg_temp.convert() returns void language plpgsql as $fn$
begin
  delete from public.cycle_windows where singleton;
  -- conversão: início
insert into public.cycle_windows (singleton, swap_mode, changed_at, changed_by)
select true, case when w.is_open then 'open' else 'auto' end, w.changed_at, w.changed_by
from public.house_transfer_window as w;
insert into public.cycle_windows (singleton) values (true) on conflict (singleton) do nothing;
  -- conversão: fim
end;
$fn$;

-- Aberta: vira "aberta", com a data de quem abriu.
insert into public.house_transfer_window (is_open, changed_at) values (true, '2026-11-30 10:00:00+00');
select pg_temp.convert();
select is((select swap_mode from public.cycle_windows), 'open', 'janela aberta vira troca aberta');
select is((select registration_mode from public.cycle_windows), 'auto', 'o cadastro começa no automático');
select is((select changed_at from public.cycle_windows), '2026-11-30 10:00:00+00'::timestamptz, 'a data da última mudança é mantida');

-- Fechada: vira "automático".
update public.house_transfer_window set is_open = false where singleton;
select pg_temp.convert();
select is((select swap_mode from public.cycle_windows), 'auto', 'janela fechada vira automático');
select is((select app.swap_window_open()), false, 'sem ciclo com data, o automático continua fechado');

-- Sem linha na tabela antiga: uma linha nova, toda no automático.
delete from public.house_transfer_window where singleton;
select pg_temp.convert();
select is((select count(*)::int from public.cycle_windows), 1, 'sem linha antiga, nasce uma linha');
select is((select swap_mode || '/' || registration_mode from public.cycle_windows), 'auto/auto', '... no automático');

select * from finish();
rollback;
