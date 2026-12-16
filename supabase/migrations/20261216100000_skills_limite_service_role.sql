-- #74: `npm run db:seed-profiles` grava habilidades como `service_role`. O gatilho do limite (app.tg_profile_skills_limit)
-- roda como quem insere e chama esta função, que só `authenticated` podia executar. Ela só devolve a constante 10.
grant execute on function app.skills_per_person_max() to service_role;
