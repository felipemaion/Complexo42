# ADR 0024 — Dependências entre tarefas e cronograma da missão

- **Status:** Aceito (2026-12-16). As decisões de produto (P1 a P6) são do gestor: P3 a P6 como recomendado; P1 com a
  marca "Requer aprovação da entrega", pedida por ele.
- **Estende:** ADR 0019 (missões e tarefas de equipe). Issue #719.

## Contexto

O gestor pediu três coisas para as tarefas das missões:

- uma tarefa poder depender de outra ("B só começa quando A terminar");
- um cronograma (Gantt) da missão, com barras, setas de dependência, o dia de hoje e as atrasadas em destaque;
- uma visualização que aproveite a tela de cada aparelho.

Hoje a tarefa tem só prazo (`due_on`): não tem início nem ligação com outra tarefa.

## Decisão

### 1. Dependência

- Um tipo só: **terminar → começar**, sem folga nem outros tipos.
- **Só dentro da mesma missão**, e portanto da mesma equipe (P6). A chave estrangeira composta
  `(task_id, mission_id)` garante isso, sem depender só da função.
- **Sem ciclo:** a função que liga trava a linha da missão, o que serializa quem liga tarefas ao mesmo tempo, e recusa
  a ligação se a anterior já alcança a seguinte. No máximo **10 anteriores** por tarefa.
- A seguinte precisa estar em A fazer e a anterior não pode estar cancelada. Tarefa aprovada não ganha nem perde
  ligação.
