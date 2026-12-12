# Roadmap

> Retrato das Issues abertas. **A fonte da verdade são as Issues, os Milestones e o quadro do GitHub Projects.**
> Ordem por data: o piloto (M6) vem antes de equipes, missões e medalhas, porque o cadastro abre antes de as equipes começarem, em março.

| Milestone | Data-alvo | Entrega |
|---|---|---|
| M0 · Fundação e decisões | 2026-11-30 | Staging no ar com deploy automático da `main` (ADR 0009); produção, backup e monitoramento pendentes (nova data a definir). |
| M1 · Cadastro do aluno | 2026-12-20 | Entrada: termo → questionário das casas (26 perguntas, pesos 1-3-5) → casa (sugestão com escolha livre, comparação 2×2 com média real; troca pela própria pessoa só na janela) → perfil (com formação, atividade profissional e miniatura do rosto). Login por link, Google ou senha opcional, com lista de autorizados; baixar e excluir os próprios dados. |
| M2 · Busca e painel da coordenação | 2027-01-05 | Papéis por escopo, busca por habilidade, catálogo de habilidades e seeds em volume. |
| M6 · Piloto e lançamento | a definir | Produção pronta: revisão de segurança, carga, chaves, runbook ensaiado, teste com 10–20 pessoas e go/no-go; abertura do cadastro a definir pela Nacional (previsão entre o fim de janeiro e o início de fevereiro). |
| M3 · Equipes e turmas | 2027-01-31 | Equipes com histórico, porta-voz, portfólio, ver contato e mapa de calor — prontos antes de março. |
| M4 · Missões e pontos | 2027-02-21 | Catálogo de missões com etapas e pontos, entregas, validação e livro-razão de pontos (ADR 0006). |
| M5 · Badges, placar e acompanhamento | 2027-03-14 | Badges revogáveis, placar de equipes por escopo e painel de acompanhamento. |
| M7 · Expansão SP/Brasil | a definir | Coordenação regional com escopo e ampliação da base de municípios. |
| M8 · Núcleos | sem data (marco futuro) | Árvore de núcleos fora do território, cargos internos, pedido de entrada, reuniões, presença e pontos (ADR 0013, aceito). |

## Marcos do stakeholder

| Quando | O quê |
|---|---|
| 30/11 | Staging e CI/CD no ar. Produção, backup e monitoramento pendentes (nova data a definir); diagrama e plano de testes |
| 20/12 | Cadastro completo no staging |
| 05/01 | Busca por habilidade e painel |
| antes do go/no-go | Teste com 10–20 pessoas em produção |
| antes da abertura | **Go/no-go** do lançamento (plano B: formulário) |
| a definir pela Nacional (previsão entre o fim de janeiro e o início de fevereiro) | Anúncio e abertura do cadastro |
| 31/01 | Equipes prontas para março |
| março | Início das atividades e missões |

## Incubadora (sem milestone)

- #604 Botão "Reportar problema", com fila lida só pelo admin técnico
- #607 Ciclos: cadastro um mês antes e janela de troca de casa e equipe
- #610 Critério de entrada: ter feito a Academia, sem exigir aprovação
- #588 Líder de casa: encerrar o vínculo de um membro com a casa
- #517 Turma é o ano de entrada na Academia, não equipe

Bloqueadas, aguardando a coordenação (ou o gestor, na #612):

- #605 Séries D, C, B e Elite
- #606 Onboarding por casa e elegibilidade para equipe
- #608 Formação de equipes: primeira formação e quem sobrar
- #609 Draft do coordenador da equipe e porta-voz Elite
- #612 Cadastro fechado fora do período do ciclo

## M0 · Fundação e decisões

- #6 Proteger a `main`, CODEOWNERS e MFA dos mantenedores
- #7 Termo de consentimento e página 'Seus dados'
- #38 Épico: infraestrutura da POC (ADR 0009)
- #52 Ambiente de dev: scripts e devcontainer
- #53 Validar o ONBOARDING com o primeiro dev novo
- #67 Diagrama da estrutura organizacional e dos papéis
- #73 Capacidade de envio de e-mails do login
- #82 Staging com dados fictícios e deploy automático
- #83 Produção por release, com aprovação
- #84 Backup cifrado e teste de restauração
- #85 Monitoramento externo e alertas

## M1 · Cadastro do aluno

- #87 Provedores de login no Auth auto-hospedado
- #130 Baixar e excluir dados também para quem está em espera ou bloqueado
- #292 Conteúdo pendente da coordenação (Siracusa, "Primeiros passos", medalhas, habilidades, cortes)
- #394 Origem, licença e base do questionário das casas
- #395 Questionário das casas: documentos, termo e limites de uso

## M2 · Busca e painel da coordenação

- #74 Seeds em volume
- #234 Dividir o PR #167 em PRs pequenos
- #305 Perfil público visível a todos os membros logados
- #307 Área de novidades na tela inicial

## M6 · Piloto e lançamento

- #39 Revisão de segurança pré-lançamento
- #40 Teste com grupo pequeno e coleta de feedback
- #41 Lançamento do piloto e acompanhamento das métricas
- #50 Chaves de criptografia: geração, backup e rotação
- #75 Testes de carga e plano de capacidade
- #88 Runbook de operação e ensaio de migração
- #89 Go/no-go do lançamento e plano B

## M3 · Equipes e turmas

- #56 Identidade da equipe: nome, lema, cores e emblema
- #70 Portfólio por links
- #120 Chat da equipe dentro da plataforma
- #136 Registrar equipes anteriores à plataforma
- #137 Papel de veterano/mentor
- #306 Clãs

## M4 · Missões, tarefas e pontos

- #30 Missões do catálogo: tabelas e RLS
- #31 Telas de missões da equipe
- #32 Validação de entregas e pontos
- #33 Publicar missão para um escopo
- #57 Propostas de missão pela equipe
- #527 Tarefas da equipe, da casa, do estado e da nacional

## M5 · Badges, placar e acompanhamento

- #36 Badges automáticos
- #49 Painel de acompanhamento por escopo
- #58 Placar de equipes por escopo e período
- #71 Novos tipos de medalha
- #72 Avaliação reservada: nota oculta vista pelo estado e pela nacional

## M7 · Expansão SP/Brasil

Sem issues abertas.

## M8 · Núcleos

Bloqueadas por missões e pontos (M4) e pelo parecer jurídico sobre o vínculo; as perguntas 91 a 93 seguem com padrão conservador.

- #168 Núcleos: árvore, vínculos, cargos, pedido de entrada e RLS (ADR 0013)
- #169 Núcleos: reuniões, presença e pontos
- #170 Núcleos: telas do coordenador de núcleo

## Infra e melhorias (sem milestone)

- #378 Perfil do Google em texto puro no Auth
- #435, #457 Falhas intermitentes do CI
- #591 Contador de pedidos de contato
- #595 Tabelas largas no celular
