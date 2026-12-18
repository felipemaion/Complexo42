# ADR 0027 — Conferência manual de foto e @ pelos links das redes

- **Status:** Aceito (2026-12-18). Decisões de produto da reunião de 16/12 com os líderes. Trilha, links próprios da
  atividade, guarda, registro da leitura e quem confirma, decididos pelo gestor na #742 e na revisão do #750.
- **Estende:** ADR 0021 (atividades). Segue o ADR 0010 (registro e limite de quem vê as redes). Issue #742.

## Contexto

Algumas tarefas da casa acontecem fora do app. Exemplo da reunião: em cinco redes (YouTube, Instagram, TikTok, Kwai e
X), ter a mesma foto e o mesmo @. Decisões:

- a pessoa informa o **link** do perfil em cada rede, não o @;
- o **líder da casa** abre os links, vê a foto e o @ e confirma, no fluxo "pessoa marca, líder confirma";
- a comparação automática (o servidor abrir as páginas e comparar fotos e @) foi **descartada**: pesada para o
  servidor e frágil.

A atividade de casa (ADR 0021) já tem a resposta por pessoa, a entrega, a aprovação, a devolução, os eventos, a
exportação e a exclusão de conta. Falta pedir os links, guardá-los, mostrá-los a quem confirma e devolver com motivo.

## Decisão

### 1. Pedir links é uma opção da atividade de casa

O líder, ao publicar uma atividade de casa (coletiva ou individual), pode marcar **"pedir os links das redes"** e
escolher quais. O pedido fica em `activity_link_checks`, 1:1 com a atividade: `activity_id` e `networks` (as chaves
das redes, sem repetição, ao menos uma).

- **Não vale para o curso** (ADR 0026), que tem a própria entrega. O banco barra a mesma atividade ter
  `activity_courses` e `activity_link_checks`, nos dois sentidos.
- **As redes ficam fixas na publicação.** Trocar as redes depois só vale enquanto ninguém respondeu; com qualquer
  resposta, o banco recusa. Assim, quem já entregou nunca fica devendo um link novo.

As redes ficam na config (R17): chave, rótulo e hosts aceitos. Exemplos: `youtube` → `youtube.com`,
`www.youtube.com`, `m.youtube.com`; `tiktok` → `tiktok.com`, `www.tiktok.com`, `vm.tiktok.com`; `kwai` →
`kwai.com`, `www.kwai.com`, `m.kwai.com`; `x` → `x.com`, `twitter.com`. Encurtador só se for da própria rede. O banco
espelha só as chaves numa função (`app.link_check_networks()`), e um teste compara a config com a migration, como nos
cursos.

### 2. Os links são da atividade, não do perfil

A pessoa preenche **um link por rede pedida**, guardado em `activity_response_links` (`activity_id`, `profile_id`,
`network`, `url_enc`). Não se reaproveitam as redes do perfil (`profile_contacts.social_links_enc`), que têm outra
finalidade e outra visibilidade (ADR 0010). O botão **"Usar os do meu perfil"** só copia, no navegador, os links que
a própria pessoa já cadastrou para os campos do formulário; nada vai do perfil para a atividade sem ela enviar.

O link identifica a pessoa (o @ está nele), então vai **cifrado** (AES-256-GCM, `url_enc` com
`app.is_encrypted_value`), como no portfólio.

- **O contexto da cifra** é a linha (`activity_id_profile_id_network`, com `_`, que a cifra aceita no id da linha):
  um `url_enc` copiado de outra linha não decifra.
- **A regra do link é a mesma do curso:** `https://`, sem espaço, até 300 caracteres, e o host ancorado logo depois de
  `https://`, seguido só de porta, `/`, `?`, `#` ou fim. Isso recusa `instagram.com.golpe…` e `instagram.com@golpe…` e
  aceita o `@` no caminho (`tiktok.com/@usuario`). O servidor confere antes de cifrar; o banco confere a rede e o
  formato cifrado.
- **A tabela** tem FK composta para `activity_responses (activity_id, profile_id) on delete cascade`: o link vive e
  morre com a resposta.

### 3. Entregar exige todos os links

`set_activity_links(p_activity, p_links)` grava ou troca os links da própria pessoa, só com a resposta em `doing`.
Um gatilho em `activity_responses` recusa a passagem para `delivered` se faltar link de alguma rede pedida: o
`deliver_activity` não muda.

### 4. Quem vê e quem confirma

- **Os links:** só a própria pessoa e quem pode confirmar a resposta (`app.can_approve_response`: o líder da casa ou
  o gestor nacional, nunca a própria pessoa). A leitura é só pela função `activity_response_links_for(p_activity,
  p_person)`: a tabela tem RLS ligada, nenhuma política e `revoke all`. O servidor decifra e mostra.
