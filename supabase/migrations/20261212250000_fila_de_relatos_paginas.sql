-- Fila de relatos (#627): filtro por estado e período, e páginas por chave (sem offset). A permissão não muda: só a
-- triagem (`can_read_problem_reports`). Sem argumentos continua devolvendo até 200, como antes.

-- A ordem da fila: os novos primeiro, depois os tratados; em cada grupo, do mais recente para o mais antigo.
create index problem_reports_queue_idx on public.problem_reports ((status = 'handled'), created_at desc, id desc);

drop function public.problem_report_queue();
create function public.problem_report_queue(
  p_status text default null,
  p_since timestamptz default null,
  p_after_handled boolean default null,
  p_after_created timestamptz default null,
  p_after_id uuid default null,
  p_limit integer default 200
)
returns table (id uuid, reporter_id uuid, display_name_enc text, route text, message text, status text, created_at timestamptz)
language plpgsql
stable
security definer
set search_path = ''
as $$
#variable_conflict use_column
begin
  if not app.can_read_problem_reports() then
    raise exception 'sem permissão' using errcode = 'insufficient_privilege';
  end if;
  if p_status not in ('new', 'handled') then
    raise exception 'estado desconhecido' using errcode = 'invalid_parameter_value';
  end if;
  return query
    select r.id, r.reporter_id, p.display_name_enc, r.route, r.message, r.status, r.created_at
    from public.problem_reports as r
    join public.profiles as p on p.id = r.reporter_id
    where (p_status is null or (r.status = 'handled') = (p_status = 'handled'))
      and (p_since is null or r.created_at >= p_since)
      -- Depois do último da página anterior (o cursor só vale completo).
      and (p_after_handled is null or p_after_created is null or p_after_id is null
        or (r.status = 'handled') > p_after_handled
        or ((r.status = 'handled') = p_after_handled and (r.created_at, r.id) < (p_after_created, p_after_id)))
    order by (r.status = 'handled'), r.created_at desc, r.id desc
    limit least(greatest(coalesce(p_limit, 200), 1), 200);
end;
$$;
revoke execute on function public.problem_report_queue(text, timestamptz, boolean, timestamptz, uuid, integer) from public, anon;
grant execute on function public.problem_report_queue(text, timestamptz, boolean, timestamptz, uuid, integer) to authenticated;

notify pgrst, 'reload schema';
