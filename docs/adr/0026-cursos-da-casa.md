# ADR 0026 — Cursos da casa: abertura, link externo e obrigatoriedade

- **Status:** Aceito (2026-12-18). Decisões de produto da reunião de 16/12 com os líderes; alcance do curso aberto,
  janela do link e trilha de auditoria decididos pelo gestor na #740.
- **Estende:** ADR 0021 (atividades). Issue #740. A avaliação, a nota, a medalha e a presença são da #741.

## Contexto

O líder da casa monta cursos para os membros: vídeos, aulas online e encontros presenciais. Decisões da reunião:

- ao criar, o líder escolhe **"só para esta casa"** ou **aberto às demais**; para a casa de origem o curso é
  **sempre obrigatório**, e para as outras, optativo;
- o app **não hospeda o conteúdo**: o vídeo fica no YouTube (privado ou não listado), a aula online usa um link do
  Google Meet, e o presencial tem local e horário. O servidor não deve carregar vídeos;
- a pessoa marca o que cumpriu e o líder confirma ("pessoa marca, líder confirma");
- o curso fica em "Minha casa".

A atividade de casa (ADR 0021) já tem quase tudo: alvo na unidade do líder, público calculado na leitura, resposta por
pessoa, entregar e aprovar, encerrar, eventos, exportação e exclusão de conta.

## Decisão

### 1. Curso é uma atividade de casa coletiva, com uma tabela de detalhes 1:1

Não há entidade nova de curso nem tabela de respostas nova. O curso é uma linha de `activities` com `house_key`
preenchido e sem `assignee_id`. Os dados próprios do curso ficam em `activity_courses`, uma tabela 1:1:

- **sem leitura direta pela API**, porque o link da aula online só pode sair perto do horário (§5). RLS ligada,
  nenhuma política e `revoke all` explícito para `anon` e `authenticated`: só as funções `security definer` leem e
  escrevem;
- a atividade comum não muda. "É curso" é ter a linha em `activity_courses`.

Para a pessoa, "entregar" é "marcar como feito", e "aprovar" é "confirmar" (textos da `config/`). Os estados são os
do ADR 0021 §3. A recusa não se aplica, porque o curso é coletivo.

### 2. Tipos

| Tipo (`format`) | Obrigatório | Proibido |
|---|---|---|
| `video` | link (`url`) | local |
| `online` | link, início e fim | local |
| `in_person` | local (`place`), início e fim | link |

- O prazo (`due_on`) continua obrigatório: é até quando a pessoa pode marcar como feito. No online e no presencial ele
  não pode ser anterior ao dia do início. A regra fica num **gatilho** em `activities` e `activity_courses`, e não só
  em `create_course` e `update_course`, porque `set_activity_due` muda o prazo de qualquer atividade.
- O fim vem depois do início, e o curso dura no máximo 12 horas.
- Na aula online e no presencial, **marcar feito só depois do início**: a tela esconde o botão antes, e um gatilho em
  `activity_responses` recusa a resposta (`20261218200000`).
- O local é texto puro de 3 a 120 caracteres, com o aviso "não inclua endereço de pessoa": é o lugar do encontro,
  como a sede ou um auditório.

### 3. Abertura (`audience`)

| Valor | Quem recebe (membro ativo) | Hoje |
|---|---|---|
| `house` | quem é da casa de origem **e** tem vínculo na unidade do curso ou abaixo (igual à atividade de casa) | sim |
| `unit` | quem tem vínculo na unidade do curso ou abaixo, de qualquer casa: as demais casas da mesma incubadora regional | sim |
| `state` | quem tem vínculo no estado acima da unidade do curso | não |
| `national` | todos | não |

- O curso aberto é **obrigatório** só para quem é da casa de origem. Para os demais aparece como **optativo**, sem
  "atrasado". A leitura devolve `required`, calculado como o público: quem troca de casa passa a vê-lo como optativo.
- **`app.activity_reaches` ganha a abertura.** Hoje ela recebe só unidade, casa, responsável e pessoa, e com o curso
  aberto a casa de origem continua preenchida: sem a abertura, quem é de outra casa não veria o curso nem conseguiria
  marcar feito. Com `unit`, ela ignora a casa; com `state`, sobe ao estado acima da unidade; com `national`, alcança
  todos. A política de leitura de `activities` (`can_see_activity`) e os demais chamadores são **recriados a partir
  da última versão de cada um**: `lock_my_activity`, `my_activities`, o desempenho (`my_visible_activities`) e
  `team_member_activities`. Também são revistas as leituras que contam respostas (`activity_targets`,
  `managed_activities`, a fila de confirmação e a medalha).
