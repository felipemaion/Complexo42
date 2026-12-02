-- Catálogo de habilidades: grupo "Engenharias" com 7 habilidades consolidadas (base: modalidades do CONFEA, Resolução
-- 1162/2025) e dois sinônimos novos em "Programação" (#403). Idempotente: a chave é o nome (`skills_name_key`), então rodar de
-- novo ou já existir a habilidade não duplica nem reativa nada; o trigger dos sinônimos tira os repetidos.
insert into public.skills (category, name, aliases) values
  ('Engenharias', 'Engenharia civil', array['construção civil', 'estruturas', 'obras', 'geotecnia', 'transportes', 'agrimensura', 'topografia', 'georreferenciamento']),
  ('Engenharias', 'Engenharia ambiental e agronômica', array['meio ambiente', 'sanitária', 'saneamento', 'licenciamento ambiental', 'agronomia', 'engenharia agrícola', 'florestal', 'geologia', 'minas']),
  ('Engenharias', 'Engenharia elétrica', array['energia', 'instalações elétricas', 'energia solar', 'telecomunicações', 'redes', 'antenas']),
  ('Engenharias', 'Eletrônica e automação', array['circuitos', 'eletrônica embarcada', 'placas', 'automação', 'robótica', 'mecatrônica', 'CLP', 'Arduino']),
  ('Engenharias', 'Hardware', array['computador', 'montagem de máquinas', 'manutenção de equipamentos']),
  ('Engenharias', 'Engenharia mecânica e de produção', array['mecânica', 'metalurgia', 'CAD', 'manutenção industrial', 'produção', 'qualidade', 'segurança do trabalho', 'aeronáutica', 'naval']),
  ('Engenharias', 'Engenharia química e de materiais', array['química industrial', 'materiais', 'polímeros', 'engenharia de alimentos', 'biomédica'])
on conflict (name) do nothing;

update public.skills
set aliases = aliases || array['engenharia de software', 'engenharia de computação']
where name = 'Programação';
