-- Cursos da casa (#740, ADR 0026 §2): na aula online e no presencial, ninguém marca feito antes do início. A tela já
-- esconde o botão; aqui o banco garante, para quem chama `start_activity` direto. Como entregar exige ter começado, o
-- gatilho na criação da resposta cobre os dois.

create function app.tg_course_response_after_start()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if exists (
    select 1 from public.activity_courses as c
    where c.activity_id = new.activity_id and c.starts_at is not null and c.starts_at > now()
  ) then
    raise exception 'o curso ainda não começou' using errcode = 'invalid_parameter_value';
  end if;
  return new;
end;
$$;

revoke execute on function app.tg_course_response_after_start() from public, anon, authenticated;

create trigger activity_responses_course_after_start
  before insert on public.activity_responses
  for each row execute function app.tg_course_response_after_start();
