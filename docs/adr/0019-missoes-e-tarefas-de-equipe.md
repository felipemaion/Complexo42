# ADR 0019 — Missões e tarefas de equipe

- **Status:** Aceito (2026-12-03). As frases marcadas **(gestor)** são decisões do gestor do
  projeto; o resto são recomendações às quais ele não se opôs.
- **Data:** 2026-12-03
- **Estende:** ADR 0006 (missões e pontos) e ADR 0007 (equipes e medalhas). Reverte, só para o
  trabalho interno da equipe, a troca do Kanban por missões do ADR 0006.
- **Código:** tabelas, funções e RLS (#430); `team_roster`, "Minhas tarefas" e delegação (#431); quadro da missão
  (#432); `team_timeline` e linha do tempo (#433). Medalha: #434.

## Contexto

As equipes já existem (#28, #29), mas a plataforma não guarda o que cada uma está fazendo. O
gestor definiu:

- "Cada equipe terá várias Missões macros, e cada uma dessas missões terão tarefas, responsáveis
  e datas." **(gestor)**
- A missão tem responsável e prazo próprios. **(gestor)**
- Quem cria e distribui tarefas: "Coordenador da Equipe, líder da equipe, o membro da equipe
  comum só pode criar tarefa para ele mesmo." **(gestor)**
- A pessoa pode recusar uma tarefa recebida, com motivo curto; a tarefa volta para quem
  distribuiu. **(gestor)**
- O quadro (Kanban) é uma **visão** das tarefas, não um sistema separado, com as colunas
  A fazer → Fazendo → Entregue → Aprovada. **(gestor)**
- Todo evento fica auditado (criada, atribuída, reatribuída, recusada, prazo alterado, iniciada,
  entregue, aprovada), para servir de evidência de medalha. **(gestor)**

## Relação com o ADR 0006: estende, não substitui

O ADR 0006 continua valendo para o **catálogo**: missão-modelo com etapas, pontos, entregas com
evidência, livro-razão e placar de equipes (issues #30 a #33 e #57, sem migration). Este ADR trata
de outra coisa: o **trabalho combinado dentro de uma equipe**, sem catálogo. A tarefa pode dar pontos (§3).

**O conflito é de nome e de regra.** Os dois usam a palavra "missão":

| | Missão do catálogo (ADR 0006) | Missão de equipe (este ADR) |
|---|---|---|
| O que é | Modelo reutilizável ("Escrever um projeto de lei") | Frente de trabalho de **uma** equipe |
| Dentro dela | Etapas fixas, com pontos e tipo de evidência | Tarefas livres, com responsável e data |
| Responsável e prazo | Não tem (a equipe assume uma execução) | A missão e cada tarefa têm os seus |
| Quem cria | Nacional ou monitor; a equipe só propõe (§5) | Coordenação e líder; o membro, só tarefa para si |
| Aprovação | Monitor ou gestor; ninguém valida entrega da qual participou | Coordenação ou líder; ninguém aprova a própria tarefa |
| Pontos e placar | Sim | Pontos do responsável pela tarefa (§3); sem placar |
| Medalha automática | `mission_completed` | `team_mission_completed` |
| Código | `missions`, `mission_runs`… | `team_missions`, `team_tasks`… |

- Na interface, "Missão" é a da equipe (o termo do gestor). A do ADR 0006 aparece como **"Missão
  do catálogo"** quando existir.
- O ADR 0006 dizia substituir "o modelo de tarefas/ações (Kanban)". Para o trabalho da equipe, as
  tarefas e o quadro **voltam**.
- As "tarefas públicas" dos núcleos (ADR 0013 §7) não são estas: seguem a evidência do ADR 0006 e
  não têm relação com equipe.
- Ligação futura, fora deste ADR: uma missão de equipe poderá nascer de uma `mission_run` do
  catálogo, com as etapas como tarefas sugeridas. Nada é criado para isso agora.

## Decisão

### 1. Líder e coordenação

- **O líder já existe e é distinto do coordenador:** é a marca `unit_members.member_role = 'lead'`
  no vínculo aberto da equipe, um por equipe, definida por `set_team_lead` (#29). **Não é papel em
  `role_assignments`** e hoje não dá permissão nenhuma. Este ADR lhe dá permissão **só sobre as
  missões e tarefas da própria equipe**. Ele não ganha perfil completo, contato, gestão de membros
  nem concessão de papel. Perde tudo na hora em que deixa de ser líder ou sai da equipe.
- **Coordenação** é quem passa em `app.can_manage_unit(equipe)`: monitor ou gestor com papel na
  equipe (o "coordenador da equipe") ou acima dela, a mesma regra que já gerencia a equipe. A
  coordenação de cima também vê, cria e aprova. O porta-voz não vê.
- O líder não exige dado pessoal novo: a marca já está no modelo.

Funções novas, únicas fontes da regra (R15): `app.is_team_lead(equipe)` (vínculo aberto com
`lead` em equipe ativa), `app.can_run_team(equipe)` (coordenação **ou** líder) e
`app.can_see_team_work(equipe)` (coordenação **ou** vínculo aberto na equipe). Todas exigem quem
chama ativo.

### 2. Missão de equipe

- Pertence a **uma** equipe (`unit` de tipo `team`, ativa). A equipe tem várias.
- Título, descrição opcional, **responsável** e **prazo** (data, sem hora).
- O responsável é um membro com vínculo aberto na equipe, ou o coordenador dela. Ser responsável
  pela missão **não** dá permissão a mais.
- Situação: `open`, `completed`, `cancelled`. Cria, edita, conclui e cancela: coordenação ou
  líder. Concluir exige nenhuma tarefa em A fazer, Fazendo ou Entregue; cancelar a missão cancela
  essas tarefas.

### 3. Tarefa

Pertence a uma missão aberta. Tem título, descrição opcional, **responsável** (membro com vínculo
aberto na equipe, ou ninguém enquanto espera redistribuição), **quem distribuiu** e **prazo**. O
prazo pode passar o da missão; a tela avisa.

| De → para | Quem | Evento |
|---|---|---|
| (nova) → A fazer | Coordenação ou líder, para qualquer membro; membro, só para si | `task_created` e `task_assigned` |
| Troca de responsável, em tarefa não entregue (volta a A fazer) | Coordenação ou líder | `task_reassigned` |
| Mudança de prazo | Coordenação ou líder; o membro, na tarefa que criou para si | `task_due_changed` |
| A fazer → Fazendo | Responsável | `task_started` |
| Fazendo → Entregue | Responsável | `task_delivered` |
| Entregue → Aprovada | Coordenação ou líder, **nunca o próprio responsável** | `task_approved` |
| Entregue → Fazendo (devolver) | Os mesmos que aprovam | `task_returned` |
| A fazer ou Fazendo → A fazer, sem responsável (**recusar**) | Responsável, em tarefa distribuída por outra pessoa | `task_refused` |
| Não aprovada → Cancelada (fora do quadro) | Coordenação ou líder; o membro, na que criou para si | `task_cancelled` |

- **Pontos (decisão do gestor, 24/12).** Quem conduz a equipe escolhe 0, 5, 10, 20 ou 30 ao criar a tarefa; o padrão é 0 e o
  valor não muda depois. Na aprovação, ganha **o responsável daquele momento**, não a equipe. Quem criou a tarefa não ganha
  os próprios pontos (ADR 0006): se for o responsável, não pontua. A tarefa que o membro cria para si, a que vem de proposta
  aceita e a que vem de modelo valem 0; o valor nesses dois caminhos fica para depois (#822). O que foi aprovado antes não gera pontos. O crédito não vai para nenhuma casa.
- Aprovada é final. Tarefa não se apaga: cancela-se.
- **Quadro:** as quatro colunas são o `status` da tarefa. O quadro não tem tabela, ordem nem
  cartão próprios; "Minhas tarefas", o quadro e a linha do tempo leem as mesmas linhas.
- **A tarefa do líder** é aprovada pela coordenação. Se um coordenador também for membro e
  responsável, aprova o líder ou outro coordenador.

### 4. Recusa

- Motivo **obrigatório**, de uma **lista fechada, sem texto livre**: "sem tempo no prazo", "não é
  minha habilidade", "conflito com outra tarefa" e "outro (combino com quem distribuiu)". A
  conversa, se precisar, fica fora da plataforma. Texto livre chegaria ao líder, que é um colega, e
  poderia trazer dado de saúde.
- A tarefa volta para **quem distribuiu**: fica em A fazer, sem responsável, na lista "Para
  redistribuir" dessa pessoa. A coordenação e o líder atual também a veem, mesmo que quem
  distribuiu já não possa redistribuir.
- **Que houve recusa e o motivo:** só quem recusou, a coordenação e o líder. Para os demais membros,
  recusa e saída da equipe aparecem como o mesmo evento, **"voltou para redistribuir"**, sem dizer
  quem nem por quê, e a linha do tempo deles não mostra quem foi responsável antes (§7). Limite:
  quem viu o cartão antes pode lembrar de quem era.
- Recusa não é falta: não entra em perfil, medalha nem contagem.

### 5. Saída da equipe

Quando o vínculo se encerra (mudança, remoção ou exclusão da conta), as tarefas da pessoa em A
fazer ou Fazendo ficam sem responsável (`task_unassigned`), na lista "Para redistribuir". As
Entregues continuam aguardando aprovação. Missão cuja responsável saiu fica "sem responsável" até
a coordenação ou o líder escolher outro. O mesmo vale para a responsável que não é membro e deixa
de coordenar a equipe (papel de monitor ou gestor revogado).

### 6. Dados

```
team_missions(id, unit_id, title (3 a 120), description null (≤ 1000),
              owner_id null, due_on date, status ('open','completed','cancelled'),
              created_by null, created_at, closed_at null)
team_tasks(id, mission_id, unit_id (a equipe da missão), title (3 a 120), description null (≤ 500),
           assignee_id null, assigned_by null, created_by null, due_on date,
           status ('todo','doing','delivered','approved','cancelled'),
           delivered_at null, approved_by null, approved_at null, created_at)
team_task_events(id, unit_id, mission_id, task_id null, event, actor_id, subject_id null,
                 old_due_on null, new_due_on null,
                 refusal_reason null ('no_time','not_my_skill','conflict','other'),
                 created_at)                                           -- só INSERT
```

- **`team_task_events` é a trilha de auditoria** das missões: só aceita inserção (trigger, como no
  `audit_log`), sem texto livre e sem nome. `actor_id` e `subject_id` são uuid soltos. Não se
  duplica no `audit_log`: a leitura é outra (a equipe vê a própria linha do tempo) e o evento
  precisa apontar para a tarefa. Gravado só pelas funções, na mesma transação da mudança.
- Eventos: `mission_created`, `mission_owner_changed`, `mission_due_changed`,
  `mission_completed`, `mission_cancelled` e os `task_*` das seções 3 e 5. `refusal_reason` existe
  só em `task_refused`, onde é obrigatório.
- Títulos e descrições são texto puro, com o aviso "não inclua dados pessoais".
- **Exclusão da conta:** `owner_id`, `assignee_id`, `assigned_by`, `created_by` e `approved_by`
  ficam nulos; os eventos ficam com o uuid solto.
- **"Baixar meus dados":** só o que é da própria pessoa: as tarefas em que é responsável (com título
  e descrição), as missões em que é responsável e os eventos em que é ator ou alvo, inclusive o
  motivo das suas recusas, sem ids de terceiros.

### 7. Acesso (RLS)

RLS em todas as tabelas. **Nenhum INSERT, UPDATE ou DELETE direto pela API:** só funções
`security definer` (padrão das equipes), que travam a linha, conferem a regra e gravam o evento.
Tudo exige quem chama ativo.

| Quem | Ver missões e tarefas | Criar, editar e fechar missão | Criar tarefa | Atribuir e reatribuir | Mudar prazo da tarefa | Recusar | Entregar | Aprovar | Devolver | Cancelar tarefa |
|---|---|---|---|---|---|---|---|---|---|---|
| Coordenação (monitor ou gestor, na equipe ou acima) | sim | sim | para qualquer membro | sim | sim | a que recebeu de outro | só a sua | menos a própria | menos a própria | sim |
| Líder | as da sua equipe | sim | para qualquer membro | sim | sim | a que recebeu de outro | só a sua | menos a própria | menos a própria | sim |
| Membro comum | as da sua equipe | não | **só para si** | não | só na que criou para si | a que recebeu de outro | só a sua | não | não | só a que criou para si |
| Ex-membro | só as em que segue como responsável (Entregues e Aprovadas) | não | não | não | não | não | não | não | não | não |
| Porta-voz, coordenador de casa, outra equipe, admin técnico | não | não | não | não | não | não | não | não | não | não |

- Iniciar, como entregar, é só do responsável. Tarefa aprovada não muda nem se cancela.
- **Eventos:** a tabela `team_task_events` só é lida direto pela coordenação e pelo líder (tudo da
  equipe) e por cada pessoa (os eventos em que é ator ou alvo). A tela usa
  `public.team_timeline(equipe, missão, antes, limite)`, paginada, que devolve também o nome cifrado
  de quem aparece. Ao membro comum não devolve alvo de terceiros nem o ator quando é o próprio alvo,
  e troca `task_refused` e `task_unassigned` alheios por "voltou para redistribuir"
  (`task_released`), sem ator, alvo nem motivo.
- **Nomes no quadro:** `public.team_roster(equipe)` devolve a quem vê o trabalho só o id, o nome
  cifrado e a marca de líder dos membros vigentes e de quem aparece nas tarefas e nas missões. Nome
  de membro já é visível a todo membro no perfil público (#305); a função não traz contato,
  habilidades nem região. O perfil público segue conforme #305.
- **Contato dos colegas (#29):** a tela da equipe lista os colegas (membros vigentes, menos quem olha,
  líder primeiro), só para quem é membro, com o link do perfil público. O contato não passa pela
  tela da equipe: no perfil, "ver contato" segue o ADR 0010 (`contact_access`/`view_contact`), ou
  seja, só o que o colega liberou para a equipe, enquanto os dois estão nela, com registro.
- Todo PR de permissão atualiza `supabase/tests/permissions_matrix.test.sql`, com os casos
  negativos: outra equipe, ex-líder, membro criando para outro, mudando prazo ou cancelando tarefa
  alheia, aprovar a própria, membro vendo recusa de outro, escrita direta.

### 8. Evidência para medalhas (M5)

- A evidência é o evento `task_approved`: sempre há quem aprovou, e não é quem fez. A tarefa que o
  membro criou para si também só vale depois dessa aprovação, e a regra da medalha pode
  distingui-la (`created_by` = responsável).
- Medalha automática **`team_mission_completed`** (ADR 0007 §3), distinta da `mission_completed`
  do catálogo: ao concluir a missão de equipe, para quem teve ao menos uma tarefa aprovada nela.
  É uma medalha nacional única (o perfil não revela a equipe), recebida uma vez por pessoa; quem conclui também a
  recebe se teve tarefa aprovada por outra pessoa.
  A medalha atesta "tarefa aprovada por outra pessoa", não mérito nem esforço verificado: quem aprova poderia
  conceder uma medalha manual do mesmo jeito, e quem aprovou fica em `team_task_events`.
- Ninguém concede medalha a si mesmo (ADR 0007). **Sem ranking nem contagem de tarefas por
  pessoa** em tela de outros (ADR 0006 §6).

## Alternativas consideradas

- **Usar `mission_runs` e `step_submissions` do ADR 0006:** obrigaria a criar um modelo de
  catálogo para cada frente de trabalho, com pontos e evidência que ninguém pediu, e não tem
  responsável nem prazo por item.
- **Quadro como entidade própria (colunas configuráveis, cartões):** seria um segundo estado para
  manter em dia com a tarefa, contra a decisão do gestor.
- **Líder como papel em `role_assignments`:** entraria em `app.my_scopes()` e abriria perfil e
  contato pelas funções de acesso. A marca no vínculo basta e acaba junto com ele.
- **Motivo de recusa em texto livre:** explicaria mais, mas exigiria cifra, retenção e termo, e
  poderia mostrar dado de saúde a um colega.
- **Eventos no `audit_log`:** misturaria a leitura da equipe com a trilha de acesso a dados
  pessoais.

## Consequências

- (+) A equipe vê quem faz o quê e até quando; a coordenação ganha histórico confiável para
  medalhas e para montar equipes.
- (+) Um estado só (a tarefa) para lista, quadro e linha do tempo.
- (−) Duas coisas chamadas "missão" no código e nos ADRs; os textos precisam ser claros.
- (−) O líder deixa de ser só um rótulo: nova dimensão na matriz de permissões.
- (−) Dado novo: o histórico de tarefas por pessoa, com o motivo de lista das recusas. Aceitar
  este ADR o aprova (R4); o termo de consentimento (#7) precisa citá-lo.
