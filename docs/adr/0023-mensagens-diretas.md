# ADR 0023 — Mensagens diretas entre membros

- **Status:** Aceito (2026-12-12).
- **Relaciona:** ADR 0003 (cifra), ADR 0008 (acesso), ADR 0010 (contato), ADR 0022 (avisos), #120 (chat de
  equipe), #591 e #637 (contadores), #604 (relatos).

## Contexto

Hoje uma pessoa só fala com outra fora da plataforma, e só se tiver o contato (ADR 0010). O gestor pediu mensagens
diretas, com estas decisões:

- só texto, com caixa de entrada, lida e não lida, e "lida" para quem enviou;
- qualquer membro ativo escreve para qualquer membro ativo, e o acha por **busca pelo nome** (o que ela mostra e o
  efeito do bloqueio estão no §2);
- apagamento automático depois de um prazo;
- na primeira versão: bloquear pessoa (em silêncio), com a opção **bloquear e denunciar**, denunciar mensagem e limite
  de envio;
- a coordenação pode abrir a conversa de uma mensagem **denunciada**, com motivo e registro, e nunca navegar livremente;
- quem enviou apaga para os dois numa janela curta (o texto sai das duas caixas na hora e fica 7 dias escondido, só
  para denúncia); depois, cada um apaga só da própria caixa;
- quem exclui a conta não apaga o que mandou: as mensagens ficam na caixa do outro, de "Conta excluída".

### Relação com o que já existe

