# ADR 0025 — Modelos de missão e subitens de tarefa

- **Status:** Aceito (2026-12-16). As decisões de produto (T1 a T10) são do gestor: T3 e T5 com resposta dele, as demais
  como recomendado.
- **Estende:** ADR 0019 (missões e tarefas de equipe) e ADR 0024 (dependências e cronograma). Issue #719.

## Contexto

Missões parecidas se repetem em equipes diferentes: uma campanha de doação de sangue tem sempre as mesmas tarefas, na
mesma ordem e com os mesmos lembretes. Hoje cada equipe monta tudo à mão. O gestor pediu:

- **modelos de missão**, reutilizáveis e sem pessoa nem data fixa;
- **subitens** (checklist) dentro de uma tarefa, como "Instagram, Facebook, WhatsApp" em "Divulgar nas redes";
- compartilhar o modelo por **esferas de coordenação**: nacional, estadual, regional, monitoria, casa, líder de equipe e
  a própria equipe.

## Decisão

### 1. Subitens

- Uma lista de até **20 subitens** por tarefa, cada um com título de 1 a 120 caracteres. O subitem não tem responsável
  nem prazo próprio.
- **Valem em qualquer tarefa (T1)**, venha ela de modelo ou não.
- **Quem marca (T2):** o responsável pela tarefa, o líder e a coordenação da equipe. Editam a lista os que podem mudar o
  prazo da tarefa (ADR 0019 §7).
- **Marcar conta (T3, gestor):** marcar e desmarcar gravam os eventos `task_item_done` e `task_item_undone` em
  `team_task_events`, com o subitem em `related_item_id`.
  - Os eventos aparecem na linha do tempo como os demais.
  - Contam no progresso da tarefa e da missão e nas estatísticas da própria pessoa.
  - Ficam prontos para servir de critério de medalha, como `task_approved` (ADR 0019 §8). **Nenhuma medalha nova**
    nesta entrega.
  - Sem contagem por pessoa na tela de outros (ADR 0006 §6).
- **Entregar com subitem aberto (T4):** a tela pede confirmação, mas não bloqueia. Há rede que a equipe não usa.
- Tarefa aprovada ou cancelada não muda mais os subitens.

### 2. Modelo de missão

- **Conteúdo:** título, descrição, tarefas, dependências e subitens. O modelo não guarda pessoa nem data fixa.
- **Datas relativas:** cada tarefa tem "dia +N" opcional, de início e de prazo (0 a 365, com início ≤ prazo).
  - O N conta a partir do começo da missão, em **dias corridos (T9)**, porque o sistema não tem calendário de feriados.
  - A tarefa sem prazo relativo recebe o prazo da missão.
- **Dependências:** as mesmas regras do ADR 0024 §1. Só dentro do mesmo modelo, sem ciclo e com no máximo 10
  anteriores por tarefa. A marca "Requer aprovação da entrega" também vai no modelo.
- **Estados:** `active` ou `archived`. O modelo arquivado não aparece para uso e não pode ser editado; as missões que já
  vieram dele não mudam.

### 3. Âncora e esferas

- **Âncora:** a unidade dentro da qual o modelo vale (`anchor_unit_id`).
  - Ela fica dentro do alcance de quem cria. Por padrão é a unidade do papel dessa pessoa.
  - Um modelo de um estado não vira missão em outro.
- **Esferas:** derivadas dos papéis que já existem, sem campo novo no perfil.

  | Esfera | Papel |
  |---|---|
  | `national` | `manager` na unidade raiz |
  | `state` | `manager` num estado |
  | `regional` | `manager` numa região |
  | `monitor` | `monitor` |
  | `house` | `house_coordinator` |
  | `team_lead` | vínculo de líder (`member_role = 'lead'`) numa equipe |
  | `team` | quem conduz uma equipe (`app.can_run_team`) |

- **"Só eu":** nenhuma esfera marcada. Só o dono vê e usa, e a coordenação de cima não vê esse modelo (T10): é rascunho
  pessoal.
