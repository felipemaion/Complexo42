-- Catálogo de habilidades: grupo "Ciências exatas e engenharias" com 10 habilidades (3 de ciências exatas e 7 engenharias
-- consolidadas, estas com base nas modalidades do CONFEA, Resolução 1162/2025) e dois sinônimos novos em "Programação" (#403).
-- Idempotente: a chave é o nome (`skills_name_key`), então rodar de novo ou já existir a habilidade não duplica nem reativa
-- nada; o trigger dos sinônimos tira os repetidos.
insert into public.skills (category, name, aliases) values
  ('Ciências exatas e engenharias', 'Matemática', array['matemático', 'cálculo', 'álgebra', 'geometria', 'olimpíada de matemática']),
  ('Ciências exatas e engenharias', 'Física', array['físico', 'física aplicada', 'óptica', 'astronomia']),
  ('Ciências exatas e engenharias', 'Química', array['químico', 'laboratório', 'análises químicas']),
  ('Ciências exatas e engenharias', 'Engenharia civil', array['construção civil', 'estruturas', 'obras', 'geotecnia', 'transportes', 'agrimensura', 'topografia', 'georreferenciamento']),
  ('Ciências exatas e engenharias', 'Engenharia ambiental e agronômica', array['meio ambiente', 'sanitária', 'saneamento', 'licenciamento ambiental', 'agronomia', 'engenharia agrícola', 'florestal', 'geologia', 'minas']),
  ('Ciências exatas e engenharias', 'Engenharia elétrica', array['energia', 'instalações elétricas', 'energia solar', 'telecomunicações', 'redes', 'antenas']),
  ('Ciências exatas e engenharias', 'Eletrônica e automação', array['circuitos', 'eletrônica embarcada', 'placas', 'automação', 'robótica', 'mecatrônica', 'CLP', 'Arduino']),
  ('Ciências exatas e engenharias', 'Hardware', array['computador', 'montagem de máquinas', 'manutenção de equipamentos']),
  ('Ciências exatas e engenharias', 'Engenharia mecânica e de produção', array['mecânica', 'metalurgia', 'CAD', 'manutenção industrial', 'produção', 'qualidade', 'segurança do trabalho', 'aeronáutica', 'naval']),
  ('Ciências exatas e engenharias', 'Engenharia química e de materiais', array['química industrial', 'materiais', 'polímeros', 'engenharia de alimentos', 'biomédica'])
on conflict (name) do nothing;

update public.skills
set aliases = aliases || array['engenharia de software', 'engenharia de computação']
where name = 'Programação';
