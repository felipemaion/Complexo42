# Plano do piloto (#40)

10 a 20 alunos usam a plataforma por 2 semanas, antes das inscrições do fim de janeiro de 2027.
Itens marcados **[decidir]** são do gestor.

**Data:** o go/no-go proposto é 17/01 (#89) e depende do piloto concluído. Para terminar até lá, ele
começa até **04/01**.

## 1. O que está no ar (conferido em 22/12)

| Ambiente | Situação |
|---|---|
| Staging | Igual à `main` (`04a0cd9`); `/api/healthz` com banco, esquema e termos `ok`; faixa "AMBIENTE DE TESTES"; login com Google na tela de entrada |
| Produção | **Não existe**: o endereço responde 404 |

Não conferido (precisa de acesso ao servidor): que dados estão no staging, se o envio de e-mail está
ligado e se uma conta nova de aluno consegue entrar de ponta a ponta. O cliente Google foi criado em
modo de teste (#87): nesse modo, só entra quem está cadastrado como testador.

## 2. Onde rodar **[decidir]**

O staging só recebe dado fictício e não tem backup (OPERACAO.md e LGPD_E_SEGURANCA.md). Aluno de
verdade é dado real.

- **A (recomendada): produção**, fechada só para os convidados. Exige #50, #83, #84 e #87 até 04/01.
- **B: staging**, se a produção não ficar pronta. Não basta pedir nomes inventados, porque o login já
  grava o e-mail real. Exige mudar a regra por escrito, ligar o backup e apagar tudo ao fim.

## 3. Participantes e papéis

Duas casas e duas equipes, para testar também o que separa uma da outra.

| Quantos | Papel | Para quê |
|---|---|---|
| 1 | Admin técnico | Cria o primeiro gestor nacional e lê os relatos de problema |
| 1 | Gestor nacional | Lista de autorizados, ciclo, medalhas |
| 1 | Gestor estadual ou regional | Cria as equipes e nomeia os líderes de casa |
| 2 | Líder de casa (é monitor na região) | Atividades e cursos da casa; conduz os membros |
| 2 | Quem conduz a equipe | Missões, tarefas, aprovação das entregas |
| 8 a 16 | Alunos | O roteiro abaixo |

Cada pessoa usa a própria conta. Antes de começar: lista de autorizados carregada
(`/coordenacao/autorizados`), ciclo aberto, equipes criadas e líderes nomeados.

## 4. Roteiro

| Quando | Quem | O que fazer |
|---|---|---|
| Dia 1 | Todos | Entrar, aceitar o termo, preencher o perfil e as habilidades |
| Dias 1–2 | Alunos | Responder o questionário e escolher a casa; ver o brasão e o totem |
| Dia 3 | Coordenação | Montar as equipes e nomear quem conduz |
| Dias 3–4 | Condutor da equipe | Criar uma missão a partir do modelo de doação de sangue, com prazos e uma dependência |
| Dias 4–10 | Alunos | Pegar tarefas, marcar subitens, entregar; propor uma tarefa; olhar o cronograma no celular |
| Dias 4–10 | Condutor da equipe | Aprovar entregas, aceitar ou recusar propostas |
| Semana 1 | Líder de casa | Publicar uma atividade e um curso obrigatório da casa |
| Semana 2 | Alunos | Cumprir a atividade e o curso; pedir o contato de um colega; ver medalhas e novidades |
| Semana 2 | Líderes e coordenação | Buscar por habilidade; remanejar uma pessoa de teste |
| Dia 14 | Todos | Responder o formulário; um aluno baixa os dados e exclui uma conta de teste |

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

Sem parecer sobre #643 até o início, **[decidir]**: os alunos escolhem a casa direto, sem o
questionário, ou o gestor assume o risco por escrito.
