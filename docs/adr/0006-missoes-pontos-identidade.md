# ADR 0006 — Missões, pontos e identidade das equipes

- **Status:** Aceito (definido pelo gestor do projeto em 2026-11-09; atualizado com as respostas do
  stakeholder no mesmo dia). Itens marcados com [?] ainda dependem dele.
- **Data:** 2026-11-09
- **Substitui:** o modelo de "tarefas/ações" (Kanban) do `MODELO_DADOS.md`.
- **Revisto em 2026-12-22** (no fim): o livro de pontos começa pelas atividades e pelos cursos.
- **Estendido pelo [ADR 0019](0019-missoes-e-tarefas-de-equipe.md):** o trabalho interno
  da equipe tem missões próprias, com tarefas e quadro. Este ADR vale para as missões do catálogo.

## Contexto

Uma **equipe** é um grupo de pessoas com identidade própria (nome, bandeira, logo) que
**discute, propõe e realiza ações na sua região**. A equipe cumpre **missões** e ganha pontos.
Exemplos de missão:

- doar sangue;
- limpar uma praça;
- pintar um muro;
- escrever um projeto de lei, com **mais pontos se protocolar**;
- discursar na câmara;
- entrar com um pedido na subprefeitura.

Tudo isso deve ser **gamificado e organizado**.

## Decisão

### 1. Glossário (vale para interface, issues e código)

| Termo | Código | Significado |
|---|---|---|
| Equipe | `unit` | Grupo com identidade (ADR 0005) |
| Missão | `mission` | Modelo no catálogo: "Escrever um projeto de lei" |
| Etapa | `mission_step` | Passo com pontos e tipo de evidência: "Redigir" (10), "Protocolar" (+30), "Discursar" (+20) |
| Missão em andamento | `mission_run` | Uma equipe assumiu uma missão |
| Entrega | `step_submission` | A equipe diz "fizemos esta etapa", com evidência |
| **Feito** | entrega `approved` | Entrega validada por monitor ou gestor |
| Pontos | `points_ledger` | Lançamentos imutáveis gerados pelos feitos |
| Badge | `badge` | Conquista: por missão concluída, por pontos ou manual |
| Proposta | `mission` com status `proposed` | A equipe propõe uma missão nova para a sua região |

### 2. Identidade da equipe

- Uma equipe é um grupo de alunos com um monitor. **Cada aluno está em uma equipe só** e pode
  ser **movido** de uma equipe para outra (gera um evento no audit_log).
