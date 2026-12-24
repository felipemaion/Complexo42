# ADR 0021 — Atividades da nacional, do estado e da casa; proposta de tarefa

- **Status:** Aceito em 2026-12-16 (decisões do gestor na #527). As partes 1 e 2 (atividades) estão
  no código (#631, #635). **Ainda faltam no código:** o coordenador regional publicar, a casa de origem
  na visão do coordenador da equipe, a medalha automática e a proposta de tarefa.
- **Estende:** ADR 0019 (tarefas), ADR 0011 (casas) e ADR 0008 (quem avalia). Issue #527.
- **Estendido por:** ADR 0026 (cursos da casa, #740) e ADR 0027 (conferência de links das redes, #742).

## Contexto

Três origens de atividade **(reunião)**: a **estadual** define as comuns a todas as casas do estado;
o **líder de casa** acrescenta as da sua casa, só para os membros da própria região; a **Nacional**
manda para todos, com destaque. O coordenador de cada equipe vê as atividades dos membros.
Atividades são tarefas (ADR 0019), separadas das missões do catálogo (#33) **(decisão técnica)**.
A issue pede ainda que o membro **proponha** tarefa à equipe, e a coordenação dela decida.

Já existem as tarefas de equipe criadas e atribuídas por quem conduz a equipe (ADR 0019).

## Decisão

Na tela e no texto: **tarefa** é a da equipe; **atividade** é a da nacional, do estado ou da casa.

### 1. Atividade: tarefa dirigida a uma unidade, em tabelas próprias

A proposta registrada na issue era estender `team_tasks` com uma unidade-alvo. **Recomenda-se não
estender**, e usar tabelas próprias com os mesmos estados:

- `team_tasks` exige uma missão de equipe (`mission_id`, `unit_id` da equipe), e tem um só
  responsável e um só estado por linha. Uma atividade tem um estado **por pessoa**.
- Muita gente ainda não tem equipe (a formação aguarda a Nacional, #608) e mesmo assim recebe
  atividade da casa, do estado e da Nacional.
- Estender mexeria na RLS, no quadro, na linha do tempo, na medalha `team_mission_completed` e na
  exportação, todos escritos para "tarefa de uma equipe".

Para a pessoa continua sendo uma lista só: "Minhas tarefas" junta as duas, com a origem.
A lista é dividida por prazo: atrasadas, hoje, esta semana, próxima semana e depois; no fim, as que esperam aprovação
e as concluídas ou encerradas, recolhidas.

| Origem | `unit_id` (alvo) | `house_key` | Quem recebe (membro ativo) |
|---|---|---|---|
| Nacional | raiz | nulo | todos, com ou sem região |
| Estadual | um estado | nulo | quem tem vínculo vigente no estado ou abaixo |
| Regional | uma região | nulo | quem tem vínculo vigente na região ou abaixo |
| Casa | a unidade do papel do líder | a casa dele | quem é da casa (vínculo aceito) **e** tem vínculo na unidade ou abaixo |

- A origem é derivada do alvo, nunca escolhida no formulário.
- **Para uma pessoa só** (líder de casa): `assignee_id` preenchido; só ela recebe.
- O público é calculado na leitura, sem uma linha por pessoa na publicação: quem entra depois vê as
  atividades abertas, e quem sai deixa de vê-las (o que já respondeu permanece).

### 2. Quem faz o quê

| Quem | Publica, edita e encerra | Aprova ou devolve a resposta |
|---|---|---|
| Gestor da Nacional (raiz) | Nacional | qualquer uma |
| Gestor do estado | Estadual, só no próprio estado | as do próprio estado |
| Gestor da região | Regional, só na própria região | as da própria região |
| Líder de casa | Casa, só a própria casa e a própria unidade | dos membros da própria casa na unidade |
| Monitor, porta-voz, coordenador de equipe, admin técnico | não publicam | não |

- "Gestor" é o papel `manager` **na própria unidade-alvo**.
- O líder de casa, mesmo nomeado no estado ou na raiz, publica só para a própria casa na própria
  unidade.
- Resposta a atividade estadual ou nacional é aprovada por quem publicou **ou** pelo líder de casa
  da pessoa.
- Ninguém aprova a própria resposta.
- Atividade coletiva não se atribui nem se recusa (quem não faz apenas não entrega). A individual é atribuída pelo líder a alguém da própria casa e
  unidade; a pessoa pode recusar, com a mesma lista fechada de motivos do ADR 0019 §4.
- Quem perde o papel perde o poder; as atividades continuam, e outro líder da mesma casa na unidade
  (ou o estado, ou a Nacional) passa a cuidar delas.

### 3. Estados

```
atividade:  open ──► closed        (não aceita mais entrega)
              └────► cancelled     (some das listas; o histórico fica)

resposta:   (sem linha = A fazer) ─► doing ─► delivered ─► approved (final)
                                       ▲           │
                                       └ devolver ─┘
            refused: só na atividade individual
```

"Atrasada" é a que passou de `due_on` sem entrega, só na exibição. Não há envio de arquivo nem texto
de entrega (como na tarefa de equipe).

### 4. Proposta de tarefa na equipe

Estende `team_tasks` (ADR 0019), sem tabela nova:

```
membro propõe ─► proposed ─► (coordenação ou líder aceita, escolhe responsável e prazo) ─► todo
                    └──────► (recusa) ─► cancelled
```

- Propõem **pesquisador, mediador, militante e porta-voz** da equipe (#526), numa missão aberta. Quem
  conduz a equipe cria direto.
- `proposed` não aparece no quadro nem conta para medalha; a lista "Propostas" é de quem conduz, e o
  autor vê a própria.
- Eventos novos em `team_task_events`: `task_proposed`, `task_proposal_accepted`,
  `task_proposal_rejected`.

### 5. Dados

```
activities(id, unit_id, house_key null, assignee_id null, title (3 a 120),
           description null (≤ 500), due_on date, status ('open','closed','cancelled'),
           created_by null, created_at, closed_at null, badge_id null)
           -- assignee_id exige house_key; house_key só em unidade que aceita líder de casa
activity_responses(activity_id, profile_id, status ('doing','delivered','approved','refused'),
           refusal_reason null ('no_time','not_my_skill','conflict','other'),
           delivered_at null, approved_by null, approved_at null, updated_at)
           -- chave (activity_id, profile_id)
activity_events(id, activity_id, unit_id, event, actor_id, subject_id null,
           old_due_on null, new_due_on null, created_at)                     -- só INSERT
```

- Título e descrição são texto puro, com o aviso "não inclua dados pessoais".
- **Dado novo por pessoa:** em que atividades respondeu, o estado e, na individual, o motivo de lista
  da recusa. Dado aprovado com este ADR (R4); o termo (#7) precisa citá-lo.
- **Auditoria:** `activity_events` é a trilha (`activity_created`, `activity_due_changed`,
  `activity_closed`, `activity_cancelled`, `response_started`, `response_delivered`,
  `response_returned`, `response_approved`, `response_refused`), sem texto livre e sem nome, gravada
  pelas funções na mesma transação. Não se duplica no `audit_log`.
- **Excluir a conta:** respostas apagadas (`cascade`); `created_by` e `approved_by` ficam nulos; a
  atividade individual da pessoa é apagada; os eventos ficam com o uuid solto.
- **"Baixar meus dados":** as próprias respostas (com título, origem e datas), as atividades que criou
  e os eventos em que é ator ou alvo, sem ids de terceiros.

### 6. Acesso (RLS)

RLS nas três tabelas; **nenhuma escrita direta pela API**, só funções `security definer` que travam a
linha, conferem a regra e gravam o evento. Tudo exige quem chama ativo.

| Quem | `activities` | `activity_responses` |
|---|---|---|
| Quem recebe | lê | só a própria |
| Quem publica naquele alvo | lê | as do público da atividade |
| Gestor ou monitor acima da pessoa (inclui o líder de casa na região, ADR 0011 §6) | lê as do seu escopo | as das pessoas que já vê |
| Líder de casa | as da própria casa e as coletivas que o alcançam | as dos membros da casa na unidade |
| Coordenador da equipe | as dos membros atuais, só por função (§7) | só o estado, por função (§7) |
| Porta-voz, colega, outra casa, outro estado, anônimo | não (salvo como quem recebe) | não |

A atividade **regional** é gerida só pelo gestor da própria região: o do estado lê, mas não edita, encerra nem
aprova. A resposta também pode ser aprovada pelo líder de casa da pessoa e pelo gestor da Nacional.

Casos negativos obrigatórios na matriz: estado publicando em outro estado; líder publicando para
outra casa ou região; atribuir a quem não é da casa; aprovar a própria; escrever direto; colega
lendo resposta; coordenador de equipe lendo resposta de ex-membro.

### 7. O coordenador da equipe vê as atividades dos membros

`public.team_member_activities(equipe)` devolve, para os membros **atuais**: pessoa, título, origem,
prazo e estado. Sem motivo de recusa. A atividade de casa mostra **de qual casa** veio, o que revela ao
coordenador a casa do membro.

### 8. Relatório por casa (#49)

`public.activity_counts(unidade)`: por casa, quantas atividades publicadas e quantas respostas
entregues e aprovadas, sem nomes. Para o gestor da unidade ou acima (o regional, só a própria
região).

### 9. Destaque e medalha

- Atividade da Nacional: cartão no topo de Início e de "Minhas tarefas", com o selo "Da Nacional" e
  borda de destaque, até a pessoa entregar. Sem e-mail nem notificação.
- **Medalha automática:** quem publica pode escolher uma, concedida a quem tiver a resposta aprovada. Só
  vale medalha manual que quem publica **já pode conceder** e que alcance o público da atividade, e ela
  **nunca** vai para quem publicou nem para quem criou a medalha (decisão técnica). Quem concede é quem publicou, e a
  aprovação só confirma que a atividade foi cumprida: se nessa hora ele já não puder concedê-la, a resposta é aprovada
  sem medalha e a auditoria registra o motivo (`badge_not_granted`). A nota da avaliação é
  assunto da #72 (`member_evaluations` poderá apontar para a atividade).

## Telas (esboço, 390 px)

```
Minhas tarefas                          Nova atividade (gestor ou líder)
┌──────────────────────────────┐        ┌──────────────────────────────┐
│▌DA NACIONAL                  │        │ Para: Casa Atenas · ABC      │
│▌Levantar demandas do bairro  │        │ (•) todos  ( ) uma pessoa ▾  │
│▌até 20/01      [Começar]     │        │ Título [___________________] │
└──────────────────────────────┘        │ O que fazer [______________] │
┌──────────────────────────────┐        │ Não inclua dados pessoais.   │
│ Casa · Ler o capítulo 2      │        │ Prazo [__/__/____]           │
│ até 15/01  Fazendo [Entregar]│        │ [        Publicar         ]  │
└──────────────────────────────┘        └──────────────────────────────┘
┌──────────────────────────────┐        Atividade (quem publica ou aprova)
│ Equipe · Gravar entrevista   │        ┌──────────────────────────────┐
│ até 12/01  A fazer [Começar] │        │ Ler o capítulo 2  [Encerrar] │
└──────────────────────────────┘        │ 4 entregues · 3 aprovadas    │
                                        │ Ana   Entregue               │
Equipe › Atividades dos membros         │       [Aprovar] [Devolver]   │
┌──────────────────────────────┐        └──────────────────────────────┘
│ Ana   Da Nacional · Fazendo  │        Equipe › Propostas
│       Casa · Aprovada        │        ┌──────────────────────────────┐
│ Bia   Estadual · A fazer     │        │ "Mapear escolas" (Bia)       │
└──────────────────────────────┘        │ Responsável ▾  Prazo __/__   │
                                        │ [Aceitar]  [Recusar]         │
                                        └──────────────────────────────┘
```

## Alternativas consideradas

- **Estender `team_tasks` com unidade-alvo** (proposta da issue): uma tabela só e quadro pronto, mas
  `mission_id` e o responsável passariam a ser opcionais, o estado por pessoa exigiria outra tabela
  de qualquer forma e cada política atual ganharia um segundo caso.
- **Uma linha de tarefa por pessoa na publicação:** consultas simples, mas milhares de linhas por
  atividade nacional, e quem entra depois fica de fora.
- **Missão do catálogo (#33):** traria etapas e pontos que ninguém pediu.

## Entrega em partes

1. Banco: atividades, respostas, eventos, RLS e matriz.
2. Telas de quem recebe e de quem publica ou aprova.
3. "Atividades dos membros" na equipe e contagem por casa.
4. Proposta de tarefa.

## Consequências

- (+) Quem não tem equipe já recebe atividade; as regras das tarefas de equipe quase não mudam (só a
  proposta).
- (−) Dois conjuntos de tabelas parecidos, unidos na tela.
- (−) Público calculado na leitura: a contagem de quem falta muda quando entra ou sai gente.