- O campo já aceita `state` e `national`. Quais valores o líder pode escolher fica numa lista só, a função
  `app.course_audiences()`, espelhada em `config/` (um teste confere que as duas listas são iguais). A lista fica
  também no banco porque o banco não confia no navegador: ele precisa barrar quem chama a função direto.
- **Ampliar para `state` ou `national` pede revisão de privacidade antes**, e não é só trocar a lista. Quem confirma o
  feito (§6) vê o nome de quem marcou. Com `unit`, essas pessoas já são da regional do líder; com `state` ou
  `national`, o líder de uma casa passaria a ver nomes do estado ou do país inteiro. A revisão decide se isso vale ou se
  a confirmação passa a outro papel nesses casos. A tabela e os dados não mudam.
- **Desempenho:** o curso optativo **não** entra nos números da casa da pessoa, só nos da casa de origem. Pontos e
  medalha de quem o cumpre estão no §10.
- Reduzir o alcance ao editar (de `unit` para `house`) tira o curso de quem é de fora; quem já respondeu continua
  vendo a própria resposta, como na atividade que deixa de alcançar alguém (ADR 0021 §1).

### 4. Link

- Só `https://`, até 300 caracteres, sem espaço, e o host numa lista por tipo: vídeo `youtube.com`,
  `www.youtube.com`, `m.youtube.com` e `youtu.be`; online `meet.google.com`. A lista fica em `config/` e é conferida
  também no banco (`app.course_link_ok`), com um teste que compara as duas.
- O app **não abre, baixa nem processa** o link: não há prévia, miniatura nem `iframe`. A tela mostra o botão
  "Abrir no YouTube" ou "Entrar na aula", com `rel="noopener noreferrer"` e `target="_blank"`.

### 5. Quando o link aparece

- **Vídeo:** sempre, para quem o curso alcança.
- **Aula online:** só de **30 minutos antes do início até 15 minutos depois do fim**, para quem entra atrasado ou
  recarrega a página. Fora disso, a leitura devolve o link nulo e a tela
  mostra "O link aparece 30 minutos antes". A hora é a do banco, não a do navegador.
- **Presencial:** local, início e fim, sempre.
- Quem pode editar o curso (§6) vê o link sempre, para conferir.
- A janela vale em **toda** leitura que devolve o curso, por uma função só (`app.course_link_visible`), e não só na de
  "Minha casa".

### 6. Quem faz o quê

| Quem | Cria, edita, encerra e cancela | Confirma "feito" |
|---|---|---|
| Líder da casa de origem (papel `house_coordinator` na unidade e na casa do curso) | sim | sim, de qualquer pessoa, inclusive de outra casa no curso aberto |
| Gestor da Nacional | não | sim (como na atividade de casa, ADR 0021 §6) |
| Líder de outra casa, outra região, monitor, coordenador de equipe | não | não |

- Ninguém confirma a própria resposta.
- No curso aberto, a resposta de quem é de outra casa é confirmada pelo líder da casa **de origem do curso**, não pelo
  líder da casa da pessoa: quem conhece o curso é quem o montou.
- Funções novas: `public.create_course` e `public.update_course`, que travam a linha, conferem a regra, validam tipo,
  link e abertura e gravam o evento. Encerrar e cancelar usam as funções da atividade.

### 7. Auditoria

A trilha é `activity_events`, como no ADR 0021 §5, sem duplicar no `audit_log`. A criação grava
`activity_created`; a edição grava o evento novo `course_updated`, sem texto livre (a mudança de prazo continua sendo
`activity_due_changed`, e a de pontos, `activity_points_changed`). O CHECK de evento de `activity_events` é recriado a partir da última versão.

### 8. Dados

```
activity_courses(activity_id pk → activities on delete cascade,
                 format ('video','online','in_person'), audience ('house','unit','state','national'),
                 url null, place null, starts_at null, ends_at null, updated_at)
```

- **Nenhum dado pessoal novo.** O curso não guarda pessoa além do `created_by` da atividade; o "feito" de cada um é a
  resposta da atividade, que já está no `docs/MODELO_DADOS.md`.
- **Excluir a conta:** nada muda; o curso continua, com `created_by` nulo.
- **"Baixar meus dados":** nas atividades que a pessoa criou, os campos do curso; nas respostas, a marca "curso".

### 9. Telas