- **ADR 0010 não muda.** A mensagem e a busca não mostram WhatsApp, redes nem e-mail, e não liberam nada disso. O
  pedido de contato (#534) continua. A diferença: escrever não pede autorização prévia; o controle de quem recebe é o
  bloqueio.
- **#120 (chat de equipe) continua aberta e fora deste ADR.** Lá são grupo, moderação pelo coordenador e guarda
  enquanto a equipe existir; aqui são duas pessoas, sem moderador e com prazo. As tabelas de conversa e de
  participante servem de base, mas o grupo vai precisar de leitura por pessoa (aqui é uma coluna na mensagem) e de
  regra própria de guarda, decididas no ADR dele.

## Decisão

### 1. Tabelas

Todas com RLS. Nenhuma grava pela API: só funções `security definer`.

| Tabela | Colunas | Quem lê (RLS) |
|---|---|---|
| `conversations` | `id`, `started_by` (nulo se a conta sumiu), `created_at` | quem tem linha em `conversation_participants` |
| `conversation_participants` | `conversation_id`, `profile_id`, `peer_id` (nulo se a conta do outro sumiu), `last_message_at` | só a própria linha: é o item da caixa de entrada de cada um |
| `messages` | `id`, `conversation_id`, `sender_id` (nulo se a conta sumiu), `body_enc` (nulo depois de apagada), `created_at`, `read_at`, `erased_at` | participante, menos o que está em `message_hidden` dele e o vencido |
| `message_retained` | `message_id`, `body_enc`, `retained_at` | ninguém direto; só a abertura de conversa denunciada |
| `message_hidden` | `message_id`, `profile_id`, `reason` (`deleted` ou `blocked`) | só o dono |
| `message_blocks` | `blocker_id`, `blocked_id`, `created_at` | só quem bloqueou |
| `message_reports` | `id`, `conversation_id`, `message_id` (nulo na denúncia da conversa), `reason`, `reporter_id`, `reported_id`, `problem_report_id`, `status`, `created_at`, `resolved_at`, `resolved_by` | ninguém direto |

- Uma conversa por par de pessoas, garantida pela função de envio, com trava por par.
- O que é de um lado (apagado, escondido por bloqueio) fica em linha **do próprio dono**. A linha que o outro lê não
  carrega nada que revele bloqueio ou apagamento.

**Funções:** `message_recipients`, `send_message`, `mark_conversation_read(conversa, até)`, `delete_message_for_me`,
`delete_conversation_for_me`, `delete_message_for_both`, `block_member_messages`, `unblock_member_messages`,
`report_message`, `report_conversation`, `inbox` (páginas por chave), `unread_messages` e, para a coordenação,
`message_reports_to_review`, `open_reported_conversation`, `resolve_message_report`.

### 2. Achar para quem escrever

- Busca pelo nome entre **todos os membros ativos**, na tela de nova mensagem. O resultado mostra **só o nome e a
  casa**: nunca contato, foto, região nem equipe.
- Ficam de fora a própria pessoa e **quem ela bloqueou**. O filtro vale **num sentido só**: quem foi bloqueado continua
  achando quem o bloqueou, abre a conversa e envia como sempre, e a mensagem fica escondida (§3). É decisão técnica,
  pela neutralidade: sumir da busca avisaria do bloqueio.
- O nome é cifrado (ADR 0003): o banco devolve (id, nome cifrado), e o servidor decifra e filtra em memória, como na
  busca da coordenação (#420). O termo não vai ao banco. Mínimo de 4 letras, até 20 resultados e, por pessoa, 60
  buscas por hora e 200 por dia.
- `message_recipients` só responde ao servidor do app, com assinatura (o mecanismo do questionário,
  `app.server_secrets`). Ela cobre o rótulo de finalidade `message_recipients`, o `auth.uid()` de quem busca e
  `emitido_em` (vale 5 minutos), e **nunca sai do servidor**. Sem isso, qualquer membro listaria pela API os ids de
  todos os membros.
- **Custo:** ~0,6 s por busca com 50 mil membros (ADR 0003), e aqui quem busca é qualquer membro. Medir na parte 2 e
  reavaliar antes de 100 mil.

### 3. Envio e respostas neutras

- Só **membro ativo** (`app.is_active_member()`) envia e lê.
- `send_message` responde do mesmo jeito para destinatário disponível, inativo, suspenso ou que bloqueou quem envia:
  quem envia vê "Enviada".
  - Com bloqueio, a mensagem já nasce em `message_hidden` (`blocked`) de quem bloqueou e não mexe na caixa dele: não
    aparece, não conta, não volta no desbloqueio e nunca vira "Lida".
- A caixa só mostra conversa com alguma mensagem visível para o dono.
- Destinatário inexistente ou a própria pessoa: `PT422`, sem dizer por quê.
- Quem bloqueou não escreve para a pessoa bloqueada sem desbloquear antes (`PT409`).

### 4. Lida

- `read_at` é preenchido quando o destinatário **abre a conversa**. A marcação é uma chamada da tela já aberta, não da
  renderização no servidor (a pré-carga de links não pode marcar como lida).
- Quem enviou vê "Enviada" ou "Lida". A caixa mostra as não lidas em destaque, com texto e não só cor.

### 5. Cifra e tamanho

- `body_enc` é AES-256-GCM (ADR 0003), com AAD `messages.body_enc.<id>`. O servidor gera o id, cifra e chama a
  função; só ele decifra, e só o que a RLS ou a abertura denunciada liberaram.
- **Por que cifrar:** conversa privada é o texto livre mais sensível da plataforma, e um dump do banco não pode
  entregá-la. O preço é não haver busca no texto, o que ninguém pediu.
- Máximo de **1000 caracteres**, conferido no servidor; o banco limita o tamanho do cifrado (6.000).
- Quem chamar a função direto, sem o app, grava no máximo um texto que não decifra; a tela mostra "Mensagem
  ilegível". Texto puro e HTML não são aceitos (formato do ADR 0003).

### 6. Apagar

| Ação | Quem | Efeito |
|---|---|---|
| Apagar para os dois | quem enviou, até **15 min** | o texto sai na hora das duas caixas ("Mensagem apagada") e vai para `message_retained` por **7 dias** |
| Apagar da minha caixa (mensagem ou conversa) | cada um, quando quiser | some só para quem apagou |
| Os dois apagaram | — | o texto é apagado do banco |

- A função responde **sempre igual**, haja ou não denúncia: quem enviou não descobre que foi denunciado. Com denúncia
  aberta que cubra a mensagem, o texto fica guardado e escondido (§9).
- Escondida por bloqueio **não** conta como apagada pelo destinatário: senão quem assedia apagaria a própria prova.

### 7. Prazo de guarda

- **180 dias** depois do envio, em `config/instance.ts`. Uma função no banco guarda o mesmo número, e um teste
  confere os dois (o padrão da versão do termo): mudar o prazo pede config e migration.
- O vencido **some na hora** das leituras, mesmo antes do expurgo.
- O expurgo é `app.purge_expired_messages()`: uma chamada diária no cron do servidor (o mesmo de
  `purge_expired_analysis`), mais um lote pequeno a cada envio, com `skip locked`, para o envio não esperar.
- **O que ele apaga**, fora o que uma denúncia aberta segura:
  - mensagens vencidas e, depois de 7 dias, o texto de `message_retained`;
  - a linha de participante e a conversa que ficarem sem mensagem; nas que ficam, `last_message_at` volta à
    mensagem visível mais nova (os metadados de quem falou com quem não sobrevivem às mensagens);
  - a denúncia 180 dias depois de fechada.
- Os bloqueios ficam até a pessoa desbloquear ou excluir a conta. Os backups guardam por até 4 semanas a mais.
- **Aviso:** a conversa diz sempre "As mensagens são apagadas 180 dias depois do envio", e a mensagem a menos de
  14 dias do prazo mostra "apaga em N dias". Sem e-mail nem push.
- **Espaço (estimativa):** ~600 bytes por mensagem com índices; 100 mil pessoas com 20 mensagens por mês ficam em
  ~7 GB estáveis.

### 8. Limite de envio

- Por pessoa: **60 mensagens por hora**, **10 conversas novas por hora** e **30 por dia**, no banco, com o tempo para
  tentar de novo (como em #604). Apagar não devolve cota: a linha fica até o prazo.

### 9. Denúncia e coordenação

- **Duas entradas, o mesmo tratamento:**
  - **denunciar uma mensagem** (`report_message`): quem a recebeu, inclusive uma já apagada para os dois;
  - **bloquear e denunciar** (`report_conversation`): a conversa até aquele momento. Só para quem recebeu alguma
    mensagem da pessoa: a própria função confere, não só a tela.
- **Motivo:** opcional, de lista fechada (assédio, ameaça, spam, outro), **sem texto livre**. A prova é a própria
  conversa; um campo livre levaria a `problem_reports`, que não é cifrado, dado de terceiros e trechos copiados das
  mensagens.
- As duas criam a linha em `message_reports` e um relato em `problem_reports`, que entra na fila do `tech_admin`
  marcado como denúncia, com um texto fixo do app e o motivo, **nunca o texto da mensagem**. Vale o limite dos relatos
  (5 por hora). O `tech_admin` vê o relato, não a conversa.
- **O bloqueio não depende da denúncia:** são duas chamadas, o bloqueio primeiro. Se a denúncia for recusada (limite),
  a pessoa fica bloqueada e a tela diz quando tentar de novo.
- **O denunciado nunca vê a denúncia**, mesmo sendo `tech_admin` ou coordenação: a fila, `problem_reports`, a lista de
  denúncias e a auditoria escondem dele o que é contra ele.
- **Quem abre a conversa:** quem gerencia quem denunciou (`app.manages_member`) e está acima de quem foi denunciado
  (`app.is_outranked_by_caller`); a coordenação nacional sempre. Nunca quem participa da conversa. Monitor e líder de
  casa não abrem.
- **Falha fechada:**
  - só abre denúncia com `status` aberto;
  - se `reporter_id` ou `reported_id` for nulo (conta excluída), só a nacional abre;
  - cada denúncia mostra a conversa **até o momento dela**, ainda que haja outras na mesma conversa.
- **O que aparece:** a conversa inteira até ali, inclusive o que cada um apagou da própria caixa, o apagado para os
  dois que ainda estiver guardado e o que o denunciado mandou depois de bloqueado (é prova do assédio). Não aparece o
  que já foi apagado do banco.
- **Como:** em Coordenação → Denúncias. O motivo é de lista fechada (assédio, ameaça, spam, outro).
- **Registro:** `reported_conversation_opened` (quem, a denúncia, o motivo) e `message_report_resolved` (quem, a
  denúncia, o desfecho), sem texto de mensagem; só a coordenação nacional os lê. Quem foi denunciado **não é
  avisado**, para proteger quem denunciou.
- **Retenção da denunciada:** enquanto a denúncia está aberta, o texto das mensagens anteriores a ela não é apagado
  por prazo, por apagamento nem por exclusão de conta (continua escondido de quem não o via). Teto: **180 dias**
  depois da denúncia; aí ela se encerra sozinha.

### 10. Conta inativa e exclusão

- **Conta bloqueada ou suspensa pela coordenação:** não envia nem lê. O outro continua vendo a conversa.
- **Excluir a conta:**
  - as mensagens que a pessoa mandou **ficam** na caixa do outro, de "Conta excluída", sem nome, até o prazo; as que
    ela recebeu ficam na caixa de quem as mandou;
  - `sender_id`, `peer_id`, `started_by`, `reporter_id`, `reported_id` e `resolved_by` viram nulos
    (`problem_report_id` é `on delete set null`);
  - a caixa dela, os bloqueios e as marcas somem (cascata);
  - a denúncia aberta continua, com a prova, até ser resolvida ou o teto;
  - se quem exclui é quem denunciou, o relato dela em `problem_reports` some da fila do `tech_admin` (cascata) e
    `problem_report_id` vira nulo; a denúncia continua, e só a nacional a lê;
  - não dá para escrever para "Conta excluída".

### 11. "Baixar meus dados"

Entram as mensagens **visíveis na caixa da pessoa**, enviadas e recebidas (texto, data, o nome do outro e se foi
lida), quem ela bloqueou e as denúncias que fez. Não entram: quem a bloqueou, quem a denunciou, o que ela apagou nem o
texto guardado. Sobe o `exportFormatVersion`.

### 12. Aviso

Um sistema de aviso só (ADR 0022):

- **Menu:** "Mensagens" com o contador de não lidas, o mesmo componente de #591 e #637, com o número no nome
  acessível.
- **Início:** um item derivado na área de Novidades, "Você tem N mensagens não lidas", que some quando zera.
- **Atualização sem recarregar:** a cada 30 s, só com a aba visível (`document.visibilityState`), e na hora ao voltar a
  ela; aba escondida não consulta. Vale para a conversa aberta, a caixa de entrada e o contador do menu. A consulta é
  leve (ids e estados, ou só o número; sem texto e sem decifrar), com o JWT e a RLS de sempre, e a tela só se refaz
  quando algo mudou, sem perder o rascunho nem a rolagem. A mensagem nova é anunciada ao leitor de tela
  (`aria-live="polite"`). Sem Realtime do Supabase.

### 13. Telas

```
/mensagens                                  /mensagens/[id]
+--------------------------------+          +--------------------------------+
| Mensagens      [ Nova ]        |          | < Mensagens      Ana Exemplo   |
+--------------------------------+          |                    [ Opções v ]|
| Ana Exemplo      NOVA    14:02 |          | Apagadas 180 dias após o envio |
| "Consegue sábado?"             |          |--------------------------------|
|--------------------------------|          |  Consegue sábado?        14:02 |
| Conta excluída          ontem  |          |  [ Denunciar ] [ Apagar ]      |
| Você: "Fechado."   Lida        |          |          Consigo, sim.   14:05 |
|--------------------------------|          |          Lida                  |
| [ Ver mais antigas ]           |          |          [ Apagar para os dois]|
+--------------------------------+          |--------------------------------|
  Vazia: "Nenhuma mensagem."                | [ Escreva aqui...   ]  0/1000  |
                                            | [ Enviar ]                     |
/mensagens/nova                             +--------------------------------+
+--------------------------------+
| Para quem?                     |          Opções da conversa
| [ Nome (4 letras)  ] [Buscar]  |          +--------------------------+
|--------------------------------|          | Ver perfil               |
| Ana Exemplo                    |          | Apagar conversa (só eu)  |
| Casa Exemplo                   |          | Bloquear esta pessoa     |
+--------------------------------+          +--------------------------+

Denunciar
+----------------------------------------+
| Denunciar esta mensagem                |
| A coordenação poderá ler a conversa.   |
| Motivo (opcional)             [      v]|
| [ Enviar denúncia ]  Cancelar          |
+----------------------------------------+
Bloquear
+----------------------------------------+
| Bloquear Ana Exemplo?                  |
| Ana não será avisada. Você não         |
| receberá mais mensagens.               |
| Motivo da denúncia (opcional) [     v] |
| Se denunciar, a coordenação poderá ler |
| a conversa até agora.                  |
| [ Bloquear ] [ Bloquear e denunciar ]  |
| Cancelar                               |
+----------------------------------------+
Sem mensagem recebida da pessoa, o diálogo tem só [ Bloquear ].
Desbloquear: Conta → Pessoas bloqueadas.
Entrada: "Nova" na caixa, e "Enviar mensagem" no perfil (/pessoas/[id]) e nos colegas de equipe.
Com "Conta excluída" não há campo de escrever nem "Ver perfil".
```

### 14. Termo de consentimento

O texto entra junto das telas (`config/consent.ts` e `docs/TERMO_CONSENTIMENTO.md`), editado no lugar enquanto a
`v1` é rascunho:

- **O que guardamos:** "Mensagens que você envia e recebe | Para você conversar com outros membros".
- **Quem vê:**
  - "Suas mensagens são vistas por você e pela outra pessoa."
  - "Outros membros podem achar você pelo nome para escrever; veem só seu nome e sua casa."
  - "Se a outra pessoa denunciar uma mensagem ou a conversa, a coordenação pode ler a conversa inteira até o momento da denúncia,
    inclusive o que você apagou da sua caixa e o que não chegou porque você estava bloqueado. Cada abertura fica
    registrada."
- **Por quanto tempo:**
  - "As mensagens são apagadas 180 dias depois do envio."
  - "Ao apagar para os dois, o texto sai na hora das duas caixas e é apagado de vez em 7 dias, se não houver
    denúncia."
  - "Se houver denúncia, a conversa é guardada até ela ser resolvida, no máximo 180 dias depois da denúncia."
  - "Se você excluir sua conta, as mensagens que você enviou continuam com quem as recebeu, sem o seu nome, até o
    prazo."
  - "As cópias de segurança guardam as mensagens por até 4 semanas depois de apagadas."

## Critérios dos testes do banco (bloqueio silencioso)

1. `mark_conversation_read` ignora o que está em `message_hidden` de quem chama e limita `até` a agora.
2. Mensagem escondida por bloqueio nunca cria nem atualiza a linha de participante de quem bloqueou, nem em conversa
   nova.
3. Para quem foi bloqueado, as linhas de `conversations`, `conversation_participants` e `messages` e as respostas de
   `send_message`, do limite e do `inbox` são iguais com e sem bloqueio (comparar antes e depois para a mesma pessoa,
   como no #641).
   - A busca e o envio de quem foi bloqueado são **idênticos** com e sem o bloqueio: quem bloqueou continua no
     resultado, a conversa abre e a mensagem é aceita. Só a busca de quem bloqueou muda.
4. `delete_message_for_both` responde e deixa visível o mesmo com e sem denúncia.
5. Escondida por bloqueio não conta em "os dois apagaram".
6. "Bloquear e denunciar" produz para quem foi bloqueado **exatamente o mesmo efeito visível** que o bloqueio simples:
   as mesmas linhas, respostas, fila de relatos, auditoria e exportação, inclusive se ele for `tech_admin` ou
   coordenação. O contador da fila do `tech_admin` (#637) usa o mesmo filtro que esconde a denúncia de quem é alvo
   dela.

## Entrega em partes

Cada merge implanta no staging. O banco nasce desligado (`app.messages_enabled()` devolve falso: enviar, buscar e
bloquear respondem "indisponível" e não gravam nada) e as telas, por `messages.enabled`, até o termo.

1. **Banco:** tabelas, RLS, busca, envio, leitura, apagar, bloqueio, denúncia e abertura auditada, limites, prazo,
   exclusão de conta, exportação e pgTAP.
2. **Telas:** caixa, conversa, nova mensagem, envio, denúncia, bloqueio, contadores e o item em Novidades, com capturas,
   parecer de UX e a medida da busca com 50 mil. Continuam desligadas.
3. **Coordenação e ligar:** fila das denúncias e abertura auditada, termo, `app.messages_enabled()` e
   `messages.enabled`, no mesmo momento. Se alguém já tiver aceitado a `v1`, o termo sobe de versão.
4. **Expurgo:** cron diário (infra, com o Oracle) e docs.

A parte 3 só liga as mensagens quando o CI rodar, com elas ligadas, o E2E inteiro (o fluxo, o bloqueio silencioso e o
404 para quem não participa), sem chave só de teste.

## Alternativas consideradas

- **Tempo real (Realtime do Supabase):** +200 a 300 MB de RAM e mais superfície de ataque (ADR 0009, #120).
- **Texto puro no banco:** permitiria busca, que ninguém pediu, ao preço de entregar as conversas num vazamento.
- **Cifra de ponta a ponta:** nem o servidor leria, mas a denúncia não funcionaria, perder o aparelho perderia o
  histórico e exigiria gestão de chaves no navegador.
- **Marcas de apagado na própria mensagem:** quem enviou leria a marca do outro e descobriria o bloqueio.
- **Deixar o texto apagado para os dois na própria mensagem:** os participantes ainda o leriam pela API.
- **Excluir a conta apagar o que foi enviado:** viraria um apagador de provas.

## Consequências

- (+) Dá para falar com alguém sem expor telefone nem e-mail.
- (−) Qualquer membro acha e escreve para qualquer membro: a defesa é o bloqueio, o limite e a denúncia.
- (−) Quem foi bloqueado continua achando e escrevendo para quem o bloqueou, sem que nada chegue: o silêncio do
  bloqueio vale mais que sumir da busca.
- (−) **Exceção à regra de exclusão de conta** (`MODELO_DADOS.md`): o texto que a pessoa mandou fica com quem recebeu,
  e pode citá-la.
- (−) A coordenação não vê nada sem denúncia, e não há filtro automático de conteúdo.
- (−) `PT422` para id inexistente e "Enviada" para conta suspensa deixam testar se um uuid existe; o risco é baixo
  (uuid aleatório).
- (−) Mais tabelas pessoais para a exportação e a exclusão cobrirem (#18, #20).
- **[jurídico]** Conversas podem conter dado sensível (art. 11). Conferir o prazo, os 7 dias do apagado, a guarda da
  denunciada e das mensagens de conta excluída (art. 16, II, e exercício regular de direito) e se há obrigação de
  guardar registros de acesso.