- **Fora da fila:** a fila de entregas (`activity_queue`) também é lida por quem não confirma, como o monitor e o
  gestor de região. Ela não traz os links, e um teste da matriz confere que o monitor recebe a fila e não recebe os
  links.
- **Ler é registrado e limitado, como ver a rede no perfil (ADR 0010).** Sem exceção:
  - Cada leitura de quem confirma vai ao `audit_log` (`activity_links_viewed`) com quem leu, de quem, a atividade e
    quando, sem o link. Vale a mesma regra do `contact_viewed`: registro uma vez a cada 10 minutos por pessoa.
  - A leitura entra no mesmo limite de 60 pessoas distintas por hora de quem vê.
  - A pessoa ler os próprios links não gera registro.
- **Nada é buscado:** o app não abre, não baixa e não pré-visualiza os links. O líder os vê lado a lado, e cada um
  abre em nova aba com `rel="noopener noreferrer"`.
- **Confirmar:** o `approve_activity_response` de sempre.
- **Devolver com motivo:** `return_activity_response(p_activity, p_person, p_reason)`, com o motivo numa lista
  fechada da config: `photo_differs` (foto diferente), `handle_differs` (@ diferente), `link_broken` (link não abre)
  e `other`. O motivo fica em `activity_responses.return_reason`, que a pessoa vê e que se limpa na nova entrega. A
  versão de dois argumentos continua e devolve sem motivo. Não há texto livre, para não entrar dado pessoal.

### 5. Guarda mínima

Os links ficam só enquanto há o que conferir.

- **Na aprovação, são apagados.** Fica só o "confirmado" na resposta e no evento.
- **Na devolução, ficam**, para a pessoa corrigir o que faltou.
- **Quando a atividade encerra ou é cancelada, são apagados todos**, inclusive os de entregas não confirmadas e os de
  devoluções abandonadas. Depois disso não há mais o que conferir.
- Na exclusão da conta e da atividade somem em cascata, com a resposta. Em "Baixar meus dados", saem decifrados para
  a pessoa.
- O `url_enc` entra no `docs/MODELO_DADOS.md` como dado pessoal, com a finalidade, quem vê, a guarda, a exportação e
  a exclusão.

### 6. Auditoria

- **Confirmar e devolver** ficam na trilha das atividades, `activity_events` (ADR 0021). `response_returned` ganha a
  coluna `reason`, com a mesma lista fechada, e `response_approved` continua igual.
- **Ler os links** vai ao `audit_log` (§4), porque é acesso à rede social da pessoa, como no ADR 0010.
- Gravar e trocar links não gera evento: a entrega já gera.

### 7. Telas

- **Publicar:** na atividade de casa, a caixa "Pedir os links das redes", com as redes da config.
- **A pessoa:** na atividade, um campo `https://` por rede, com o rótulo da rede, a dica "o link do seu perfil, não
  o @" e o botão "Usar os do meu perfil" quando houver. Depois, "Marcar como feito". Devolvida, ela vê o motivo e os
  links que mandou.
- **O líder:** na fila de entregas que já existe, os links lado a lado, com a rede escrita, e "Aprovar" ou
  "Devolver" com o motivo.

## Alternativas consideradas

- **Comparação automática no servidor:** descartada na reunião. Baixaria páginas de terceiros, quebra quando a rede
  muda e não tem como saber se a foto é "a mesma".
- **Reaproveitar as redes do perfil:** misturaria finalidades, e o líder passaria a ver dado do perfil fora da regra
  do ADR 0010.
- **Guardar o @ em vez do link:** o líder teria de montar o endereço de cada rede à mão.
- **Motivo da devolução em texto livre:** mais flexível, mas abre espaço para dado pessoal na trilha.

## Entrega em partes

1. Este ADR.
2. Banco e servidor:
   - as tabelas: `activity_link_checks` (exclusiva com o curso, redes fixas depois da primeira resposta) e
     `activity_response_links` (FK composta com cascata);
   - as regras: o gatilho da entrega, `set_activity_links`, a leitura para quem confirma com registro e limite, e a
     devolução com motivo, com `reason` no evento;
   - a guarda: apagar na aprovação, no encerramento e no cancelamento;
   - a cifra com o contexto da linha, a regra de host do curso e a exportação;
   - o `url_enc` no MODELO_DADOS;
   - pgTAP e a matriz, inclusive o monitor sem acesso aos links.
3. Telas de publicar, da pessoa e da fila do líder, com E2E.

## Consequências

- (+) A conferência usa o fluxo de marcar e confirmar que já existe, sem processar imagem nem buscar páginas.
- (+) O link pessoal fica cifrado, visível só a quem confere, e some na aprovação.
- (−) Depois de aprovado, ninguém revê os links: se a pessoa mudar a foto depois, o app não sabe.
- (−) A lista de hosts de cada rede precisa acompanhar as mudanças das redes (fica na config).
