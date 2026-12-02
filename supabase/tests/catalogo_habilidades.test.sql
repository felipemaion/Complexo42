-- O catálogo de habilidades do banco é IGUAL à lista versionada abaixo (grupo, nome e sinônimos), que vem do material do
-- catálogo: `node scripts/catalogo-habilidades.mjs <catalogo-habilidades.md>` (#405). Mudou o material? Regere a lista e
-- crie a migration que leva o banco até ela; este teste falha enquanto os dois divergirem.
begin;
create extension if not exists pgtap with schema extensions;

select plan(15);

create temp table lista (category text, name text, aliases text[]) on commit drop;
insert into lista (category, name, aliases) values
  ('Comunicação e oratória', 'Falar em público', array['oratória', 'discurso', 'palestra']),
  ('Comunicação e oratória', 'Debate', array['argumentação', 'contraponto']),
  ('Comunicação e oratória', 'Gravar vídeos falando para a câmera', array['vídeo curto', 'porta-voz', 'apresentador']),
  ('Comunicação e oratória', 'Entrevistas e podcasts', array['podcast', 'entrevistador', 'live']),
  ('Comunicação e oratória', 'Mediação de conversa ou evento', array['moderador', 'mestre de cerimônias']),
  ('Comunicação e oratória', 'Comunicação em outro idioma', array['inglês', 'espanhol', 'libras']),
  ('Coordenação e organização', 'Coordenar equipes', array['liderança', 'gestão de pessoas']),
  ('Coordenação e organização', 'Planejamento e cronogramas', array['organização', 'planejamento de tarefas']),
  ('Coordenação e organização', 'Secretaria e registro', array['atas', 'controle', 'planilhas de acompanhamento']),
  ('Coordenação e organização', 'Organização de eventos', array['produção de evento', 'logística']),
  ('Coordenação e organização', 'Captação de voluntários', array['recrutamento', 'mobilização']),
  ('Coordenação e organização', 'Mediação de conflitos', array['negociação', 'conciliação']),
  ('Coordenação e organização', 'Formação e treinamento', array['ensinar', 'capacitação', 'monitoria']),
  ('Escrita e pesquisa', 'Redação de textos e artigos', array['escrita', 'artigo', 'texto opinativo']),
  ('Escrita e pesquisa', 'Roteiros', array['roteiro de vídeo', 'script']),
  ('Escrita e pesquisa', 'Revisão de textos', array['revisor', 'gramática']),
  ('Escrita e pesquisa', 'Pesquisa e levantamento de dados', array['pesquisa', 'fontes', 'checagem']),
  ('Escrita e pesquisa', 'Análise de dados e estatística', array['dados', 'gráficos', 'planilha avançada']),
  ('Escrita e pesquisa', 'Leitura e resumo de documentos', array['resumo', 'fichamento', 'legislação']),
  ('Escrita e pesquisa', 'Tradução', array['tradutor', 'versão']),
  ('Produção audiovisual', 'Edição de vídeo', array['editor', 'Premiere', 'CapCut', 'DaVinci']),
  ('Produção audiovisual', 'Vídeos curtos para redes', array['reels', 'shorts', 'TikTok']),
  ('Produção audiovisual', 'Filmagem', array['câmera', 'cinegrafista', 'captação']),
  ('Produção audiovisual', 'Fotografia', array['foto', 'fotógrafo']),
  ('Produção audiovisual', 'Edição de áudio', array['podcast', 'mixagem', 'som']),
  ('Produção audiovisual', 'Legendagem', array['legendas', 'transcrição']),
  ('Produção audiovisual', 'Animação e motion', array['motion graphics', 'After Effects']),
  ('Design e artes visuais', 'Design gráfico', array['designer', 'peças', 'Canva', 'Photoshop']),
  ('Design e artes visuais', 'Memes', array['humor', 'meme']),
  ('Design e artes visuais', 'Ilustração', array['desenho', 'cartum', 'charge']),
  ('Design e artes visuais', 'Identidade visual', array['marca', 'logotipo']),
  ('Design e artes visuais', 'Apresentações', array['slides', 'PowerPoint', 'Google Slides']),
  ('Redes sociais e comunicação digital', 'Gestão de redes sociais', array['social media', 'Instagram', 'X', 'Facebook']),
  ('Redes sociais e comunicação digital', 'Criação de conteúdo', array['influenciador', 'criador', 'posts']),
  ('Redes sociais e comunicação digital', 'Copywriting e legendas', array['copy', 'legenda', 'chamada']),
  ('Redes sociais e comunicação digital', 'Análise de métricas', array['métricas', 'engajamento', 'alcance']),
  ('Redes sociais e comunicação digital', 'Comunidades e grupos', array['WhatsApp', 'Telegram', 'moderação de grupos']),
  ('Tecnologia', 'Programação', array['desenvolvedor', 'programador', 'código', 'engenharia de software', 'engenharia de computação']),
  ('Tecnologia', 'Sites e páginas', array['site', 'WordPress', 'landing page']),
  ('Tecnologia', 'Automação e planilhas', array['Excel', 'Google Sheets', 'automação']),
  ('Tecnologia', 'Suporte técnico', array['informática', 'configuração']),
  ('Tecnologia', 'Inteligência artificial (uso prático)', array['IA', 'ChatGPT', 'prompts']),
  ('Atuação local', 'Conhecimento do próprio bairro', array['comunidade', 'território']),
  ('Atuação local', 'Contato com associações e entidades', array['associação de bairro', 'conselhos']),
  ('Atuação local', 'Abordagem de rua e panfletagem', array['rua', 'abordagem', 'distribuição']),
  ('Atuação local', 'Direção e transporte', array['motorista', 'carro', 'carona', 'transporte', 'CNH']),
  ('Atuação local', 'Orientação jurídica', array['advogado', 'direito', 'OAB', 'contratos', 'legislação']),
  ('Esporte e atividade física', 'Prática esportiva', array['esporte', 'atleta', 'futebol', 'vôlei', 'corrida', 'luta', 'e-games', 'jogos eletrônicos', 'e-sports']),
  ('Esporte e atividade física', 'Treinamento físico', array['personal', 'educação física', 'preparador']),
  ('Esporte e atividade física', 'Organização de eventos esportivos', array['campeonato', 'torneio', 'corrida de rua']),
  ('Esporte e atividade física', 'Arbitragem e regras esportivas', array['árbitro', 'juiz esportivo']),
  ('Saúde e cuidado', 'Primeiros socorros', array['socorrista', 'emergência', 'RCP']),
  ('Saúde e cuidado', 'Atendimento em saúde', array['médico', 'enfermagem', 'fisioterapia', 'odontologia', 'farmácia', 'curativos', 'aferir pressão']),
  ('Saúde e cuidado', 'Saúde mental e acolhimento', array['psicologia', 'escuta', 'apoio emocional']),
  ('Saúde e cuidado', 'Nutrição e alimentação', array['nutricionista', 'dieta']),
  ('Saúde e cuidado', 'Cuidado de pessoas', array['cuidador', 'idosos', 'crianças', 'acessibilidade']),
  ('Cultura e artes', 'Música', array['músico', 'canto', 'instrumento', 'banda']),
  ('Cultura e artes', 'Teatro e performance', array['ator', 'atriz', 'encenação', 'improviso']),
  ('Cultura e artes', 'Dança', array['dançarino', 'coreografia']),
  ('Administração e finanças', 'Gestão financeira e contabilidade', array['finanças', 'contador', 'orçamento', 'prestação de contas']),
  ('Administração e finanças', 'Administração e processos', array['administrador', 'gestão', 'documentos']),
  ('Administração e finanças', 'Gastronomia e cozinha', array['cozinheiro', 'buffet', 'alimentação em eventos']),
  ('Campo e ofícios', 'Agricultura e cultivo', array['agricultor', 'plantio', 'horta', 'roça', 'agropecuária', 'agronomia', 'engenharia agrícola', 'florestal', 'irrigação']),
  ('Campo e ofícios', 'Criação de animais', array['pecuária', 'zootecnia', 'veterinária']),
  ('Campo e ofícios', 'Jardinagem e hortas comunitárias', array['jardim', 'paisagismo', 'horta urbana']),
  ('Campo e ofícios', 'Construção e reformas', array['pedreiro', 'obra', 'pintura', 'elétrica', 'hidráulica']),
  ('Campo e ofícios', 'Marcenaria e artesanato', array['marceneiro', 'carpintaria', 'artesão']),
  ('Campo e ofícios', 'Costura', array['costureira', 'corte e costura']),
  ('Campo e ofícios', 'Conserto de veículos e máquinas', array['mecânico', 'mecânica', 'manutenção', 'conserto']),
  ('Negócios e empreendedorismo', 'Vendas e atendimento ao público', array['vendedor', 'comércio', 'loja', 'atendimento']),
  ('Negócios e empreendedorismo', 'Empreendedorismo', array['negócio próprio', 'empresário', 'MEI']),
  ('Negócios e empreendedorismo', 'Negociação comercial', array['compras', 'fornecedores', 'parcerias']),
  ('Negócios e empreendedorismo', 'Marketing e divulgação de produtos', array['divulgação', 'promoção', 'anúncios']),
  ('Negócios e empreendedorismo', 'Logística e entregas', array['estoque', 'distribuição', 'entregas']),
  ('Educação e ensino', 'Dar aulas', array['professor', 'professora', 'docência', 'aula', 'magistério']),
  ('Educação e ensino', 'Reforço escolar', array['aulas particulares', 'tutoria']),
  ('Educação e ensino', 'Alfabetização', array['alfabetizar', 'EJA', 'leitura']),
  ('Educação e ensino', 'Educação infantil', array['creche', 'crianças', 'pedagogia']),
  ('Serviço público e segurança', 'Conhecimento da administração pública', array['servidor público', 'funcionalismo', 'órgão público', 'concursado', 'licitação', 'processo administrativo']),
  ('Serviço público e segurança', 'Resgate e prevenção de incêndios', array['bombeiro', 'brigadista', 'defesa civil', 'resgate', 'emergência', 'combate a incêndio']),
  ('Serviço público e segurança', 'Segurança e vigilância', array['policial', 'vigilante', 'segurança patrimonial', 'segurança de eventos']),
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
  ('Ciências exatas e engenharias', 'Segurança do trabalho', array['NR', 'CIPA', 'EPI', 'prevenção de acidentes']);
-- Os sinônimos do banco ficam sem caixa e sem acento (`app.norm_text`), ordenados.
update lista set aliases = array(select distinct app.norm_text(btrim(a)) from unnest(aliases) as a order by 1);

select is((select count(*)::int from lista), 98, 'a lista versionada tem 98 habilidades');
select is((select count(distinct category)::int from lista), 17, 'em 17 grupos');
select is((select count(*)::int from public.skills), 98, 'o banco tem 98 habilidades');
select is((select count(distinct category)::int from public.skills), 17, 'em 17 grupos');
select is((select count(*)::int from public.skills where not active), 0, 'todas ativas');
select is(
  (select count(*)::int from (
    (select category, name, aliases from public.skills except select category, name, aliases from lista)
    union all
    (select category, name, aliases from lista except select category, name, aliases from public.skills)
  ) as d),
  0,
  'o catálogo do banco é igual à lista versionada (grupo, nome e sinônimos)'
);

-- Renomear mantém o id e não derruba o deploy com variantes (`app.rename_seed_skill`).
insert into public.skills (category, name) values ('Teste', 'Aula Antiga'), ('Teste', 'AULA NOVA'), ('Teste', 'Outra Antiga'), ('Teste', 'Terceira Antiga');
update public.skills set aliases = array['conta velha'] where name = 'AULA NOVA';
create temp table ids on commit drop as select id, name from public.skills where category = 'Teste';
select is(app.rename_seed_skill('Aula Antiga', 'Aula Nova', '{}'), false, 'não renomeia se o novo nome existe como variante de caixa (skills_name_norm_key)');
select is((select count(*)::int from public.skills where name = 'Aula Antiga'), 1, 'e a original fica como estava');
select is(app.rename_seed_skill('Terceira Antiga', 'Conta Velha', '{}'), false, 'nem se o novo nome já é sinônimo de outra habilidade');
select is(app.rename_seed_skill('outra antiga', 'Outra Nova', array['Marcador']), true, 'renomeia a original, achada por caixa e acento');
select is(
  (select s.name from public.skills as s join ids using (id) where ids.name = 'Outra Antiga'),
  'Outra Nova',
  'mantendo o id (quem marcou continua marcado)'
);
select is(app.rename_seed_skill('Outra Antiga', 'Outra Nova', '{}'), false, 'rodar de novo não faz nada');

-- A renomeação UNE os sinônimos (guarda os de mesclagens) e a marcação de quem já escolheu a habilidade sobrevive.
insert into public.skills (category, name, aliases) values ('Teste', 'Marcada Antiga', array['veio de mesclagem']);
create temp table marcada as select id from public.skills where name = 'Marcada Antiga';
insert into auth.users (id) values ('00000000-0000-0000-0000-0000000000e1');
insert into public.municipalities (code, name, state_code) values (3304564, 'Rio de Janeiro', 'RJ') on conflict (code) do nothing;
insert into public.profiles (id, display_name_enc, municipality_code, consent_version)
values ('00000000-0000-0000-0000-0000000000e1', 'v1.AAAAAAAAAAAAAAAA.' || rpad('n', 22, 'x'), 3304564, 'termo-teste');
insert into public.profile_skills (profile_id, skill_id) select '00000000-0000-0000-0000-0000000000e1', id from marcada;
select is(app.rename_seed_skill('Marcada Antiga', 'Marcada Nova', array['Sinônimo do Material']), true, 'renomeia a habilidade que alguém marcou');
select is(
  (select aliases from public.skills where id = (select id from marcada)),
  array['sinonimo do material', 'veio de mesclagem'],
  'unindo os sinônimos novos aos que já existiam (sem caixa e sem acento)'
);
select is(
  (select count(*)::int from public.profile_skills as ps join public.skills as s on s.id = ps.skill_id
   where ps.profile_id = '00000000-0000-0000-0000-0000000000e1' and s.name = 'Marcada Nova'),
  1,
  'e a marcação em profile_skills sobrevive à renomeação (mesmo id)'
);

select * from finish();
rollback;
