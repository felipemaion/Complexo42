-- Catálogo de habilidades: grupo "Engenharias" com "Hardware" e "Eletrônica" (#403). Idempotente: a chave é o nome
-- (`skills_name_key`), então rodar de novo ou já existir a habilidade não duplica nem reativa nada.
insert into public.skills (category, name, aliases) values
  ('Engenharias', 'Hardware', array['computador', 'montagem de máquinas', 'manutenção de equipamentos']),
  ('Engenharias', 'Eletrônica', array['circuitos', 'eletrônica embarcada', 'placas'])
on conflict (name) do nothing;
