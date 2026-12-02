-- Catálogo de habilidades: três grupos de Engenharias (16 habilidades; base: modalidades do CONFEA, Resolução 1162/2025)
-- e dois sinônimos novos em "Programação" (#403). Idempotente: a chave é o nome (`skills_name_key`), então rodar de novo
-- ou já existir a habilidade não duplica nem reativa nada; o trigger dos sinônimos tira os repetidos.
insert into public.skills (category, name, aliases) values
  ('Engenharias: obras, território e meio ambiente', 'Engenharia civil', array['construção civil', 'estruturas', 'obras', 'saneamento', 'transportes', 'geotecnia']),
  ('Engenharias: obras, território e meio ambiente', 'Engenharia ambiental e sanitária', array['meio ambiente', 'licenciamento ambiental', 'resíduos', 'tratamento de água']),
  ('Engenharias: obras, território e meio ambiente', 'Agrimensura e cartografia', array['topografia', 'georreferenciamento', 'geoprocessamento', 'GIS']),
  ('Engenharias: obras, território e meio ambiente', 'Geologia e mineração', array['geólogo', 'engenharia de minas', 'petróleo e gás']),
  ('Engenharias: obras, território e meio ambiente', 'Engenharia agronômica e florestal', array['agrônomo', 'engenharia agrícola', 'florestal', 'irrigação']),
  ('Engenharias: eletricidade e eletrônica', 'Engenharia elétrica', array['energia', 'instalações elétricas', 'sistemas de potência', 'energia solar']),
  ('Engenharias: eletricidade e eletrônica', 'Eletrônica', array['circuitos', 'eletrônica embarcada', 'placas']),
  ('Engenharias: eletricidade e eletrônica', 'Hardware', array['computador', 'montagem de máquinas', 'manutenção de equipamentos']),
  ('Engenharias: eletricidade e eletrônica', 'Telecomunicações', array['redes', 'antenas', 'rádio', 'fibra óptica']),
  ('Engenharias: eletricidade e eletrônica', 'Automação e robótica', array['controle e automação', 'mecatrônica', 'CLP', 'robótica', 'Arduino']),
  ('Engenharias: indústria e processos', 'Engenharia mecânica', array['máquinas', 'projeto mecânico', 'CAD', 'manutenção industrial', 'metalurgia']),
  ('Engenharias: indústria e processos', 'Engenharia de produção', array['processos', 'qualidade', 'lean', 'gestão industrial']),
  ('Engenharias: indústria e processos', 'Engenharia química e de materiais', array['química industrial', 'materiais', 'polímeros', 'engenharia de alimentos']),
  ('Engenharias: indústria e processos', 'Segurança do trabalho', array['NR', 'CIPA', 'EPI', 'prevenção de acidentes']),
  ('Engenharias: indústria e processos', 'Aeronáutica e naval', array['aeroespacial', 'aviação', 'drones', 'naval']),
  ('Engenharias: indústria e processos', 'Engenharia biomédica', array['equipamentos hospitalares', 'bioengenharia'])
on conflict (name) do nothing;

update public.skills
set aliases = aliases || array['engenharia de software', 'engenharia de computação']
where name = 'Programação';