- **Oferta na tela:** só as esferas da âncora para baixo. O gestor estadual não oferece o modelo ao nacional.
- **O líder de equipe também cria (T5, gestor),** só para a própria equipe:
  - a âncora é a equipe dele, e a única esfera possível é `team`;
  - ao deixar de ser líder, perde o modelo, como o resto do poder de líder (ADR 0019 §1);
  - o modelo continua lá, e a coordenação da equipe pode arquivá-lo.

### 4. Usar o modelo

- **Cópia em uma transação:** `create_team_mission_from_template` copia tarefas, dependências e subitens para uma missão
  nova.
- **O que quem cria escolhe:**
  - o título, o começo e o prazo da missão;
  - o responsável pela missão;
  - por tarefa, o responsável, ou ninguém (a tarefa vai para "Para redistribuir");
  - as datas de cada tarefa, que vêm preenchidas a partir do "dia +N" e podem ser mudadas.
- **É cópia (T6):** mudar o modelo depois não mexe nas missões já criadas. A missão guarda `template_id` só como
  histórico.
- **"Salvar esta missão como modelo" (T7):** faz o caminho inverso numa fatia final. Leva títulos, dependências,
  subitens e os dias relativos ao começo da missão, e nenhuma pessoa.

### 5. Dados

```
team_task_items(id, task_id, mission_id, unit_id, position, title (1 a 120), done_at null, done_by null,
                created_by null, created_at)
mission_templates(id, title (3 a 120), description null (≤ 1000), anchor_unit_id, owner_id null,
                  status ('active','archived'), created_at, updated_at)
mission_template_spheres(template_id, sphere)              -- as 7 esferas do §3
mission_template_tasks(id, template_id, position, title (3 a 120), description null (≤ 500), requires_approval,
                       start_offset_days null, due_offset_days null)
mission_template_dependencies(template_id, task_id, depends_on)
mission_template_items(id, template_task_id, position, title (1 a 120))
team_missions + template_id null
team_task_events + related_item_id null; eventos task_item_done e task_item_undone
```

- **`team_task_events_event_check`:** a migration que acrescenta `task_item_done` e `task_item_undone` parte da lista
  mais recente, com os eventos do #717 (`task_proposed`, `task_proposal_accepted`, `task_proposal_rejected`) e do
  #723 (`task_approval_required`, `task_approval_not_required`). Depois dos merges, conferir que nenhum evento sumiu.
- **Chaves estrangeiras compostas** prendem o subitem à tarefa, à missão e à equipe, e a dependência do modelo ao mesmo
  modelo, como no ADR 0024 §3.
- **Sem dado pessoal novo:** só títulos, com o aviso "não inclua dados pessoais", e ids.
- **Exclusão da conta:**
  - `done_by` e `created_by` viram nulo.
  - **Modelo "Só eu" é apagado** (decisão do gestor, LGPD). É rascunho pessoal e sem dono ficaria invisível para
    todos.
  - **Modelo compartilhado fica, sem o autor** (`owner_id` nulo). Continua valendo (T8), e um gestor acima da âncora o
    arquiva.

### 6. Acesso (RLS)

- **Uma fonte só para a regra (R15):** `app.can_use_mission_template(modelo)`. O modelo precisa estar ativo, e pode usar:
  - **pela esfera:** quem tem um papel ativo numa unidade com `path <@` o caminho da âncora (a âncora ou abaixo dela),
    de um tipo que corresponde a uma esfera marcada (§3). Por exemplo, `house` com `house_coordinator`, e `regional`
    com `manager` numa região.
    - **Não** se usa `app.has_scope_over`, que responde no sentido oposto (papel no caminho ou **acima** dele).
    - Um modelo ancorado num estado, com a esfera `house`, vale para o coordenador de casa numa região desse estado, e
      **não** para o gestor nacional, que está acima da âncora.
  - **pelo dono:** só enquanto ele ainda tem o poder de criar na âncora, ou seja, papel de coordenação com alcance
    sobre ela ou a liderança da equipe-âncora. Quem perde esse poder perde o modelo, para usar e para editar.
  - Para os outros, o modelo compartilhado continua valendo (T8), e a coordenação acima da âncora pode arquivá-lo.
- **Usar numa equipe** exige também `app.can_run_team(equipe)`, e a equipe precisa estar dentro da âncora.
- **Criar:**
  - a coordenação (`manager`, `monitor`, `house_coordinator`), com a âncora dentro do próprio alcance;
  - o líder de equipe, com a âncora na própria equipe e a esfera `team`.
