-- Catálogo de habilidades: grupo "Ciências exatas e engenharias" com 17 habilidades (as profissões entram como sinônimos de
-- busca) e dois sinônimos novos em "Programação" (#403).
--
-- `app.seed_skills` insere só o que ainda não existe, pela MESMA normalização do índice `skills_name_norm_key`
-- (`app.norm_text`: sem caixa e sem acento) e olhando os sinônimos: o catálogo do servidor também cresce por fora das
-- migrations (criar, renomear, mesclar, aprovar sugestão), então uma variante de caixa ou de acento já existente (ativa ou
-- não), ou o nome como sinônimo de outra habilidade (uma mesclagem), não pode derrubar o deploy nem duplicar. Idempotente.
create function app.seed_skills(p_rows jsonb)
returns integer
language plpgsql
set search_path = ''
as $$
declare
  n integer;
begin
  with v as (
    select r ->> 'category' as category, r ->> 'name' as name,
           array(select jsonb_array_elements_text(r -> 'aliases')) as aliases
    from jsonb_array_elements(p_rows) as r
  ), ins as (
    insert into public.skills (category, name, aliases)
    select v.category, v.name, v.aliases
    from v
    where not exists (
      select 1 from public.skills as s
      where app.norm_text(s.name) = app.norm_text(v.name) or s.aliases @> array[app.norm_text(v.name)]
    )
    on conflict do nothing
    returning 1
  )
  select count(*) into n from ins;
  return n;
end;
$$;

revoke execute on function app.seed_skills(jsonb) from public, anon, authenticated;

select app.seed_skills('[
  {"category": "Ciências exatas e engenharias", "name": "Matemática e cálculo", "aliases": ["matemática", "matemático", "álgebra", "geometria", "cálculo", "olimpíada de matemática"]},
  {"category": "Ciências exatas e engenharias", "name": "Física aplicada", "aliases": ["física", "físico", "óptica", "mecânica", "astronomia", "experimentos"]},
  {"category": "Ciências exatas e engenharias", "name": "Análises químicas e laboratório", "aliases": ["química", "químico", "laboratório", "engenharia química", "materiais", "polímeros", "engenharia de alimentos"]},
  {"category": "Ciências exatas e engenharias", "name": "Projeto e acompanhamento de obras", "aliases": ["engenharia civil", "construção civil", "orçamento de obra", "fiscalização de obra"]},
  {"category": "Ciências exatas e engenharias", "name": "Cálculo estrutural", "aliases": ["estruturas", "concreto", "fundações", "geotecnia", "engenharia civil"]},
  {"category": "Ciências exatas e engenharias", "name": "Topografia e georreferenciamento", "aliases": ["agrimensura", "cartografia", "GPS", "geoprocessamento", "GIS", "mapas"]},
  {"category": "Ciências exatas e engenharias", "name": "Saneamento e meio ambiente", "aliases": ["engenharia ambiental", "engenharia sanitária", "licenciamento ambiental", "tratamento de água", "resíduos", "geologia", "mineração"]},
  {"category": "Ciências exatas e engenharias", "name": "Instalações e projetos elétricos", "aliases": ["engenharia elétrica", "eletricista", "quadro elétrico", "NR-10", "energia"]},
  {"category": "Ciências exatas e engenharias", "name": "Energia solar", "aliases": ["fotovoltaica", "painéis solares", "energia renovável"]},
  {"category": "Ciências exatas e engenharias", "name": "Eletrônica e circuitos", "aliases": ["eletrônica", "placas", "solda", "eletrônica embarcada", "Arduino"]},
  {"category": "Ciências exatas e engenharias", "name": "Automação e robótica", "aliases": ["automação", "controle e automação", "CLP", "mecatrônica", "robótica", "sensores"]},
  {"category": "Ciências exatas e engenharias", "name": "Montagem e manutenção de hardware", "aliases": ["hardware", "computador", "montagem de máquinas", "manutenção de equipamentos", "equipamentos hospitalares", "engenharia biomédica"]},
  {"category": "Ciências exatas e engenharias", "name": "Redes e telecomunicações", "aliases": ["redes", "cabeamento", "fibra óptica", "antenas", "rádio", "Wi-Fi", "telecomunicações"]},
  {"category": "Ciências exatas e engenharias", "name": "Desenho técnico e modelagem 3D", "aliases": ["CAD", "AutoCAD", "SolidWorks", "desenho técnico", "impressão 3D"]},
  {"category": "Ciências exatas e engenharias", "name": "Projeto mecânico e manutenção industrial", "aliases": ["engenharia mecânica", "máquinas", "metalurgia", "manutenção industrial", "aeronáutica", "naval"]},
  {"category": "Ciências exatas e engenharias", "name": "Processos e qualidade", "aliases": ["engenharia de produção", "lean", "qualidade", "melhoria contínua", "ISO"]},
  {"category": "Ciências exatas e engenharias", "name": "Segurança do trabalho", "aliases": ["NR", "CIPA", "EPI", "prevenção de acidentes"]}
]'::jsonb);

update public.skills
set aliases = aliases || array['engenharia de software', 'engenharia de computação']
where app.norm_text(name) = app.norm_text('Programação');