```
Minha casa                                Novo curso (líder da casa)
┌──────────────────────────────┐          ┌──────────────────────────────┐
│ Cursos da casa               │          │ Título [___________________] │
│ ┌──────────────────────────┐ │          │ Sobre  [___________________] │
│ │ Gestão de crise · Online │ │          │ Tipo (•) Vídeo ( ) Online    │
│ │ 20/01 19h–21h            │ │          │      ( ) Presencial          │
│ │ Obrigatório · A fazer    │ │          │ Link [https://youtu.be/…]    │
│ │ O link aparece 30 min    │ │          │ Prazo [__/__/____]           │
│ │ antes. [Marcar feito]    │ │          │ Para (•) só esta casa        │
│ └──────────────────────────┘ │          │      ( ) aberto às demais    │
│ Abertos de outras casas      │          │      casas da região         │
│ ┌──────────────────────────┐ │          │ Não inclua dados pessoais.   │
│ │ Panfletagem · Presencial │ │          │ [        Publicar         ]  │
│ │ Casa B · Optativo        │ │          └──────────────────────────────┘
│ └──────────────────────────┘ │
└──────────────────────────────┘
```

- Em "Minha casa": "Cursos da casa" (obrigatórios, com o estado de cada um) e "Abertos de outras casas" (optativos,
  com o nome da casa de origem). O líder vê "Novo curso" e, em cada curso, "Editar" e a lista de quem marcou feito.
- Em "Minhas tarefas", o curso entra na lista única com a origem "Curso", e o optativo com "Curso aberto".
- O tipo vem em texto, não só em ícone. O horário mostra o fuso de Brasília, como o resto do app.

### 10. Pontos e medalha de quem cumpre o curso optativo

Decisão do gestor (#740): quem cumpre um curso **optativo** de outra casa ganha **pontos no perfil geral** e uma
**medalha**.

- O momento é a **confirmação** do feito (`response_approved`), como no resto da atividade.
- Os pontos são **creditados à casa do curso** (`activities.house_key`), e não à casa da pessoa. Por isso o optativo
  continua fora do desempenho da casa da pessoa (§3).
- O lançamento sai no livro de pontos (`points_ledger`, ADR 0006, revisão de 2026-12-22), com a marca `elective` gravada na
  confirmação. O curso obrigatório também dá pontos. Valores e medalha automática são provisórios (mesma revisão).
- A medalha usa o gancho que a atividade já tem: `activities.badge_id` e o gatilho que a concede na confirmação
  (ADR 0021 §9). A escolha da medalha no formulário do curso, e a regra de "mínimo cumprido e nota", são da #741.

### 11. O curso aberto em Novidades (#746)

- O curso aberto aparece na área de novidades da tela inicial (ADR 0022) de quem ele alcança e não é da casa de origem.
  É um item **derivado** de `house_courses`, sem linha em `news`: editar o curso muda o aviso, e cancelar ou encerrar o tira.
- Mostra título, casa, tipo, data (ou o prazo, no vídeo), local e quanto vale (pontos e medalha), e leva ao curso em
  "Minha casa". **Nunca mostra o link**.
- Some quando a pessoa responde, quando o encontro ou a aula termina ou, no vídeo, quando o prazo passa. Não tem "Marcar
  como lida", como os outros derivados.
- Até 3 cursos, os que acontecem antes primeiro; o resto fica em "Ver mais cursos".

## Alternativas consideradas

- **Tabela própria de cursos, com respostas próprias:** duplicaria respostas, eventos, aprovação, exportação e
  exclusão, que a atividade já tem.
- **Colunas do curso em `activities`:** mais simples, mas a RLS de `activities` libera a linha inteira a quem o curso
  alcança, e o link da aula online vazaria antes da hora.
- **Abertura como booleano ("só a casa" ou "aberto"):** ampliar para o estado ou a Nacional exigiria mudar a tabela.
- **Guardar o vídeo no servidor:** descartado na reunião (peso e custo).

## Entrega em partes

1. Este ADR.
2. Banco: `activity_courses`, `create_course` e `update_course`, abertura em `activity_reaches`, `required` e link
   na janela na leitura, confirmação pelo líder da casa de origem, eventos, exportação, pgTAP e matriz.
3. Telas de "Minha casa", do líder e de "Minhas tarefas", com E2E.

Depois, a #741 (avaliação curta, nota, medalha e presença no presencial) e a #746 (§11).

## Consequências

- (+) O curso herda respostas, aprovação, encerramento, auditoria e dados pessoais da atividade, sem tabela de
  respostas nova.
- (+) Ampliar o alcance do curso aberto não muda tabela nem dado, mas pede revisão de privacidade antes (§3).
- (−) Ler um curso junta duas tabelas, e a leitura das atividades passa a ter casos por abertura.
- (−) O link da aula online depende da hora do banco: quem abre a tela antes precisa recarregar perto do horário.
