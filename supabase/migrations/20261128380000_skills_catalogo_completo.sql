-- Catálogo de habilidades igual ao material revisado (#405): 98 habilidades em 17 grupos. Idempotente.
-- 1. Renomeia, mantendo o id (quem já marcou continua marcado), as duas originais que o material passou a nomear como
--    habilidade e não como profissão. O nome antigo NÃO fica como sinônimo: o material é a fonte. Só renomeia se o novo
--    nome ainda não existe (rodar de novo não faz nada).
update public.skills
set name = 'Orientação jurídica', aliases = array['advogado', 'direito', 'OAB', 'contratos', 'legislação']
where name = 'Jurídico' and not exists (select 1 from public.skills where name = 'Orientação jurídica');

update public.skills
set name = 'Direção e transporte', aliases = array['motorista', 'carro', 'carona', 'transporte', 'CNH']
where name = 'Motorista e transporte' and not exists (select 1 from public.skills where name = 'Direção e transporte');

-- 2. Sinônimo revisado.
update public.skills
set aliases = array['vídeo selfie', 'porta-voz', 'apresentador']
where name = 'Gravar vídeos falando para a câmera';

-- 3. Os 9 grupos de 27/11 (34 habilidades). A chave é o nome; o que já existe não é tocado.
insert into public.skills (category, name, aliases) values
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
  ('Serviço público e segurança', 'Segurança e vigilância', array['policial', 'vigilante', 'segurança patrimonial', 'segurança de eventos'])
on conflict (name) do nothing;