- **Editar:** só o dono, e só enquanto ele tem poder na âncora (o mesmo ramo de `can_use_mission_template`).
- **Arquivar:** o dono ou um gestor acima da âncora (cobre o dono que saiu).
- **Leitura:** as tabelas filhas são lidas por junção com a função. `team_task_items` segue `app.can_see_team_work`.
- **Escrita:** nenhuma direta. Tudo passa por funções `security definer`, e a `permissions_matrix` ganha as linhas novas
  (R16).
- **pgTAP cobre:**
  - o alcance nos dois sentidos: a casa abaixo da âncora vê o modelo, e o nacional acima de um modelo estadual não vê;
  - o dono que perdeu o poder na âncora não usa nem edita, e os outros continuam usando o modelo compartilhado;
  - esfera fora da lista;
  - âncora fora do alcance;
  - equipe fora da âncora;
  - líder criando modelo para outra equipe ou com outra esfera;
  - modelo "Só eu" invisível para a coordenação de cima;
  - outra equipe lendo subitem;
  - escrita direta;
  - a cópia preservando dependências e subitens;
  - os eventos dos subitens.

### 7. Telas

- **Coordenação › Modelos de missão:** listas "Meus modelos" e "Disponíveis para mim", busca e "+ Novo modelo". O líder
  vê a mesma tela, só com a própria equipe.
- **Editor do modelo:**
  - título e descrição;
  - tarefas com "dia +N" de início e de prazo, "Depois de" e subitens;
  - "Quem pode usar": "Só eu" ou as esferas, dentro da âncora.
- **Nova missão:** "Em branco" ou "A partir de um modelo".
  - Com modelo, a tela mostra a tabela de tarefas (responsável e datas por linha) e uma prévia do cronograma.
  - No celular, cada tarefa vira um bloco com o responsável e as duas datas.
- **Tarefa:**
  - checklist com "2 de 5 subitens feitos", em texto e barra;
  - cada caixa é um formulário próprio, que funciona sem JavaScript;
  - o cartão do quadro, a lista e a barra do Gantt mostram "2/5".
- **Seed:** o modelo "Campanha de doação de sangue", nacional, para todas as esferas e sem dono, com 4 tarefas. Ele não
  aparece em "Meus modelos" de ninguém, e o gestor nacional pode arquivá-lo (T8).
  1. Escolher o local (dia +0 a +7).
  2. Levantar os pré-requisitos para doação (dia +0 a +5), com subitens.
  3. Preparar o material de divulgação (dia +8 a +14), depois de 1 e 2, com subitens.
  4. Divulgar nas redes (dia +15 a +28), depois de 3, com um subitem por rede.

## Alternativas consideradas

- **Missão viva ligada ao modelo,** atualizada quando o modelo muda: rejeitada (T6). Mudaria o trabalho em andamento
  sem a equipe pedir, e o histórico da missão deixaria de ser confiável.
- **Esfera como campo novo no perfil:** rejeitada. Duplicaria os papéis que já existem e poderia divergir deles.
- **Subitem como tarefa filha,** com responsável e prazo: rejeitada. Para isso já existem a tarefa e a dependência. O
  subitem é um lembrete leve, e a tarefa filha deixaria o quadro e o cronograma pesados.
- **Bloquear a entrega com subitem aberto:** rejeitada (T4). Obrigaria a marcar redes que a equipe não usa.
- **Dias úteis no "dia +N":** rejeitada (T9). Sem calendário de feriados, o resultado sairia errado em parte do país.

## Consequências

- **Fatias:**
  - subitens: banco e tela;
  - modelos: banco, `can_use_mission_template`, cópia, pgTAP e seed;
  - lista e editor de modelos;
  - nova missão a partir de um modelo;
  - "Salvar esta missão como modelo".
- **Docs de dados:** `docs/MODELO_DADOS.md` ganha as tabelas novas na fatia de banco de cada uma.
- **Medalhas:** os eventos dos subitens viram critério possível. Criar a medalha é outra decisão.
- **Responsabilidade da coordenação:** um modelo nacional sem dono fica a cargo da coordenação nacional, que pode
  arquivá-lo.
