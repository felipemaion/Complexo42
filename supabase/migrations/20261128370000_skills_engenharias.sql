-- Catálogo de habilidades: grupo "Ciências exatas e engenharias" com 17 habilidades (as profissões entram como sinônimos de
-- busca) e dois sinônimos novos em "Programação" (#403). Idempotente: a chave é o nome (`skills_name_key`), então rodar de
-- novo ou já existir a habilidade não duplica nem reativa nada; o trigger dos sinônimos tira os repetidos.
insert into public.skills (category, name, aliases) values
  ('Ciências exatas e engenharias', 'Matemática e cálculo', array['matemática', 'matemático', 'álgebra', 'geometria', 'cálculo', 'olimpíada de matemática']),
  ('Ciências exatas e engenharias', 'Física aplicada', array['física', 'físico', 'óptica', 'mecânica', 'astronomia', 'experimentos']),
  ('Ciências exatas e engenharias', 'Análises químicas e laboratório', array['química', 'químico', 'laboratório', 'engenharia química', 'materiais', 'polímeros', 'engenharia de alimentos']),
  ('Ciências exatas e engenharias', 'Projeto e acompanhamento de obras', array['engenharia civil', 'construção civil', 'orçamento de obra', 'fiscalização de obra']),
  ('Ciências exatas e engenharias', 'Cálculo estrutural', array['estruturas', 'concreto', 'fundações', 'geotecnia', 'engenharia civil']),
  ('Ciências exatas e engenharias', 'Topografia e georreferenciamento', array['agrimensura', 'cartografia', 'GPS', 'geoprocessamento', 'GIS', 'mapas']),
  ('Ciências exatas e engenharias', 'Saneamento e meio ambiente', array['engenharia ambiental', 'engenharia sanitária', 'licenciamento ambiental', 'tratamento de água', 'resíduos', 'geologia', 'mineração']),
  ('Ciências exatas e engenharias', 'Instalações e projetos elétricos', array['engenharia elétrica', 'eletricista', 'quadro elétrico', 'NR-10', 'energia']),
  ('Ciências exatas e engenharias', 'Energia solar', array['fotovoltaica', 'painéis solares', 'energia renovável']),
  ('Ciências exatas e engenharias', 'Eletrônica e circuitos', array['eletrônica', 'placas', 'solda', 'eletrônica embarcada', 'Arduino']),
  ('Ciências exatas e engenharias', 'Automação e robótica', array['automação', 'controle e automação', 'CLP', 'mecatrônica', 'robótica', 'sensores']),
  ('Ciências exatas e engenharias', 'Montagem e manutenção de hardware', array['hardware', 'computador', 'montagem de máquinas', 'manutenção de equipamentos', 'equipamentos hospitalares', 'engenharia biomédica']),
  ('Ciências exatas e engenharias', 'Redes e telecomunicações', array['redes', 'cabeamento', 'fibra óptica', 'antenas', 'rádio', 'Wi-Fi', 'telecomunicações']),
  ('Ciências exatas e engenharias', 'Desenho técnico e modelagem 3D', array['CAD', 'AutoCAD', 'SolidWorks', 'desenho técnico', 'impressão 3D']),
  ('Ciências exatas e engenharias', 'Projeto mecânico e manutenção industrial', array['engenharia mecânica', 'máquinas', 'metalurgia', 'manutenção industrial', 'aeronáutica', 'naval']),
  ('Ciências exatas e engenharias', 'Processos e qualidade', array['engenharia de produção', 'lean', 'qualidade', 'melhoria contínua', 'ISO']),
  ('Ciências exatas e engenharias', 'Segurança do trabalho', array['NR', 'CIPA', 'EPI', 'prevenção de acidentes'])
on conflict (name) do nothing;

update public.skills
set aliases = aliases || array['engenharia de software', 'engenharia de computação']
where name = 'Programação';
