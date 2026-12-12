# ADR 0023 — Mensagens diretas entre membros

- **Status:** Proposto (2026-12-12). Nenhum código antes do aceite.
- **Relaciona:** ADR 0003 (cifra), ADR 0008 (acesso), ADR 0010 (contato), ADR 0022 (avisos), #120 (chat de
  equipe), #591 e #637 (contadores), #604 (relatos).

## Contexto

Hoje uma pessoa só fala com outra fora da plataforma, e só se tiver o contato (ADR 0010). O gestor pediu mensagens
diretas, com estas decisões:

- só texto, com caixa de entrada, lida e não lida, e "lida" para quem enviou;
- qualquer membro ativo escreve para qualquer membro ativo;
- apagamento automático depois de um prazo;
- na primeira versão: bloquear pessoa (em silêncio), denunciar mensagem e limite de envio;
- a coordenação pode abrir a conversa de uma mensagem **denunciada**, com motivo e registro, e nunca navegar livremente;
- quem enviou apaga para os dois numa janela curta; depois, cada um apaga só da própria caixa.

### Relação com o que já existe

- **ADR 0010 não muda.** A mensagem não mostra WhatsApp, redes nem e-mail, e não libera nada disso. O pedido de
  contato (#534) continua. A diferença: escrever não pede autorização prévia; o controle de quem recebe é o bloqueio.
- **#120 (chat de equipe) continua aberta e fora deste ADR.** Lá são grupo, moderação pelo coordenador e guarda
  enquanto a equipe existir; aqui são duas pessoas, sem moderador e com prazo. As tabelas de conversa e de
  participante servem de base, mas o grupo vai precisar de leitura por pessoa (aqui é uma coluna na mensagem) e de
  regra própria de guarda, decididas no ADR dele.

## Decisão

### 1. Tabelas

Todas com RLS. Nenhuma grava pela API: só funções `security definer`.

| Tabela | Colunas | Quem lê (RLS) |
|---|---|---|
| `conversations` | `id`, `created_at` | quem tem linha em `conversation_participants` |
| `conversation_participants` | `conversation_id`, `profile_id`, `peer_id` (nulo se a conta do outro sumiu), `last_message_at` | só a própria linha: é o item da caixa de entrada de cada um |
| `messages` | `id`, `conversation_id`, `sender_id` (nulo se a conta sumiu), `body_enc`, `created_at`, `read_at`, `erased_at` | participante, menos o que ele apagou e o vencido |
| `message_hidden` | `message_id`, `profile_id` | só o dono |
| `message_blocks` | `blocker_id`, `blocked_id`, `created_at` | só quem bloqueou |
| `message_reports` | `id`, `conversation_id`, `message_id`, `reporter_id`, `reported_id`, `problem_report_id`, `status`, `created_at`, `resolved_at`, `resolved_by` | ninguém direto |

- Uma conversa por par de pessoas, garantida pela função de envio, com trava por par.
- O que é de um lado (apagado, escondido por bloqueio) fica em linha **do próprio dono**. A linha que o outro lê não
  carrega nada que revele bloqueio ou apagamento.

**Funções:** `send_message`, `mark_conversation_read(conversa, até)`, `delete_message_for_me`,
`delete_conversation_for_me`, `delete_message_for_both`, `block_member_messages`, `unblock_member_messages`,
`report_message`, `inbox` (páginas por chave), `unread_messages` e, para a coordenação,
`message_reports_to_review`, `open_reported_conversation`, `resolve_message_report`.

### 2. Envio e respostas neutras

- Só **membro ativo** (`app.is_active_member()`) envia e lê.
- `send_message` responde do mesmo jeito para destinatário disponível, inativo, suspenso ou que bloqueou quem envia:
  quem envia vê "Enviada".
  - Com bloqueio, a mensagem já nasce em `message_hidden` de quem bloqueou e não mexe na caixa dele: não aparece,
    não conta, não volta no desbloqueio e nunca vira "Lida".
- A caixa só mostra conversa com alguma mensagem visível para o dono.
- Destinatário inexistente ou a própria pessoa: `PT422`, sem dizer por quê.
- Quem bloqueou não escreve para a pessoa bloqueada sem desbloquear antes (`PT409`).

### 3. Lida

- `read_at` é preenchido quando o destinatário **abre a conversa**. A marcação é uma chamada da tela já aberta, não da
  renderização no servidor (a pré-carga de links não pode marcar como lida).
- Quem enviou vê "Enviada" ou "Lida". A caixa mostra as não lidas em destaque, com texto e não só cor.

### 4. Cifra e tamanho

- `body_enc` é AES-256-GCM (ADR 0003), com AAD `messages.body_enc.<id>`. O servidor gera o id, cifra e chama a
  função; só ele decifra, e só o que a RLS liberou.
- **Por que cifrar:** conversa privada é o texto livre mais sensível da plataforma, e um dump do banco não pode
  entregá-la. O preço é não haver busca no texto, o que ninguém pediu.
- Máximo de **1000 caracteres**, conferido no servidor; o banco limita o tamanho do cifrado (5.500).
- Quem chamar a função direto, sem o app, grava no máximo um texto que não decifra; a tela mostra "Mensagem
  ilegível". Texto puro e HTML não são aceitos (formato do ADR 0003).

### 5. Apagar

| Ação | Quem | Efeito |
|---|---|---|
| Apagar para os dois | quem enviou, até **15 min** | o texto é apagado do banco; os dois veem "Mensagem apagada" |
| Apagar da minha caixa (mensagem ou conversa) | cada um, quando quiser | some só para quem apagou |
| Os dois apagaram | — | o texto é apagado do banco |

### 6. Prazo de guarda

- **180 dias** depois do envio, em `config/instance.ts`. Uma função no banco guarda o mesmo número, e um teste
  confere os dois (o padrão da versão do termo): mudar o prazo pede config e migration.
- O vencido **some na hora** das leituras, mesmo antes do expurgo.
- O expurgo é `app.purge_expired_messages()`: uma chamada diária no cron do servidor (o mesmo de
  `purge_expired_analysis`), mais um lote pequeno a cada envio. Os backups guardam por mais até 4 semanas.
- **Aviso:** a conversa diz sempre "As mensagens são apagadas 180 dias depois do envio", e a mensagem a menos de
  14 dias do prazo mostra "apaga em N dias". Sem e-mail nem push.
- **Espaço (estimativa):** ~600 bytes por mensagem com índices; 100 mil pessoas com 20 mensagens por mês ficam em
  ~7 GB estáveis.

### 7. Limite de envio

- **60 mensagens por hora** por pessoa e **10 conversas novas por hora**, no banco, com os minutos para tentar de
  novo (como em #604).

### 8. Denúncia e coordenação

- **Quem denuncia:** quem recebeu a mensagem, com uma observação opcional. `report_message` cria a linha em
  `message_reports` e um relato em `problem_reports`, que entra na fila do `tech_admin` marcado como denúncia. Vale o
  limite dos relatos (5 por hora). O `tech_admin` vê o relato, **não** a conversa.
- **Quem abre a conversa:** quem gerencia **quem denunciou** (`app.manages_member`) e está acima de **quem foi
  denunciado** (`app.is_outranked_by_caller`); a coordenação nacional sempre. Nunca quem participa da conversa.
  Monitor e líder de casa não abrem.
- **Como:** em Coordenação → Denúncias. `open_reported_conversation(denúncia, motivo)` devolve a conversa **até o
  momento da denúncia**. O motivo é de lista fechada (assédio, ameaça, spam, outro).
- **Registro:** cada abertura grava `reported_conversation_opened` no `audit_log` (quem, a denúncia, o motivo), sem
  texto de mensagem.
- **Retenção da denunciada:** enquanto a denúncia está aberta, as mensagens anteriores a ela não são expurgadas nem
  têm o texto apagado (continuam escondidas de quem apagou), por no máximo 180 dias depois da denúncia.

### 9. Conta inativa e exclusão

- **Conta bloqueada ou suspensa pela coordenação:** não envia nem lê. O outro continua vendo a conversa.
- **Excluir a conta:** o texto das mensagens **enviadas pela pessoa** é apagado, inclusive as denunciadas, e o outro
  vê "Mensagem apagada" de "Conta excluída". O que o outro escreveu fica na caixa dele. A caixa, os bloqueios e as
  marcas da pessoa somem (cascata). Sem nenhum participante, a conversa some.

### 10. "Baixar meus dados"

Entram as mensagens **visíveis na caixa da pessoa**, enviadas e recebidas (texto, data, o nome do outro e se foi
lida), quem ela bloqueou e as denúncias que fez. Não entram: quem a bloqueou, quem a denunciou e o que ela apagou.

### 11. Aviso

Um sistema de aviso só (ADR 0022):

- **Menu:** "Mensagens" com o contador de não lidas, o mesmo componente de #591 e #637, com o número no nome
  acessível.
- **Início:** um item derivado na área de Novidades, "Você tem N mensagens não lidas", que some quando zera.
- Sem atualização em tempo real nem consulta periódica: o número muda ao navegar.

### 12. Telas

```
/mensagens                                  /mensagens/[id]
+--------------------------------+          +--------------------------------+
| Mensagens                      |          | < Mensagens      Ana Exemplo   |
+--------------------------------+          |                    [ Opções v ]|
| Ana Exemplo      NOVA    14:02 |          | Apagadas 180 dias após o envio |
| "Consegue sábado?"             |          |--------------------------------|
|--------------------------------|          |  Consegue sábado?        14:02 |
| Bruno Exemplo           ontem  |          |  [ Denunciar ] [ Apagar ]      |
| Você: "Fechado."   Lida        |          |          Consigo, sim.   14:05 |
|--------------------------------|          |          Lida                  |
| [ Ver mais antigas ]           |          |          [ Apagar para os dois]|
+--------------------------------+          |--------------------------------|
  Vazia: "Nenhuma mensagem. Abra            | [ Escreva aqui...   ]  0/1000  |
  o perfil de um colega para                | [ Enviar ]                     |
  escrever."                                +--------------------------------+

Opções da conversa               Denunciar
+--------------------------+     +----------------------------------------+
| Ver perfil               |     | Denunciar esta mensagem                |
| Apagar conversa (só eu)  |     | A coordenação poderá ler a conversa.   |
| Bloquear esta pessoa     |     | O que aconteceu? (opcional) [        ] |
+--------------------------+     | [ Enviar denúncia ]  Cancelar          |
                                 +----------------------------------------+
Bloquear: "Ana não será avisada. Você não receberá mais mensagens." [ Bloquear ] Cancelar
Desbloquear: Conta → Pessoas bloqueadas.
Entrada: botão "Enviar mensagem" no perfil (/pessoas/[id]) e nos colegas de equipe.
```

### 13. Termo de consentimento

O texto entra junto das telas (`config/consent.ts` e `docs/TERMO_CONSENTIMENTO.md`), editado no lugar enquanto a
`v1` é rascunho:

- **O que guardamos:** "Mensagens que você envia e recebe | Para você conversar com outros membros".
- **Quem vê:** "Suas mensagens são vistas por você e pela outra pessoa. A coordenação só abre uma conversa se uma
  mensagem dela for denunciada, e cada abertura fica registrada."
- **Por quanto tempo:** "As mensagens são apagadas 180 dias depois do envio. Se houver denúncia, podem ficar até ser
  resolvida."

## Entrega em partes

As telas ficam desligadas por `messages.enabled` até a denúncia existir: cada merge implanta no staging.

1. **Banco:** tabelas, RLS, envio, leitura, apagar, bloqueio, limites, prazo, exclusão de conta, exportação e pgTAP.
2. **Telas:** caixa, conversa, envio, bloqueio, contadores e o item em Novidades, com capturas e parecer de UX.
3. **Denúncia:** denunciar, fila da coordenação, abertura auditada e retenção da denunciada.
4. **Ligar:** termo, `messages.enabled`, cron do expurgo (infra, com o Oracle) e docs.

## Alternativas consideradas

- **Tempo real (Realtime do Supabase):** +200 a 300 MB de RAM e mais superfície de ataque (ADR 0009, #120).
- **Texto puro no banco:** permitiria busca, que ninguém pediu, ao preço de entregar as conversas num vazamento.
- **Cifra de ponta a ponta:** nem o servidor leria, mas a denúncia não funcionaria, perder o aparelho perderia o
  histórico e exigiria gestão de chaves no navegador.
- **Marcas de apagado na própria mensagem:** quem enviou leria a marca do outro e descobriria o bloqueio.

## Consequências

- (+) Dá para falar com alguém sem expor telefone nem e-mail.
- (−) Qualquer membro pode escrever para qualquer membro: a defesa é o bloqueio, o limite e a denúncia.
- (−) A coordenação não vê nada sem denúncia, e não há filtro automático de conteúdo.
- (−) Mais tabelas pessoais para a exportação e a exclusão cobrirem (#18, #20).
- **[jurídico]** Conversas podem conter dado sensível (art. 11); conferir o prazo de guarda, a retenção da denunciada
  e se há obrigação de guardar registros de acesso.

## Perguntas de produto em aberto

Cada uma vale o padrão se não houver resposta.

| # | Pergunta | Padrão proposto |
|---|---|---|
| 1 | Como achar para quem escrever? Hoje o membro comum só chega ao perfil de colegas de equipe | Sem busca por nome na v1: "qualquer membro" pode, mas na prática se escreve a colegas, e a coordenação a quem acha na busca dela |
| 2 | Quem abre a conversa denunciada? | Gestor sobre quem denunciou e acima do denunciado; a nacional sempre |
| 3 | A coordenação lê a conversa toda ou um trecho? | Toda, até o momento da denúncia |
| 4 | Apagar para os dois antes da denúncia | O texto some na hora; ainda dá para denunciar (fica quem e quando, sem o texto). A alternativa é segurar o texto escondido por 7 dias |
| 5 | Prazo de guarda e aviso | 180 dias; aviso 14 dias antes |
| 6 | Janela para apagar para os dois | 15 minutos |
| 7 | Limite de envio | 60 mensagens e 10 conversas novas por hora |
| 8 | Dá para desligar o "lida"? | Não |
| 9 | As recebidas vão na exportação? | Sim, com o nome de quem enviou |
| 10 | Ao excluir a conta, o que a pessoa enviou some da caixa do outro? | Sim |
| 11 | Aviso por e-mail ou push? | Não na v1 |
