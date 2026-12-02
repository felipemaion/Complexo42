-- Catálogo de habilidades igual ao material revisado (#405): 98 habilidades em 17 grupos. Idempotente, pela mesma normalização
-- do índice `skills_name_norm_key` (sem caixa e sem acento), como `app.seed_skills` (20261128370000).
--
-- 1. `app.rename_seed_skill` renomeia mantendo o id (quem já marcou continua marcado) e só se a original existe e o novo nome
--    ainda não existe (nem como variante de caixa/acento, nem como sinônimo de outra): senão não faz nada, e o deploy não cai.
--    Os sinônimos do material são UNIDOS aos que já existem (inclusive os que vieram de mesclagens no servidor; o trigger tira os
--    repetidos). O nome antigo NÃO vira sinônimo.
create function app.rename_seed_skill(p_old text, p_new text, p_aliases text[])
returns boolean
language plpgsql
set search_path = ''
as $$
declare
  n integer;
begin
  update public.skills as s
  set name = p_new, aliases = s.aliases || p_aliases
  where app.norm_text(s.name) = app.norm_text(p_old)
    and not exists (
      select 1 from public.skills as o
      where o.id <> s.id and (app.norm_text(o.name) = app.norm_text(p_new) or o.aliases @> array[app.norm_text(p_new)])
    )
    and app.norm_text(s.name) <> app.norm_text(p_new);
  get diagnostics n = row_count;
  return n > 0;
end;
$$;

revoke execute on function app.rename_seed_skill(text, text, text[]) from public, anon, authenticated;

select app.rename_seed_skill('Jurídico', 'Orientação jurídica', array['advogado', 'direito', 'OAB', 'contratos', 'legislação']);
select app.rename_seed_skill('Motorista e transporte', 'Direção e transporte', array['motorista', 'carro', 'carona', 'transporte', 'CNH']);

-- 2. Os 9 grupos de 27/11 (34 habilidades); o que já existe não é tocado.
select app.seed_skills('[
  {"category": "Esporte e atividade física", "name": "Prática esportiva", "aliases": ["esporte", "atleta", "futebol", "vôlei", "corrida", "luta", "e-games", "jogos eletrônicos", "e-sports"]},
  {"category": "Esporte e atividade física", "name": "Treinamento físico", "aliases": ["personal", "educação física", "preparador"]},
  {"category": "Esporte e atividade física", "name": "Organização de eventos esportivos", "aliases": ["campeonato", "torneio", "corrida de rua"]},
  {"category": "Esporte e atividade física", "name": "Arbitragem e regras esportivas", "aliases": ["árbitro", "juiz esportivo"]},
  {"category": "Saúde e cuidado", "name": "Primeiros socorros", "aliases": ["socorrista", "emergência", "RCP"]},
  {"category": "Saúde e cuidado", "name": "Atendimento em saúde", "aliases": ["médico", "enfermagem", "fisioterapia", "odontologia", "farmácia", "curativos", "aferir pressão"]},
  {"category": "Saúde e cuidado", "name": "Saúde mental e acolhimento", "aliases": ["psicologia", "escuta", "apoio emocional"]},
  {"category": "Saúde e cuidado", "name": "Nutrição e alimentação", "aliases": ["nutricionista", "dieta"]},
  {"category": "Saúde e cuidado", "name": "Cuidado de pessoas", "aliases": ["cuidador", "idosos", "crianças", "acessibilidade"]},
  {"category": "Cultura e artes", "name": "Música", "aliases": ["músico", "canto", "instrumento", "banda"]},
  {"category": "Cultura e artes", "name": "Teatro e performance", "aliases": ["ator", "atriz", "encenação", "improviso"]},
  {"category": "Cultura e artes", "name": "Dança", "aliases": ["dançarino", "coreografia"]},
  {"category": "Administração e finanças", "name": "Gestão financeira e contabilidade", "aliases": ["finanças", "contador", "orçamento", "prestação de contas"]},
  {"category": "Administração e finanças", "name": "Administração e processos", "aliases": ["administrador", "gestão", "documentos"]},
  {"category": "Administração e finanças", "name": "Gastronomia e cozinha", "aliases": ["cozinheiro", "buffet", "alimentação em eventos"]},
  {"category": "Campo e ofícios", "name": "Agricultura e cultivo", "aliases": ["agricultor", "plantio", "horta", "roça", "agropecuária", "agronomia", "engenharia agrícola", "florestal", "irrigação"]},
  {"category": "Campo e ofícios", "name": "Criação de animais", "aliases": ["pecuária", "zootecnia", "veterinária"]},
  {"category": "Campo e ofícios", "name": "Jardinagem e hortas comunitárias", "aliases": ["jardim", "paisagismo", "horta urbana"]},
  {"category": "Campo e ofícios", "name": "Construção e reformas", "aliases": ["pedreiro", "obra", "pintura", "elétrica", "hidráulica"]},
  {"category": "Campo e ofícios", "name": "Marcenaria e artesanato", "aliases": ["marceneiro", "carpintaria", "artesão"]},
  {"category": "Campo e ofícios", "name": "Costura", "aliases": ["costureira", "corte e costura"]},
  {"category": "Campo e ofícios", "name": "Conserto de veículos e máquinas", "aliases": ["mecânico", "mecânica", "manutenção", "conserto"]},
  {"category": "Negócios e empreendedorismo", "name": "Vendas e atendimento ao público", "aliases": ["vendedor", "comércio", "loja", "atendimento"]},
  {"category": "Negócios e empreendedorismo", "name": "Empreendedorismo", "aliases": ["negócio próprio", "empresário", "MEI"]},
  {"category": "Negócios e empreendedorismo", "name": "Negociação comercial", "aliases": ["compras", "fornecedores", "parcerias"]},
  {"category": "Negócios e empreendedorismo", "name": "Marketing e divulgação de produtos", "aliases": ["divulgação", "promoção", "anúncios"]},
  {"category": "Negócios e empreendedorismo", "name": "Logística e entregas", "aliases": ["estoque", "distribuição", "entregas"]},
  {"category": "Educação e ensino", "name": "Dar aulas", "aliases": ["professor", "professora", "docência", "aula", "magistério"]},
  {"category": "Educação e ensino", "name": "Reforço escolar", "aliases": ["aulas particulares", "tutoria"]},
  {"category": "Educação e ensino", "name": "Alfabetização", "aliases": ["alfabetizar", "EJA", "leitura"]},
  {"category": "Educação e ensino", "name": "Educação infantil", "aliases": ["creche", "crianças", "pedagogia"]},
  {"category": "Serviço público e segurança", "name": "Conhecimento da administração pública", "aliases": ["servidor público", "funcionalismo", "órgão público", "concursado", "licitação", "processo administrativo"]},
  {"category": "Serviço público e segurança", "name": "Resgate e prevenção de incêndios", "aliases": ["bombeiro", "brigadista", "defesa civil", "resgate", "emergência", "combate a incêndio"]},
  {"category": "Serviço público e segurança", "name": "Segurança e vigilância", "aliases": ["policial", "vigilante", "segurança patrimonial", "segurança de eventos"]}
]'::jsonb);
