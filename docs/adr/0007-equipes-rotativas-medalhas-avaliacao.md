# ADR 0007 — Equipes rotativas, porta-vozes, medalhas e avaliação reservada

- **Status:** Proposto (definições da reunião de kickoff de 2026-11-09; detalhes marcados
  [?] dependem do stakeholder)
- **Data:** 2026-11-10
- **Atualizado pelo ADR 0008:** hierarquia (casas e equipes por região), um vínculo aberto
  por eixo e avaliação dupla.
- **Emenda (#526, 2026-12-11):** não há ciclo. O porta-voz é da equipe até ser trocado ou sair, e
  é da casa que cumpre o papel (ADR 0011, item 7). Onde este texto fala em "ciclo", leia "o período
  do porta-voz" (`granted_at` a `revoked_at`).
- **Emenda (#607, 2026-12-12):** a incubadora passa a ter **ciclos** (ADR 0016, itens 7 a 11), abertos e
  fechados pela coordenação nacional; a troca de equipe acontece na janela de cada ciclo, por pedido do
  membro ou pela coordenação. Esses ciclos são da incubadora, não da equipe nem do porta-voz: as equipes
  continuam **sem duração própria** (fechar um ciclo não encerra equipe), e o porta-voz continua sem ciclo
  (emenda da #526).

## Contexto

Na reunião de kickoff, o stakeholder explicou o uso esperado depois da Academia:

- Os ex-alunos formam **equipes** que apoiam **porta-vozes** em formação (produção de
  conteúdo, edição de vídeo, roteiro, memes, eventos etc.).
- **A equipe é da organização, não do porta-voz.** O membro **roda** entre porta-vozes
  (ciclos de 3 a 5 meses [?]). Enquanto está num ciclo, fica com aquele porta-voz. O
  objetivo é evitar vínculo pessoal forte: se um porta-voz sair, a equipe não sai junto.
- Cada município tem **coordenadores**, que podem nomear coordenadores por área (eventos,
  edição de vídeo, memes…). Um **condutor regional** coordena os coordenadores.
- O porta-voz pede o trabalho; o **coordenador da equipe** decide como executar; as
  diretrizes vêm da coordenação.
- Para escolher quem vai para cada equipe, a coordenação precisa ver o **histórico** da
  pessoa: com quem trabalhou, o que fez, que medalhas tem.
- **Medalhas são registro de feitos, não corrida.** Não pode haver ranking que faça quem
  chega depois desistir ("nunca vou alcançar o primeiro"). Uma medalha rara vale tanto
  quanto cinquenta comuns.

## Decisão

### 1. Papéis (complementa o ADR 0002 e o ADR 0005)

| Papel | Escopo | Pode |
|---|---|---|
| **Coordenador** (`monitor` na unidade) | a(s) equipe(s) que coordena | O mesmo que o monitor: ver membros, criar missões, validar, conceder medalhas, **avaliar** |
| **Porta-voz** (`spokesperson`, novo) | a equipe que o apoia no ciclo atual | Ver nome, habilidades, portfólio e medalhas dos membros; conceder a **sua** medalha; **avaliar** quem trabalhou com ele. Não vê contato (ADR 0010) |
| **Gestor** (`manager`) | sua unidade e as de baixo | Montar e mudar equipes; ver avaliações **só por pedido auditado** (§4) |

### 2. Equipes rotativas e histórico

- Uma pessoa está em **uma equipe por vez** (ADR 0006 §2).
- `unit_members` ganha `left_at` e `left_reason`. Mover alguém **encerra** o vínculo
  anterior em vez de apagá-lo. O conjunto de vínculos encerrados é o **histórico** da pessoa
  ("trabalhou na equipe de X de março a julho").
- A equipe registra o seu porta-voz (`role_assignments` com `role = 'spokesperson'`,
  `granted_at`/`revoked_at`), um por vez, sem duração fixa (emenda #526).

### 3. Medalhas

O termo na interface é **medalha**; no código continua `badge`.

| Tipo (`rule_type`) | Quem cria | Exemplo |
|---|---|---|
| `manual` | nacional ou coordenador | "Melhor roteiro do mês" |
| `event` | quem organiza o evento | "Participou da arrecadação de agasalhos de 2027" |
| `worked_with` | **cada porta-voz tem a sua**, criada automaticamente | "Trabalhou com Fulano" — concedida ao fim de um ciclo |
| `milestone` | nacional ou coordenador | "Primeiro corte com 10 mil visualizações". Pode levar o **nome de quem conquistou primeiro** e contar a história; depois, todos que atingirem o marco ganham a mesma |
| `attendance` | automática | Presença em todas as reuniões do período |
| `mission_completed` / `points_threshold` | automática | ADR 0006 §8 (missão do catálogo) |
| `team_mission_completed` | automática | Tarefa aprovada numa missão de equipe concluída (ADR 0019 §8) |

- **Ninguém cria medalha para si** nem concede medalha a si mesmo (teste obrigatório).
- **Medalhas são visíveis**; o **nível da avaliação** associada não é (§4).
- Novas medalhas podem surgir a qualquer momento. Não é preciso prever todas antes.
- **Sem ranking individual** (reforça o ADR 0006 §6). O perfil mostra medalhas como
  coleção, sem total de pontos em destaque.

### 4. Avaliação reservada

Ao fim de um ciclo, o porta-voz e o coordenador podem **avaliar** quem trabalhou com eles:

- `member_evaluations`: `id`, `profile_id`, `evaluator_id`, `unit_id`, `cycle_ends_on`,
  `grade_enc` (bronze, prata ou ouro, **cifrado**, ADR 0003), `note_enc` null (≤ 500
  caracteres, cifrado), `created_at`. **Só INSERT**: avaliação não se edita.
- **Quem lê** (decisões de 12 e 16/12, #72):
  - quem avaliou vê **a nota que deu** (opção da instância, ligada);
  - a coordenação estadual e a nacional veem a nota, sem pedir motivo, e cada leitura gera
    `evaluation_viewed` no `audit_log`;
  - **ninguém mais**: nem o avaliado, nem o coordenador regional, nem outros coordenadores.
- Não há média pública nem "estrelinhas". Uma avaliação pública tende a não ser honesta e
  gera disputa interna.
- **[jurídico]** A LGPD garante ao titular o **acesso aos próprios dados** (art. 18, II).
  Esconder a avaliação da própria pessoa precisa de validação jurídica antes de ir para
  produção. Até lá, a funcionalidade fica atrás de configuração da instância, desligada.

### 5. Portfólio por links (sem armazenamento)

- A pessoa adiciona **até 3 itens** de portfólio: o link de algo que ela fez (vídeo, corte,
  arte, texto), com título curto. É **autodeclarado**, diferente da medalha, que é
  concedida por outra pessoa. Para trocar, apaga e adiciona de novo.
- **A plataforma não guarda arquivos.** A pessoa publica em outro lugar e cola o link
  (`https://`; sem usuário, senha, porta nem IP, a mesma regra das redes sociais).
- **Prévia só do YouTube** (`EMBED_ORIGINS`: `https://www.youtube-nocookie.com`). Do link colado
  sai só o **id do vídeo** (11 caracteres, conferidos); o endereço do `iframe` é montado pelo app
  com a origem da lista mais esse id, **nunca** com o texto colado. O `iframe` tem `sandbox`
  (`allow-scripts allow-same-origin allow-presentation`, sem popup nem navegação do topo) e a CSP
  restringe `frame-src`. Instagram, TikTok e qualquer outro aparecem como link comum
  (`rel="noopener noreferrer"`); entrar na lista pede decisão e teste.
- **Clique para carregar** (LGPD, minimização): até a pessoa clicar em "Carregar prévia do YouTube",
  a tela mostra só um espaço reservado e **nenhum pedido vai ao Google** (sem `iframe`, miniatura
  ou pré-conexão). A escolha não é guardada: cada visita começa sem carregar.
- Link colado sem `https://` ganha o prefixo antes da validação; outro esquema é recusado.
- **Quem vê:** quem já vê o perfil pelo escopo (`app.can_view_profile`: a própria pessoa,
  monitor e gestor do escopo, porta-voz da equipe e líder de casa), a mesma regra das
  habilidades. Aparece em `/pessoas/[id]`. **A pessoa pode abrir a mais gente** (#305, §5.1).
- `portfolio_items`: `id`, `profile_id`, `url_enc` (cifrado: o link pode identificar a
  pessoa), `kind` (`video`, `image`, `text`, `other`), `title` (≤ 80), `position` (1 a 3).

### 5.1. Quem vê as habilidades e o portfólio (#305)

O nome e as medalhas aparecem a todo membro ativo. Para as **habilidades** e o **portfólio**, a pessoa escolhe, em
"Quem vê meu perfil", um público para cada um:

| Escolha | Quem vê |
|---|---|
| `none` (padrão) | Quem já vê pelo escopo (`app.can_view_profile`) |
| `team_house` | Mais quem é da mesma equipe ou da mesma casa, com a **mesma regra do contato** (ADR 0010) |
| `members` | Mais todo membro ativo |

- **A escolha só amplia.** Quem vê pelo escopo continua vendo, e sem escolha nada muda.
- **A RLS das tabelas não muda.** Abri-la deixaria qualquer membro listar pela API as habilidades de todos que escolheram
  `members`. A leitura ampliada passa por `profile_skills_of` e `profile_portfolio_of`, que respondem sobre **uma pessoa por
  vez**, com zero linhas iguais para "não tem", "não existe" e "sem permissão".
- **Formação e atividade profissional ficam de fora.** A finalidade registrada delas é o uso pela coordenação; abrir pede
  revisão do termo.

### 6. Fora do POC

- **Testes de personalidade** (Big Five, MBTI): exigem licença e devolutiva profissional.
  A triagem continua humana: a pessoa diz o que quer fazer, e a coordenação conversa e
  observa. O questionário das casas (ADR 0014) veio depois e só sugere uma casa; a origem, a
  licença e a base do instrumento estão em aberto na #394.
- **Formação de porta-vozes** (níveis, metas de seguidores, criação de redes): é outro
  módulo, para depois do piloto.
- **Importar bases existentes:** cada pessoa se cadastra do zero.

## Consequências

- (+) O histórico de equipes e as medalhas viram um **currículo interno**, que permite
  indicar alguém qualificado quando houver demanda.
- (+) A rotação e a avaliação reservada reduzem o vínculo pessoal e a disputa interna.
- (−) A avaliação é o dado mais delicado do sistema: cifrada, com leitura só por pedido
  auditado e dependente de parecer jurídico.
- (−) Novo papel (`spokesperson`) e novos tipos de medalha ampliam a matriz de testes de
  permissão (`supabase/tests/permissions_matrix.test.sql`).
