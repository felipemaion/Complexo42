-- #637: quantas respostas de atividade esperam a aprovação de quem chama, para o contador do menu e do Início. A regra
-- é a de `managed_activities` (app.can_approve_response em conjunto): só entregues, nunca a própria, nunca as de
-- atividade cancelada. Só um número; quem não publica em lugar nenhum sai antes de qualquer varredura.
--
-- Para desfazer: drop function public.activity_approvals_pending(); drop index public.activity_responses_delivered_idx;

create index activity_responses_delivered_idx on public.activity_responses (activity_id) where status = 'delivered';

create function public.activity_approvals_pending()
returns integer
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  me uuid := (select auth.uid());
  root_manager boolean;
  total integer;
begin
  if not app.is_activity_staff() then
    return 0;
  end if;
  root_manager := exists (
    select 1 from app.my_scopes() as s join public.units as u on u.id = s.unit_id where u.parent_id is null and s.role = 'manager');
  with pending as materialized (
    select r.profile_id, a.unit_id, a.house_key
    from public.activity_responses as r
    join public.activities as a on a.id = r.activity_id
    where r.status = 'delivered' and a.status <> 'cancelled' and r.profile_id <> me
  ),
  combos as materialized (select * from app.my_activity_combos()),
  led as materialized (select * from app.my_led_people())
  select count(*)::integer into total
  from pending as p
  join combos as c on c.unit_id = p.unit_id and c.house_key is not distinct from p.house_key
  left join led as l on l.profile_id = p.profile_id
  where root_manager or c.publishes or (l.profile_id is not null and (p.house_key is null or l.house_key = p.house_key));
  return total;
end;
$$;

revoke execute on function public.activity_approvals_pending() from public, anon;
grant execute on function public.activity_approvals_pending() to authenticated;

comment on function public.activity_approvals_pending() is
  'Quantas entregas de atividade esperam a aprovação de quem chama (#637). Só o número.';