- **Turma não é equipe** (#517): é o ano de entrada na Academia. Cada ano marcado em
  `src/modules/academy` (#397, #519) é uma turma, confirmada pela coordenação nacional.
- O **nome** da equipe é definido pelo monitor ou pela nacional [?]. A **identidade é criada
  pela própria equipe**: logo, bandeira (cores) e lema.
- `units`: `name`, `motto` (até 80 caracteres), `colors` (2 a 3 cores hex), `logo_path` e
  `logo_status` (`pending`, `approved`, `rejected`), `public_links` (redes sociais **da
  equipe**, até 5 URLs https) e `municipality_code` (a região).
- **Upload de logo, com regras:**
  - só PNG, JPEG ou WebP, até 512 KB;
  - **SVG é proibido**, porque pode carregar script;
  - bucket do Supabase Storage com tipo e tamanho restritos (cabe no plano gratuito);
  - o logo **só aparece depois de aprovado pelo monitor** (moderação).
- As redes sociais da equipe são da organização, não da pessoa: ficam em texto puro em
  `public_links`, e não confundem com as redes pessoais, que ficam cifradas em
  `profile_contacts`.

### 3. Missões e etapas

```
missions(id, title, description, category, scope_unit_id,      -- visível na unidade e abaixo
         status ('proposed','published','archived'),
         origin ('national','regional'),                        -- definida por quem cria
         mode ('individual','team'),                           -- cada um faz o seu, ou a equipe junta
         repeatable bool, cooldown_days int null, badge_id null,
         proposed_by_unit_id null, created_by, created_at)
mission_steps(id, mission_id, position, title, description, points int > 0,
              evidence_type ('none','link','protocol_number','text'),
              requires_previous bool)
mission_runs(id, mission_id, unit_id, profile_id null (missão individual), status ('active','completed','abandoned'),
             started_at, completed_at)
mission_run_members(run_id, profile_id)                          -- quem participou
step_submissions(id, run_id, step_id, submitted_by,
                 evidence_url null, evidence_text null (≤ 500),
                 status ('submitted','approved','rejected'),
                 reviewed_by, reviewed_at, review_note)
points_ledger(id, unit_id, profile_id null, submission_id, points, reason,
              created_by, created_at)                            -- só INSERT
```

- **Etapas dão pontos extras** pelo aprofundamento: escrever (10) → protocolar (+30) →
  discursar (+20). `requires_previous` impõe a ordem quando faz sentido.
- **Origem visível:** toda missão aparece marcada como **Nacional** (criada pela nacional) ou
  **Regional** (criada pelo monitor, só para o seu escopo). A origem é gravada por trigger a
  partir do papel de quem cria; não vem do formulário.
- **Individual ou em equipe:** na missão individual, cada aluno tem a sua execução e a sua
  entrega; na missão de equipe, há uma execução com os participantes declarados.
- **Evidência definida por quem cria:** para cada etapa, o criador escolhe se exige evidência
  e de que tipo (`none` significa sem evidência).
- **Repetição controlada:** `repeatable` + `cooldown_days`. Doação de sangue, por exemplo,
  pode ter intervalo mínimo entre uma vez e outra.

### 4. Pontos: livro-razão imutável

- Aprovar uma entrega chama **uma única função SQL** (`app.approve_submission`), que valida a
  permissão, muda o status e insere os lançamentos de pontos **na mesma transação**.
- Lançamentos **nunca são editados nem apagados**: a RLS e um trigger bloqueiam. Uma correção
  é um lançamento negativo com motivo.
- **Quem pontua:** há **pontuação de equipe e pontuação individual**. A equipe recebe os pontos
  da etapa; cada participante (ou o próprio aluno, na missão individual) recebe os pontos
  individuais.
- **Antifraude:**
  - ninguém valida entrega da qual participou (teste);
  - a mesma etapa não é aprovada duas vezes na mesma execução (constraint);
  - todo feito tem validador identificado;
  - os gestores veem um relatório de aprovações por monitor.

### 5. Propostas: discutir e propor na região

- **Quem define missões:** só a **nacional** ou o **monitor**. A equipe **sugere**.
- Membros da equipe criam uma **proposta de missão** (`status = 'proposed'`), com etapas e
  pontos sugeridos.
- O monitor ou gestor revisa, ajusta os pontos e **publica**: só para aquela equipe ou para
  todo o seu escopo, para outras equipes copiarem a boa ideia.
- **A discussão em si continua no grupo de WhatsApp da equipe.** A plataforma guarda a
  proposta e a decisão, não o bate-papo. Um chat interno (como as "salas" do protótipo original Vguedess/Complexo42)
  exige moderação, retenção e guarda de mensagens: fica fora do POC.

### 6. Placar

- **Placar de equipes** dentro do mesmo escopo (ex.: as equipes de SP, as equipes de uma
  região) e por período, para estimular a competição entre equipes.
- **Sem ranking público individual.** A pessoa vê os próprios pontos e badges; comparar
  pessoas gera pressão e incentivo à fraude.

### 7. Evidências e LGPD

- **Preferir evidência pública e verificável:** número de protocolo, link da sessão da
  câmara, notícia, publicação oficial. Isso não carrega dado pessoal novo.
- **Sem upload de fotos de missão.** Foto de ação na rua mostra terceiros. (A foto do **rosto da
  própria pessoa** é outra coisa: ver a revisão de 2026-11-28 no fim.)
- **Missões de saúde (ex.: doação de sangue):** o fato "fulano doou sangue" é **dado de
  saúde, portanto sensível** (LGPD art. 5º, II). **O monitor decide como
  comprovar** (ex.: autodeclaração validada), mas a plataforma **não aceita upload de
  comprovante**.
- O campo de evidência em texto exibe o aviso "não inclua dados de outras pessoas".

### 8. Badges

- **Quem cria badges:** a nacional (vale para todos) e o monitor (vale para o seu escopo).
- Tipos de regra: `mission_completed`, `points_threshold`, `manual`.
- **Badges podem ser revogados** (`revoked_at`, `revoked_reason`), por exemplo por fraude
  descoberta depois. Ideia do protótipo original Vguedess/Complexo42.

## Consequências

- (+) O "Trello" genérico vira um **catálogo de missões com etapas e pontos**: mais simples
  de usar, mais fácil de validar e naturalmente gamificado.
- (+) O livro-razão torna o placar auditável e à prova de "editar pontos na mão".
- (−) Mais tabelas e uma função crítica (`app.approve_submission`), que exige testes de
  permissão, idempotência e antifraude.
- (−) Upload de logo exige moderação pelo monitor e cuidado com o formato (sem SVG).

## Revisão de 2026-11-28: foto de rosto no perfil

Na reunião com o Cortez, a coordenação disse que muitas vezes sabe o nome e o telefone da pessoa,
mas não a reconhece. O Felipe decidiu que o perfil terá **uma miniatura do rosto guardada no
servidor**, para a pessoa ser reconhecida na vida real. Isso muda "foto de rosto fora da coleta".
Continuam sem upload as fotos de missão, de documento e de comprovante.

- **Miniatura, não original:** o servidor redimensiona para ~256 px, converte para WebP (~20 KB),
  **remove EXIF e metadados** e **descarta o original**; nada de arquivo bruto no disco.
- **Regras do Cortez:** foto **da própria pessoa, real, estilo 3x4**; **sem anime e sem imagem
  gerada por IA**. A coordenação confere conversando com a pessoa; **sem fluxo de moderação no código por ora**.
- **Quem vê:** só **membros logados**; nunca pública, nunca indexável. Cifrada como os outros dados
  pessoais do perfil.
- **Consentimento e exclusão:** a pessoa envia por ato próprio, com aviso do uso; troca ou remove
  quando quiser; some junto da conta (cascata) e entra em "Baixar meus dados". Detalhes em
  `docs/LGPD_E_SEGURANCA.md`.
- **Opcional** por ora (decisão do Felipe, 2026-11-28).
- **Implementação (#308):** como o servidor não roda o `storage` (ADR 0009), a miniatura (192 x 256 px) vai
  **cifrada no banco** (`profile_photos.photo_enc`) e só sai pela rota `/foto/<id>`, que exige sessão de
  membro ativo. O envio tem limite de tamanho, de pixels e de 10 por hora por pessoa. Ela fica **desligada
  por padrão** (`profile.photoEnabled` em `config/instance.ts`) até o termo v2 (#311) cobrir a foto e o
  jurídico confirmar a questão de dado biométrico; o Felipe liga junto com o termo.

## Revisão de 2026-12-22: livro de pontos ligado às atividades e aos cursos

As missões do catálogo (§3, #30) ainda não existem, mas os cursos precisam de pontos para o piloto. O livro (§4) nasce
agora, com a **resposta aprovada de atividade ou curso** (ADR 0021 e 0026) como primeira fonte. Quando a #30 chegar,
`app.approve_submission` lança no mesmo livro.

**O que dá pontos.** Curso obrigatório, curso optativo, atividade e, por decisão de 24/12, também a **tarefa de equipe**
(ADR 0019): ao ser aprovada, dá pontos a quem estava nela, com o valor escolhido por quem cria (padrão **0**). Esta
ainda não está no app.
O lançamento sai na mesma transação da aprovação, uma vez por resposta. Quem publica não ganha os
próprios pontos, mesmo aprovado por outra pessoa, como na medalha (ADR 0021 §9). O que foi aprovado antes não gera pontos.

**Quanto vale.** Quem publica escolhe **0, 5, 10, 20 ou 30**; o padrão é **10 no curso e 0 na atividade**.
O valor fica fixo depois da primeira resposta; até lá, a troca grava `activity_points_changed` em `activity_events`, com o
valor de antes e o de depois. O valor aparece no cartão de quem recebe.

**Medalha do curso optativo.** O líder escolhe uma medalha no curso. Se não escolher, sai uma medalha
nacional automática, **"Curso em outra casa"**, uma vez por pessoa.

> Valores, padrões e medalha confirmados pelo gestor em 24/12. No
> banco, os números moram só em `app.activity_point_options()` e `app.default_activity_points()`, e os textos da medalha, em
> `app.elective_badge_text()`; na tela, em `points` de `config/instance.ts` (um teste compara). Mudar vale dali em diante: a
> atividade publicada e o lançamento guardam o próprio valor.

**Para quem vai o crédito.** Os pontos são da pessoa e ficam creditados à **casa da atividade ou do curso**, não à da
pessoa. O lançamento grava na aprovação se o curso era optativo (`elective`), então trocar de casa depois não muda nada, e
o optativo não entra no desempenho da casa de origem (ADR 0026 §10).

**Quem vê.** A própria pessoa e o monitor ou gestor nomeado acima dela veem o extrato inteiro. O **líder de casa** vê só os
lançamentos creditados à casa dele, no território dele, de pessoa de qualquer casa; não vê o resto. Colega e porta-voz, não. Sem ranking individual (§6) e sem
total em destaque no perfil (ADR 0007 §3). As telas são "Meus pontos" (`/pontos`) e, a partir do perfil, `/pessoas/<id>/pontos`,
que responde 404 a quem não alcança nenhum lançamento.

**Correção.** O gestor da unidade do lançamento, ou acima dela, tira parte ou tudo com um lançamento negativo e um motivo de
lista (`error`, `fraud`, `duplicate`); nunca nos próprios pontos. O líder de casa não corrige. Fica no `audit_log`
(`points_adjusted`).

**Medalha por limite de pontos (§8).** Quem já cria medalhas define o limite, que conta o total da pessoa em todas as casas.
Uma correção posterior não tira a medalha: revogar é manual. Quem criou a medalha não a recebe, e quem já tinha passado do
limite quando ela nasceu a recebe no próximo lançamento.

**Quem vê a medalha e o limite.** A medalha por pontos aparece no perfil
como as demais, e a pessoa pode escondê-la. O limite pode ser lido por qualquer membro. Assim, quem vê a medalha sabe que a
pessoa chegou àquele total em algum momento; o total atual e o extrato continuam restritos a "Quem vê", acima.

**Exclusão da conta.** Os lançamentos ficam, sem dono.