- **Tarefa proposta** (`proposed`, #717) não entra em ligação, nem como seguinte nem como anterior, e fica fora do
  cronograma: ainda não tem prazo, e o colega nem a vê. Ao ser aceita, vira A fazer e pode ser ligada.
- **"Terminou" (P1, gestor):** a entrega basta. Ao criar a tarefa, quem cria pode marcar **"Requer aprovação da
  entrega"**; marcada, as seguintes esperam a **aprovação**. A marca (`requires_approval`) vale só para as dependências:
  toda entrega continua passando pela aprovação do ADR 0019. A regra mora num lugar só em cada camada:
  - no banco, `app.team_task_is_finished(status, requires_approval)`;
  - na tela, a função `isFinished` do domínio.
- **Esperar é obrigatório (P2, gestor):** com dependência, não dá para começar antes. `start_team_task` recusa iniciar enquanto alguma anterior não terminou e diz qual.
  A chave fica numa função só, `app.team_task_must_wait()`: trocar o retorno por `false` transforma a espera em aviso.
  Quem conduz a equipe desfaz a ligação se for preciso.
- **Anterior cancelada:** a ligação fica guardada, mas deixa de contar.
- **Anterior devolvida** (Entregue → Fazendo): volta a segurar só quem ainda não começou.
- **Atraso não muda data nenhuma (P4).** A tela marca a seguinte como **"prazo em risco"** quando a anterior está
  vencida ou vence no dia em que a seguinte começa, ou depois.
  Conta como vencida também a anterior **entregue com a marca** que ainda espera a aprovação depois do prazo: ela segura
  a seguinte, então a põe em risco.
- **Quem liga e desliga (P5):**
  - a coordenação ou o líder, em qualquer tarefa da missão;
  - o membro comum, só entre duas tarefas que ele criou para si (a mesma regra de mudar o prazo, ADR 0019 §7).

### 2. Início da tarefa

- Campo opcional **"Começa em"** (`starts_on`), com a regra `starts_on ≤ due_on` (P3).
- Se ficar vazio, a tela calcula o início:
  1. o dia seguinte ao maior prazo das anteriores;
  2. sem anteriores, o dia da criação;
  3. nunca depois do próprio prazo.
- O valor calculado não é gravado.
- "Requer aprovação da entrega" é escolhido ao criar a tarefa (`create_team_task` ganha o parâmetro, com padrão "não").
  **Decisão do gestor:** a marca pode ser mudada depois por quem pode editar a tarefa (coordenação e líder; o membro, só
  nas que criou para si), e só enquanto a tarefa não foi entregue (`set_team_task_requires_approval`). Cada mudança é
  um evento (`task_approval_required` ou `task_approval_not_required`), porque muda quando as seguintes podem começar.
- Mudar o início não gera evento: é planejamento; o compromisso combinado continua sendo o prazo.

### 3. Dados

```
team_task_dependencies(task_id, depends_on, mission_id, unit_id, created_by null, created_at)
  pk (task_id, depends_on); check task_id <> depends_on
  fk (task_id, mission_id) e (depends_on, mission_id) → team_tasks (id, mission_id)
team_tasks + starts_on date null + requires_approval boolean (padrão: não)
team_task_events + related_task_id uuid null; eventos task_dependency_added, task_dependency_removed,
                   task_approval_required e task_approval_not_required
```

- Sem dado pessoal novo: só ids e datas.
- Exclusão da conta: `created_by` fica nulo, como nas outras tabelas da missão.
- Os eventos entram na linha do tempo como os demais. O "Baixar meus dados" já cobre os eventos em que a pessoa é atora.

### 4. Acesso (RLS)

- **Leitura:** `app.can_see_team_work(unit_id)`. O ex-membro não vê, como no resto da missão.
- **Escrita:** nenhuma direta. Só `public.add_team_task_dependency`, `public.remove_team_task_dependency`,
  `public.set_team_task_start` e `public.set_team_task_requires_approval`, em
  `security definer`, que conferem a regra e gravam o evento na mesma transação.
- **Matriz de permissões, casos negativos:**
  - outra equipe lendo ou ligando;
  - membro ligando tarefa alheia;
  - ligação que cruza missões;
  - ciclo;
  - escrita direta;
  - iniciar enquanto espera.

### 5. Telas

- **Missão:** abas **Quadro | Lista | Cronograma** (links, funcionam sem JavaScript). Resumo com "N de M tarefas aprovadas",
  atrasadas, esperando e sem responsável. Filtros por pessoa e por situação.
- **Cronograma a partir de 768 px:** Gantt em HTML e SVG, sem biblioteca.
  - A coluna de nomes fica fixa e só a área do gráfico rola para o lado.
  - As barras são links, com nome acessível que diz a situação e as datas.
  - As setas ficam num SVG decorativo; a mesma informação aparece em texto.
  - Linha de hoje e linha do prazo da missão.
  - Atrasada e "esperando outra" levam padrão de desenho e palavra, nunca só cor.
- **Cronograma no celular:** linha do tempo vertical, nunca um Gantt com rolagem lateral, porque em 390 px as barras
  ficariam ilegíveis e a rolagem seria nos dois sentidos.
  - Uma linha só, por prazo, com a data à esquerda. A marca de hoje e o prazo da missão ficam no lugar deles.
  - Cada tarefa traz uma frase no lugar da barra ("Fazendo, atrasada há 2 dias", "Só começa depois de: …") e os
    movimentos do quadro; "Em risco" vem com o motivo, dito uma vez só: na espera, ao
    lado do nome da anterior ("Reservar o espaço (espera aprovação)"). "Libera:" fica na Lista.
  - As aprovadas com prazo antes de hoje ficam recolhidas no começo, para "Hoje" não descer. Só a tarefa que pede ação
    logo (atrasada, vence em até 2 dias ou espera aprovação) tem o botão em destaque.
  - É também a alternativa do Gantt para leitor de tela.
- **Missões em "Minhas tarefas":** as missões abertas das equipes da pessoa ficam ao lado da agenda (no celular, em cima, em uma
  fila baixa com nome e andamento, para a primeira tarefa aparecer sem rolar),
  com o andamento, o filtro por missão (`?missao=`) e o botão "Ver no cronograma". Contam as tarefas da equipe, sem número por
  pessoa.
- **"Coordeno":** a mesma agenda por prazo, com as tarefas em aberto de todas as equipes. As entregas que a pessoa
  pode aprovar vêm primeiro, com Aprovar e Devolver no cartão. A tela mostra 20 tarefas; no fim da lista, diz
  quantas são e "Ver mais tarefas" traz outras 20 (`?ver=`), que continuam na tela depois de uma ação. A contagem de cada
  faixa é a inteira. Até 10 equipes ficam ao lado (embaixo, no celular), com o caminho para a lista inteira.
- **Contadores que filtram (`?so=`):** no topo de "Minhas", atrasadas e para hoje; em "Coordeno", também para aprovar e sem
  responsável. São links: um toque mostra só aquelas, e a ação volta com o filtro. A contagem é da lista inteira, ou da
  missão escolhida, e não só do que cabe na tela. O contador zerado não aparece.
- **Painel da tarefa (`?tarefa=`):** em "Minhas" e "Coordeno", o título abre a tarefa ao lado da lista, com situação, prazo,
  responsável, subitens, dependências e, para quem conduz, os ajustes. No celular, a tarefa é a tela e "Voltar para a
  lista" leva ao cartão. A ação volta com ela aberta. A leitura e as regras são as da tela da equipe.
- **"+ Nova tarefa" em "Coordeno" (`?nova=`):** quem conduz escolhe a missão e cria no mesmo painel, com o formulário da
  tela da equipe. São dois passos porque os responsáveis possíveis dependem da equipe da missão. A tarefa criada abre no
  painel.
- **"Cronograma" na aba Tarefas:** todas as missões abertas da pessoa (das equipes dela e das que coordena) no mesmo eixo,
  por prazo. A primeira desta semana em diante vem aberta; as outras abrem com um toque.
  - No computador, as barras cabem na largura, sem rolar para o lado: o eixo vai de 4 semanas atrás a 12 semanas à
    frente, e a barra que passa disso termina reta. A data está sempre no texto.
  - No celular, cada missão mostra a barra de andamento e abre a mesma linha do tempo com pontos do cronograma dela. O texto é o mesmo nos dois e serve ao leitor de tela.
  - As setas ficam só no cronograma da missão; aqui, "Só começa depois de: …" diz a espera.
  - Com mais de 20 missões, a lista começa na semana atual, e "Ver mais missões" traz 20 por vez (`?ver=`). As de prazo
    anterior ainda abertas são contadas e aparecem com um toque, da mais recente para trás (`?antigas=`).
- **Cálculos em funções puras do módulo** (`schedule.ts`, `gantt-layout.ts`, `missions-schedule.ts`): início, espera, risco, ordem das linhas
  (a anterior antes da seguinte) e posições.

## Alternativas consideradas

- **Biblioteca de Gantt:** peso, estilo próprio e acessibilidade que não controlamos, para um gráfico que é uma grade
  com barras.
- **Gantt com rolagem lateral no celular:** a visão geral não cabe em 390 px; no celular a pergunta é "o que vem agora
  e o que está travado".
- **Empurrar os prazos das seguintes quando a anterior atrasa:** mudaria um prazo combinado com outra pessoa sem ela
  saber, e geraria eventos que ninguém pediu.
- **Início obrigatório:** daria trabalho a mais em toda tarefa, para um dado que o cálculo já aproxima.
- **Dependência entre missões:** fora do pedido; complicaria a RLS e o cronograma.

## Consequências

- (+) A equipe vê a ordem do trabalho e o que está travado; quem coordena vê o risco antes do prazo vencer.
- (+) As regras de "terminou" e de "esperar" mudam num lugar só em cada camada.
- (−) Mais uma tabela e duas funções na matriz de permissões.
- (−) O início calculado é estimativa: muda quando o prazo da anterior muda.
