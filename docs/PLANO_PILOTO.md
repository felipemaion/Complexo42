# Plano do piloto (#40)

10 a 20 alunos usam a plataforma por 2 semanas, antes das inscrições do fim de janeiro de 2027.
Itens marcados **[decidir]** são do gestor.

**Data [decidir]:** o go/no-go proposto é 17/01 (#89) e depende do piloto concluído. Começando em 04/01,
o dia 14 cai em 17/01, sem tempo para ler o formulário nem corrigir nada. Opções:

- **começar em 28/12**, com o go/no-go mantido (a infra do §2 fica ainda mais apertada);
- **começar em 04/01 e adiar o go/no-go para 24/01**, uma semana antes do anúncio;
- **encurtar o piloto para 10 dias** (04/01 a 13/01), com o go/no-go mantido.

## 1. O que está no ar (conferido em 23/12)

| Ambiente | Situação |
|---|---|
| Staging | Igual à `main` (`921ea92`); `/api/healthz` com banco, esquema e termos `ok`; faixa "AMBIENTE DE TESTES"; login com Google na tela de entrada |
| Produção | O app não está publicado; a raiz do endereço mostra "Em breve" |

Não conferido (precisa de acesso ao servidor): que dados estão no staging, se o envio de e-mail está
ligado e se uma conta nova de aluno consegue entrar de ponta a ponta. O cliente Google foi criado em
modo de teste (#87): nesse modo, só entra quem está cadastrado como testador.

## 2. Onde rodar **[decidir]**

O staging só recebe dado fictício e não tem backup (OPERACAO.md e LGPD_E_SEGURANCA.md). Aluno de
verdade é dado real.

- **A (recomendada): produção**, fechada só para os convidados. A infra que falta é #50, #83, #84 e #87;
  os demais bloqueios do §7 também valem.
- **B: staging**, se a produção não ficar pronta. Não basta pedir nomes inventados, porque o login já
  grava o e-mail real. Exige mudar a regra por escrito, ligar o backup e apagar tudo ao fim.

## 3. Participantes e papéis

**Só maiores de 18 anos** (decisão de 16/12). O app não pergunta a idade: o convite precisa garantir.

Duas casas e duas equipes. Uma casa **tem de ser Esparta**, com pelo menos duas pessoas para conduzir as
equipes (o coordenador da equipe é da casa que cumpre esse papel, ADR 0011, item 7). A outra é **Atenas**,
que dá o porta-voz. A escolha da casa é livre no app, então isso se combina no convite.

| Quantos | Papel | Para quê |
|---|---|---|
| 1 | Admin técnico | Cria o primeiro gestor nacional e lê os relatos de problema |
| 1 | Gestor nacional | Lista de autorizados, ciclo, medalhas, remanejamento |
| 1 | Gestor estadual ou regional | Cria as equipes e nomeia os líderes de casa |
| 2 | Líder de casa (é monitor na região) | Atividades e cursos da casa; um de Esparta e um de Atenas |
| 2 | Coordenador de equipe (de Esparta) | Missões, tarefas, aprovação das entregas |
| 8 a 16 | Alunos | O roteiro abaixo, divididos entre as duas casas |

Cada pessoa usa a própria conta.

**Antes do dia 0:** lista de autorizados carregada (`/coordenacao/autorizados`), ciclo aberto (é ele que abre o cadastro: sem isso, quem está na lista fica na espera, #701), gestores
nomeados e a **região criada com as áreas salvas** (`/coordenacao/regioes`): é a cidade do perfil que põe
a pessoa na região, e só pode ser líder de casa quem já está no território. Para o remanejamento: duas regionais, alguém com alcance nas duas e uma pessoa de teste sem
papel ativo na origem.

## 4. Roteiro

Líder de casa e coordenador de equipe só podem ser nomeados depois de aceitar a casa, por isso entram
antes dos alunos.

| Quando | Quem | O que fazer |
|---|---|---|
| Dia 0 | Gestor nacional | Montar o modelo de missão da doação de sangue (`/tarefas/modelos`), já com prazos que cabem no piloto (até o dia +9), e liberá-lo para "Coordenações de equipe". O do ambiente local não vai ao servidor |
| Dia 0 | Líderes e coordenadores de equipe | Entrar, **aceitar a casa** (Esparta ou Atenas) e preencher o perfil, nessa ordem |
| Dia 0 | Gestor estadual ou regional | Nomear os líderes de casa e conferir se aparecem na lista de nomeados; criar as equipes e nomear quem coordena |
| Dias 1–2 | Alunos | Entrar, aceitar o termo e escolher a casa (com o questionário, se liberado); ver o brasão e o totem |
| Dias 1–2 | Alunos | Depois da casa, preencher o perfil e as habilidades |
| Dia 3 | Gestor estadual ou regional | Incluir os alunos na equipe e nomear o porta-voz (alguém de Atenas) |
| Dias 3–4 | Coordenador de equipe | Criar uma missão a partir do modelo do dia 0, com uma dependência, e **conferir os prazos**: o que passaria do fim da missão cai todo no último dia |
| Dias 4–10 | Alunos | Pegar tarefas, marcar subitens, entregar; propor uma tarefa; olhar o cronograma no celular |
| Dias 4–10 | Coordenador de equipe | Aprovar entregas, aceitar ou recusar propostas |
| Semana 1 | Líder de casa | Publicar uma atividade e um curso obrigatório da casa |
| Semana 2 | Alunos | Cumprir a atividade e o curso; pedir o contato de um colega; ver medalhas e novidades |
| Semana 2 | Líderes e coordenação | Buscar por habilidade; remanejar a pessoa de teste |
| Último dia | Todos | Responder o formulário; um aluno baixa os dados e exclui uma conta de teste |

Na missão de doação de sangue, **ninguém registra quem doou**, nem em tarefa nem em comentário: é dado de
saúde (ADR 0006).

**Fora do roteiro porque ainda não existe:** série D (#762), passagem de série (#605), onboarding por
casa (#606) e entregas semanais por série (#763). Só entram se forem mesclados antes do início.

## 5. Feedback

- **Problema encontrado:** botão "Reportar problema" (#604). Cada relato relevante vira issue, sem
  copiar nome nem contato.
- **Ao fim:** formulário **anônimo**, sem nome, e-mail, casa nem equipe, com coleta de e-mail
  desligada. Se for usada uma ferramenta de terceiro, ela é avisada no convite. As respostas são
  apagadas depois de virarem issues.

1. De 1 a 5, foi fácil entrar e se cadastrar?
2. De 1 a 5, foi fácil achar o que fazer?
3. Você usou pelo celular, computador ou os dois?
4. O que travou ou confundiu? (não cite pessoas)
5. O que fez falta?
6. O que você tiraria?
7. Alguma informação apareceu para quem não devia?
8. De 1 a 5, usaria isso no dia a dia da equipe?

## 6. Critérios de sucesso **[decidir]**

- [ ] 80% concluem cadastro e casa na primeira semana sem ajuda individual
- [ ] 70% dos alunos entregam pelo menos uma tarefa
- [ ] As duas equipes criam uma missão e aprovam entregas
- [ ] Nenhum dado visto por quem não devia
- [ ] Nenhum problema que impeça entrar, escolher casa ou entregar continua aberto
- [ ] Mediana 4 ou mais nas perguntas 1 e 2

## 7. O que bloqueia

| Bloqueio | Issue | Quem destrava |
|---|---|---|
| Produção por release, fechada a convidados (a chave `LAUNCH_OPEN` ainda não está no código) | #83 | Desenvolvimento e servidor |
| Chaves de produção geradas e guardadas offline | #50 | Mantenedores |
| Backup cifrado, cópia fora do servidor e restauração testada antes do primeiro dado real | #84 | Mantenedor |
| Login em produção: cliente Google publicado e relay de e-mail | #87, #73 | Mantenedor |
| Alerta de queda chegando aos mantenedores | #85 | Servidor |
| Termo geral validado pelo jurídico (controlador, encarregado, idade mínima) | #7 | Gestor |
| Termo do questionário citar a guarda das respostas e o totem | #395 | Autor do termo e jurídico |
| Parecer: o questionário gera dado sensível? | #643 | Jurídico |
| Revisão de segurança sem item crítico | #39 | Desenvolvimento |
| Teste de carga (critério do go/no-go, #89). Para os 20 do piloto não é necessário; para a abertura, sim | #75 | Desenvolvimento |

Sem parecer sobre #643 até o início, **[decidir]**: os alunos escolhem a casa direto, sem o
questionário, ou o gestor assume o risco por escrito.
