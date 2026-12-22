# Modelo de dados

> Diagramas por área (pessoas e acesso, unidades, casas e questionário, localidades, auditoria):
> [DIAGRAMAS.md §5](DIAGRAMAS.md#5-modelo-de-dados).

> **Lista fechada.** Os únicos dados pessoais permitidos estão marcados com 🔒 e são
> **guardados cifrados** (ADR 0003). Adicionar qualquer outro exige ADR aprovado (regra R4).
> O script `scripts/check-forbidden-fields.sh` bloqueia no CI colunas proibidas e colunas
> pessoais em texto puro.

## Dados pessoais permitidos (🔒 = cifrado)

| Dado | Coluna | Proteção | Quem vê (ADR 0002) |
|---|---|---|---|
| Nome completo (**obrigatório**; o esquema ainda aceita uma palavra só, o sobrenome vem na #312) | `profiles.display_name_enc` | AES-256-GCM | Escopo do monitor/gestor; colegas de equipe; todo membro logado no perfil público (#305) |
| Foto do rosto (**opcional**, #308; ADR 0006, revisão de 2026-11-28). **Finalidade:** a coordenação e os colegas reconhecerem a pessoa pessoalmente. Só a miniatura (192 x 256 px, WebP, ~20 KB, sem EXIF nem GPS; original descartado). **Desligada por padrão** (`profile.photoEnabled`, `config/instance.ts`) até o termo v2 (#311) | `profile_photos.photo_enc` | AES-256-GCM | A própria pessoa e todo membro ativo logado, só por `/foto/<id>` (nunca URL pública); some com a conta e entra em "Baixar meus dados" |
| Formação acadêmica (#304): nível mais alto, em **lista fechada** (fundamental, médio, superior incompleto, superior completo, pós-graduação), e "qual?" opcional em texto livre (só em superior e pós). **Opcional.** **Finalidade:** encaixar a pessoa num eixo da casa e achar quem pode ajudar | `profile_background.education_level_enc`, `education_detail_enc` | AES-256-GCM | O dono; a coordenação do escopo (monitor/gestor, `app.can_view_background`). Fora do perfil público: o dono escolher mostrar é a #305 |
| Atividade profissional (#304): texto livre de 2 a 80 caracteres, separado da formação. **Opcional.** **Finalidade:** idem | `profile_background.occupation_enc` | AES-256-GCM | Idem |
| Turmas no programa (#397; cada ano é uma turma, #517 e #519): participa, participou ou tem inscrição? Se sim, os **anos** (as turmas listadas em `config/`, de 2020 a 2027, uma por ano), cada um com a **situação** (pendente, aprovado ou recusado). **Opcional.** **Finalidade:** reconhecer a experiência e ajudar a coordenação a achar pessoas por turma e montar equipes | `profile_academy_years.year_enc` (o ano, cifrado) e `year_hmac` (índice cego); `state` em claro | AES-256-GCM no ano | O dono; a coordenação do escopo (`app.can_view_background`); a fila e a decisão, ano a ano, são só da coordenação nacional. Fora do perfil público |
| WhatsApp | `profile_contacts.whatsapp_enc` + `whatsapp_hmac` | AES-256-GCM + HMAC | Coordenação do escopo, ao clicar em "ver contato" (auditado); equipe e casa só se a pessoa autorizar (ADR 0010) ou liberar o pedido do colega (#534) |
| Redes sociais (máx. 5 URLs https) | `profile_contacts.social_links_enc` | AES-256-GCM | Coordenação do escopo (auditado); equipe e casa só se a pessoa autorizar (ADR 0010) ou liberar o pedido do colega (#534) |
| Links das redes numa atividade da casa (#742, ADR 0027): um link `https://` por rede pedida (YouTube, Instagram, TikTok, Kwai, X), com o host da rede. **Finalidade:** o líder da casa conferir à mão a mesma foto e o mesmo @. Nada é buscado nem processado no servidor | `activity_response_links.url_enc` | AES-256-GCM (contexto da linha `activity_id_profile_id_network`) | A própria pessoa; quem confirma a resposta (líder da casa ou gestor nacional, `app.can_approve_response`), com cada leitura no `audit_log` (`activity_links_viewed`) e o limite de 60 pessoas por hora do ADR 0010. **Some** na aprovação, no encerramento e no cancelamento da atividade, e com a resposta ou a conta. Entra em "Baixar meus dados" |
| Série da casa (#605, ADR 0029; D, C, B, A), com cada mudança e o motivo de lista fechada. **Finalidade:** o líder acompanhar a progressão. Só nas casas que têm séries | `series_events` (presa a `house_members`) | Não é cifrada (chaves fechadas, sem texto livre) | A própria pessoa; o líder da casa dela e o gestor nacional (`app.can_manage_series`); a de quem lidera a casa, só um líder em nível acima ou o gestor nacional. Monitor e gestor de estado ou região não, nem pelo `audit_log` (`series_changed`). Some com a conta; entra em "Baixar meus dados", sem quem mudou |
| Trilha da série inicial (#762, ADR 0029 §4): um link `https://` por rede; a análise de uma página sobre um vídeo (texto livre, até 4.000 caracteres); três colunas e o motivo do perfil antigo (listas fechadas). O vídeo a analisar é um link `https://` que o líder informa para cada pessoa. **Finalidade:** o líder conferir a etapa e, com os links confirmados, acompanhar a formação | `series_trail_links.url_enc`, `series_trail_items.analysis_enc` (colunas, motivo e estado em claro), `series_trail_videos.url` (em claro) | AES-256-GCM nos links e na análise (contexto da linha) | A própria pessoa; quem muda a série dela (`app.can_manage_series`), com cada leitura no `audit_log` (`series_trail_viewed`) e o limite de 60 pessoas por hora do ADR 0010. Análise e motivo **somem** na confirmação, ao sair da D e ao encerrar o vínculo. Os links confirmados **ficam** enquanto a pessoa estiver na casa (somem ao encerrar o vínculo ou ao voltar à D); os não confirmados somem ao sair da D. O que ninguém conferir, 30 dias depois do prazo final ou do envio, o que vier por último (se faltar quem possa conferir em algum momento desse período, os 30 dias recomeçam quando alguém puder, com limite de 90 dias depois da mesma data; `unreviewable_at` guarda a última vez sem ninguém); o rascunho, no prazo final. Entra em "Baixar meus dados" |
| Portfólio (máx. 3 links https, com título) | `portfolio_items.url_enc` (o `title` fica em claro) | AES-256-GCM no link | A própria pessoa; escopo, porta-voz da equipe e líder de casa (`app.can_view_profile`; ADR 0007 §5); equipe e casa, ou todo membro ativo, se a pessoa abrir (ADR 0007 §5.1) |
| Totem do questionário (ADR 0014) | `questionnaire_results.totem_enc` | AES-256-GCM | O código do totem (a medalha): todo membro logado, desde 2026-11-28 (#303; até lá, só a coordenação e a própria pessoa em "Baixar meus dados"). As notas e o resto: a pessoa, a coordenação nacional e quem ela delegou (`questionnaire_data_grants`) |
| Respostas do pedido de análise (ADR 0014) | `house_analysis_requests.answers_enc` | AES-256-GCM (JSON) | A pessoa, a coordenação nacional e quem ela delegou; só com o pedido aberto |
| Avaliação reservada | `member_evaluations.grade_enc`, `note_enc` | AES-256-GCM | **Só quem avaliou**; gestor por pedido auditado (ADR 0007 §4) [jurídico] |
| Mensagens diretas (ADR 0023): texto livre de até 1000 caracteres, apagado 180 dias depois do envio | `messages.body_enc` | AES-256-GCM | Só as duas pessoas da conversa; a coordenação, só a conversa denunciada, com motivo e auditoria. Fica com quem recebeu quando o autor exclui a conta |
| E-mail de login | `auth.users` (Supabase) | Texto puro, gerenciado pelo Supabase | Coordenação do escopo, ao clicar em "ver contato" (auditado); equipe e casa só se a pessoa autorizar (ADR 0010) ou liberar o pedido do colega (#534). O dono o vê **mascarado** no cabeçalho (`fu***@g***.com`). Não é exportado em massa |
| Lista de autorizados | `access_allowlist.email_hmac` | Só HMAC (sem nome, sem e-mail em claro) | Ninguém; usada só na conferência do primeiro login (ADR 0008 §1) |
| HMAC de quem espera | `access_waitlist_hmac.email_hmac` | Só HMAC | Ninguém; usado só para a importação liberar quem espera (ADR 0008 §1) |

Ficam **em texto puro**, por não identificarem sozinhos: município, UF, equipe, casa,
habilidades, missões, tarefas de equipe (título, descrição e datas), pontos e badges.

O **totem** e as **respostas** do pedido de análise (ADR 0014) são dado pessoal e ficam
**cifrados** (AES-256-GCM, ADR 0003): `questionnaire_results.totem_enc` e
`house_analysis_requests.answers_enc`, com o AAD `tabela.coluna.<profile_id>`. O banco só guarda o
valor; o servidor decifra. O totem aparece em "Baixar meus dados" (LGPD art. 18) e, como medalha, para os membros (ADR 0014,
revisão de 2026-11-28); as notas dos eixos não. Quem lê: a própria pessoa, a coordenação nacional (gestor da raiz) e quem ela delegou
(`questionnaire_data_grants`, abaixo). As respostas só existem com o pedido de análise aberto e são
apagadas ao resolver.

> **"Feitos" = entregas de missão validadas** (ADR 0006). Não existe campo de texto livre
> para isso.

## Proibidos

CPF, RG, título de eleitor, endereço/CEP, data de nascimento, gênero, raça, religião, filiação
partidária, foto de rosto (exceto a miniatura do perfil, ADR 0006 revisão de 2026-11-28, #308), foto de documento, geolocalização precisa, IP em tabela de negócio,
e **qualquer coluna `display_name`, `whatsapp` ou `social_links` sem o sufixo `_enc`**.

## Entidades

```
unit_types ─< units (árvore: nacional > estado > [região] > equipe, via ltree)
                │
profiles ───────┼─< unit_members >── units
   │            ├─< role_assignments >── units   (papel vale na unidade e abaixo dela)
   │            ├─< house_members >── houses     (casa nacional, fora da árvore; ADR 0011)
   │            ├─< circle_members >── circles   (árvore de núcleos, fora do território; ADR 0013, aceito, sem migration ainda)
   │            ├─< profile_skills >── skills
   │            ├─< mission_run_members >── mission_runs
   │            ├─< team_tasks >── team_missions >── units (equipe; ADR 0019)
   │            └─< profile_badges >── badges
   ├── profile_contacts (1:1, só o titular lê pela tabela: WhatsApp e redes)
   ├── contact_visibility (quem, além da coordenação, vê cada contato; ADR 0010)
   └── contact_requests (pedido de contato entre colegas de equipe; #534)

access_allowlist (só HMAC do e-mail; define profiles.access_status, ADR 0008)
access_waitlist_hmac (1:1 com profiles em waitlisted; só HMAC, para a importação liberar)
questionnaire_consents (aceite do termo do questionário das casas: versão e data, ADR 0008 §2.1)
questionnaire_results (1:1 com profiles: casa sugerida e totem cifrado; leem a pessoa, a coordenação nacional e quem ela delegou, ADR 0014)
house_analysis_requests (fila de casos antigos e de correção pela coordenação, sem empate desde a chave de #211; as respostas, cifradas, só existem com o pedido aberto, ADR 0014)
questionnaire_data_grants (delegação: a coordenação nacional concede a um gestor o acesso ao totem e aos pedidos do escopo dele, ADR 0014)
cycles (ciclos da incubadora: planejado, em andamento ou fechado, com datas previstas opcionais; só a coordenação nacional os muda, #607)
cycle_windows (uma linha: janelas de cadastro e de troca, cada uma no automático, aberta ou fechada; só a coordenação nacional a muda, ADR 0016, #607)
consent_acceptances (aceite do termo de consentimento, por conta e versão; existe antes do perfil, #11)
conversations ─< messages ─< message_hidden, message_retained; conversation_participants, message_blocks, message_reports (ADR 0023)

missions ─< mission_steps
missions ─< mission_runs (uma equipe assume a missão) ─< step_submissions (entregas)
team_missions ─< team_tasks ─< team_task_dependencies (ADR 0024), team_task_items (ADR 0025); team_task_events (só INSERT), ADR 0019
mission_templates ─< mission_template_spheres, mission_template_tasks ─< mission_template_dependencies, mission_template_items (ADR 0025)
member_map_counts (contagem do dia por unidade e área, sem pessoa; #24)
activity_responses (approved) ──> points_ledger (só INSERT); step_submissions (#30, ainda não existe) lançará no mesmo livro
audit_log
```

**Uma instância por uso** (ADR 0005): o banco da Academia só tem dados da Academia. Todas as
tabelas têm **RLS habilitada**.

### Exemplo concreto da árvore (instância Academia)

| `units.path` | tipo | Quem enxerga |
|---|---|---|
| `br` | Nacional | gestor nacional |
| `br.sp` | Estado | gestor de SP (+ nacional) |
| `br.sp.zona_leste` | Região (opcional) | coordenador da região (+ SP + nacional) |
| `br.sp.zona_leste.equipe_azul` | Equipe | monitor da equipe (+ todos acima) |
| `br.sp.equipe_verde` | Equipe sem região | monitor da equipe (+ SP + nacional) |

**Equipe.** Cada aluno está em **uma** equipe (constraint), e mudar de equipe gera um
evento `member_moved` no audit_log.

**Depois da Academia (ADR 0008 §2 e ADR 0011):** a região ("incubadora") tem equipes abaixo
dela. A **casa é nacional**, fora da árvore (`houses`): cada pessoa tem um vínculo de território
aberto (`unit_members`) e um vínculo de casa aberto (`house_members`), independentes.

| `units.path` | tipo | Quem enxerga |
|---|---|---|
| `br.sp.abc` | Região (incubadora) | coordenação regional (+ SP + nacional), de qualquer casa |
| `br.sp.abc.equipe_7` | Equipe | coordenador da equipe e porta-voz da equipe |

| Papel `house_coordinator` | Quem enxerga |
|---|---|
| casa 1 em `br` | membros ativos da casa 1, com casa aceita, de todo o país |
| casa 1 em `br.sp` | membros ativos da casa 1 cujo território está em SP |
| casa 1 em `br.sp.abc` (região) | como monitor do ABC: todos os do ABC, de qualquer casa, inclusive os contatos (#582) |

**Membros da casa (#540, PR 7b):** `public.house_members_in(casa, unidade)` lista os membros ativos da casa, com vínculo de casa aberto e aceito e vínculo de território na unidade ou abaixo, só para quem tem o papel `house_coordinator` dessa casa **nessa** unidade. Devolve `profile_id`, o nome da unidade do vínculo, `accepted_at` e `has_role` (papel ativo, para a confirmação de encerrar avisar que a pessoa perde a coordenação); o nome da pessoa vem por `profile_names`. A tela encerra o vínculo por `end_house_membership` (#702), em dois passos. Nada de contato: ele fica no perfil, pelo ADR 0010.

### `access_allowlist` (ADR 0008 §1)
`id`, `email_hmac` (único), `source` (`form`, `academy`, `manual`), `added_by`, `added_at`.
O primeiro login compara o HMAC do e-mail e define `profiles.access_status`
(`pending`, `active`, `waitlisted`, `blocked`). Quem está `waitlisted` só lê o próprio perfil.
A lista importada leva todos que fizeram a Academia, com ou sem aprovação (ADR 0008 §1, #610).

- **Ninguém lê nem grava a tabela pela API** (sem grant). Tudo passa por funções do banco
  (`security definer`), chamadas pelo servidor com o JWT de quem está logado (#26):
  - `resolve_access(email_hmac)`: no primeiro login, decide só o perfil de quem chama e só a
    partir de `pending` (`active` se o HMAC está na lista e o cadastro está aberto, senão `waitlisted`; sem perfil e
    na lista, a linha nasce num dos dois estados, #701). Depois disso
    devolve o estado atual sem consultar a lista, e a função não serve para testar HMACs em
    série. Devolve só o estado, nunca dados da lista. Ao mandar para a espera, guarda o HMAC
    em `access_waitlist_hmac`. O app a chama também a cada visita de quem espera: se o cadastro abriu, libera.
  - **Espera só pelo cadastro** (#701): quem está em `waitlisted`, não `suspended`, com o HMAC guardado e na lista. Quando
    o cadastro abre (`app.registration_open()`, ver "Janelas de cadastro e de troca"), todos viram `active`, a linha de
    `access_waitlist_hmac` é apagada e o `audit_log` ganha um `registration_released` só com `item_count` (`actor_id` é a
    nacional que abriu, ou nulo se foi o calendário). A pessoa lê se é o caso dela por `waiting_for_registration()`
    (só um sim ou não). Sem gestor ativo na raiz, o primeiro acesso não espera o período (`app.first_access_open()`).
  - `import_allowlist(email_hmacs[], source)`: só o gestor (`manager`) da raiz. Recebe só HMACs
    (o servidor lê o CSV e descarta os e-mails) e grava `allowlist_imported` com a quantidade
    de HMACs distintos recebidos (não a de novos, para não revelar quem já estava). Em
    seguida **libera quem está na espera** (`waitlisted`, conta não `suspended`; nunca
    `blocked`) cujo HMAC guardado está entre os importados: `access_status` e `status` viram
    `active`, a linha sai de `access_waitlist_hmac` e cada pessoa gera um `access_granted`
    com `reason = import`. Com o cadastro fechado ninguém é liberado: a pessoa entra quando ele abrir (#701).
    Devolve `{received, promoted}`.
    A inclusão de um e-mail à mão (motivo `manual`) tem teto de 30 a cada 10 minutos por
    gestor, contado no `audit_log`; passou, `program_limit_exceeded` (#86).
  - `list_waitlist(limit, cursor, p_unit)` (paginada, mais antigos primeiro, até 200 por página; `p_unit` estreita a uma
    unidade em que quem chama é gestor, #661; sem quem espera só o cadastro abrir, #701) e
    `decide_access(profile, 'active' | 'blocked')`: o gestor com escopo
    sobre o vínculo aberto de quem espera (sem vínculo, o gestor da raiz) aprova ou bloqueia;
    cada decisão gera `access_granted` ou `access_blocked` (`reason = manual`) e apaga a linha
    de `access_waitlist_hmac`.
- Liberar (`active`) também tira a conta de `status = pending`; `suspended` não muda.
- Telas: `/coordenacao/autorizados` (envio do CSV/TXT de até 1,5 MB e 35 mil e-mails; o
  arquivo é lido em memória e só os HMACs saem do servidor; a tela mostra só
  `{received, promoted}`, até 200 números de linha sem e-mail válido e o total delas) e
  `/coordenacao/espera` (fila paginada, nome decifrado no servidor, "Liberar"/"Bloquear" com
  confirmação; nunca e-mail nem HMAC). Nome que não decifra vai para o log só com código e
  `profile_id`, e a linha não deixa liberar (bloquear continua). O atalho só aparece para
  quem tem papel de gestor ativo, por conforto: quem decide é o banco (42501).
- `block_member(email, motivo?)` e `unblock_member(email)`: o gestor bloqueia quem **já está
  ativo** (`active` → `blocked`) ou desfaz (`blocked` → `waitlisted`: a pessoa volta para a fila
  e a liberação passa de novo pela coordenação). A pessoa é achada pelo e-mail de login em
  `auth.users`. Pode quem tem escopo sobre o vínculo do alvo (`app.manages_member`), nunca sobre
  si nem sobre quem tem papel no seu nível ou acima (`app.is_outranked_by_caller`); o gestor da
  raiz também alcança `house_coordinator` e `tech_admin` na raiz (como `can_revoke_role`), e um
  gestor da raiz nunca é bloqueável. A resposta é neutra no retorno, exista ou não a conta,
  esteja ou não no escopo; só quem não é gestor ativo recebe 42501. Limite: 30 tentativas por
  hora por quem chama (bloquear e desbloquear, inclusive as sem efeito), contadas em
  `app.member_block_attempts` (só `actor_id` e `attempted_at`; apagadas com a conta e depois de
  uma hora); acima disso, erro 54000. A RLS nega o acesso já na próxima consulta
  (`is_active_member` e `is_active_profile` leem `access_status`); o cookie da pessoa é limpo no
  próximo acesso dela ao app e o token de refresh vale até expirar, sem efeito. Papéis não são
  revogados. Depois do desbloqueio, a importação da lista não libera a pessoa (não há HMAC
  guardado dela): só a fila. A busca pelo e-mail usa o índice `(instance_id, lower(email))`
  que o GoTrue já cria; `auth.users` é do GoTrue e não recebe índice nosso. Gera
  `member_blocked` (motivo opcional de lista fechada) ou `member_unblocked`. Tela:
  `/coordenacao/bloqueio` (pedido e confirmação, funciona sem JavaScript).

### `access_waitlist_hmac` (ADR 0008 §1)
`profile_id` (PK, FK `profiles` com `on delete cascade`), `email_hmac`, `created_at`. O HMAC
que a pessoa apresentou no primeiro login quando foi para a espera. RLS ligada, sem grant para
nenhum papel da API e política `using (false)`: só as funções `resolve_access`,
`import_allowlist`, `decide_access` e a liberação do cadastro (#701) leem e escrevem, e nenhuma função devolve o HMAC. Não
expõe nada novo: o e-mail da conta já está em `auth.users`, e o HMAC só serve para comparar
com a lista importada.

### `profiles`
| Coluna | Tipo | Observação |
|---|---|---|
| `id` | uuid PK | = `auth.users.id` |
| `display_name_enc` | text null | 🔒 `v1.iv.ct` (ADR 0003 §3); nulo só em perfil incompleto. O nome completo (nome e sobrenome) é obrigatório ao gravar; nomes antigos de uma palavra seguem válidos e ganham um aviso no perfil e no /inicio (#312). O banco só vê o texto cifrado e não confere |
| `municipality_code` | int FK null | IBGE; nulo só em perfil incompleto |
| `profile_completed_at` | timestamptz null | nulo = perfil **incompleto** (ADR 0017): a linha nasce no primeiro login de quem está na lista de autorizados, sem nome, município, UF nem versão do termo; `save_own_profile` completa e marca; CHECK: nome, município, UF e termo não nulos quando completo; uma linha gravada já com nome, município e termo nasce completa (trigger); `consent_at` também só é nulo enquanto incompleto (a linha incompleta não grava data de termo que não houve); trigger: nunca volta a nulo. Quem não está na lista não ganha linha até salvar o perfil |
| `state_code` | char(2) null | derivado do município (trigger; nulo em perfil incompleto); no cadastro, o aluno entra na unidade do seu estado |
| `district_code` | int null FK | distrito (código IBGE de 9 dígitos, `districts`). Chave estrangeira composta com o município: o banco recusa distrito de outro. Nulo = sem escolha ou município com um distrito só (ver `districts`) |
| `neighborhood_enc` | text null | 🔒 bairro, **opcional**, texto livre cifrado (`v1.iv.ct`, AAD `profiles.neighborhood_enc.<id>`). Sem busca nem filtro. Ver "Bairro" abaixo |
| `status` | text | `pending`, `active`, `suspended` |
| `access_status` | text | `pending`, `active`, `waitlisted`, `blocked` (ADR 0008 §1) |
| `consent_version`, `consent_at` | text null, timestamptz null | Espelho do último aceite do termo (#11), para leitura rápida; a prova é `consent_acceptances`. `save_own_profile` cria o perfil já com a versão vigente (e recusa quem não aceitou); `accept_consent` avança a versão de quem já tem perfil, e o trigger grava `consent_at`. Nenhuma outra via muda |
| `created_at`, `updated_at` | timestamptz | gravados pelo trigger |

O papel **não** fica no perfil: fica em `role_assignments`.

- **O titular** cria e edita só o próprio perfil e o próprio contato, e **só pela função
  `public.save_own_profile`** (#12), que o servidor chama com os valores já cifrados e o HMAC
  calculado no servidor. `profiles` e `profile_contacts` não têm grant de INSERT/UPDATE para a
  API. Quem está liberado (`access_status = active`) só salva o perfil depois de aceitar uma casa (`house_required`, 42501; ADR 0017); quem ainda não está liberado (espera, sem linha) segue como antes. A função grava `display_name_enc`, `municipality_code`, `district_code`, `neighborhood_enc` e o contato. Distrito que não é do município volta como erro `PT422`; município com um distrito só grava distrito nulo. Ela não
  recebe a versão do termo: cria o perfil com `consent_version = 'none'` e nunca a altera (só a
  função do aceite, #11, avança a versão, derivada no servidor). Perfil `blocked` ou com conta `suspended` não edita (mas lê o
  próprio). WhatsApp repetido volta como o retorno `duplicate_whatsapp`, sem dizer de quem é
  (o sucesso volta como `saved`). **Limite (#127):** depois de 5 repetidos na última hora, a
  função recusa qualquer salvamento da pessoa com o erro `PT429` (`too_many_attempts`), antes
  de gravar e sem consultar o índice único, igual para número livre ou já usado. Os repetidos
  ficam em `app.profile_save_attempts` (só `profile_id` e `attempted_at`, sem o número nem o
  HMAC; RLS ligada, política `using (false)` e nenhum grant para a API; as linhas de mais de
  uma hora são apagadas quando a função registra uma nova).
- **Terceiros** (escopo, via `app.can_view_profile`) só enxergam perfis com `access_status` e
  `status` = `active` (`app.is_active_profile`).
- **Quem chama também precisa estar ativo** (`app.is_active_member`): sem isso, o papel não
  vale (sem escopo, não concede nem revoga) e a pessoa não lê `unit_types`, `units`,
  `unit_members` nem `role_assignments`. Em `waitlisted` ou `blocked`, lê só o próprio perfil;
  em `pending` (ou ainda sem perfil), lê também `municipalities`, para se cadastrar.
- **Validação do texto** (nome com ao menos duas palavras de 2 letras e até 80 caracteres, WhatsApp em E.164, até 5 URLs https) fica
  no schema Zod de `src/modules/profiles/`, aplicado no servidor antes de cifrar. O banco só
  confere o formato `v<n>.<iv>.<ct>` e um teto de tamanho.

### `profile_contacts` (1:1 com `profiles`)
`profile_id` PK, `whatsapp_enc` 🔒, `whatsapp_hmac` (único, hex de 64), `social_links_enc` 🔒 null
(JSON da lista de URLs), `updated_at`.
Redes (#17): até 5 links, normalizados no servidor antes de cifrar (`src/modules/profiles/domain/social.ts`):
só `https://`, sem usuário/senha nem porta, com domínio (nada de IP ou `localhost`), até 256
caracteres; domínio em outro alfabeto fica em punycode (`xn--`), que é o que aparece na tela. Na tela,
links de rede só saem por `SocialLinkList` (texto puro com domínio, caminho, busca e fragmento,
cortado com "…" depois de 60 caracteres; `rel="noopener noreferrer nofollow"`).
Salvar o perfil sem mexer nos links os mantém: o formulário volta com eles, e um envio sem o campo
`socialLinksSent` repassa o valor cifrado guardado. Se o valor guardado não abre inteiro, o
formulário não envia esse campo (mostra um aviso) até a pessoa pedir para trocar os links.
Fica **separada** para que listagens de perfis nunca tragam contato por engano. Pela tabela,
só o próprio titular lê (RLS). O contato de outra pessoa sai só por `public.view_contact` (abaixo),
que registra cada acesso. Ideia adaptada do protótipo original Vguedess/Complexo42
(`member_contacts`).

### `contact_visibility` e "ver contato" (#119, ADR 0010)
`profile_id`, `kind` (`whatsapp`, `social`, `email`), `scope` (`none`, `team`, `team_house`),
`updated_at`; chave (`profile_id`, `kind`). Não guarda contato: só a escolha da pessoa. Sem
linha vale `none` (só a coordenação). Só o titular lê (RLS) e só ele grava, por
`public.set_contact_visibility(kind, scope)` (não se `blocked`). A escolha vale na hora.

- **`app.can_view_contact(alvo, tipo)`** permite ao titular; à coordenação do escopo (monitor
  ou manager com papel na unidade do vínculo de território aberto do alvo, ou acima dela; e o
  coordenador da casa do alvo, dentro do seu território, ADR 0011; o coordenador de casa de uma
  região conta como monitor dela e vê o de todos da região, ADR 0011 §6); e ao colega, se a escolha do
  alvo para aquele contato deixar: `team` exige vínculo aberto na **mesma equipe**;
  `team_house`, na mesma equipe ou na **mesma casa no mesmo território** (abaixo); ou ao colega
  com **pedido liberado** para aquele tipo (`contact_requests`, abaixo). Quem chama e o
  alvo precisam estar ativos. Porta-voz e admin técnico não entram. `public.contact_access`
  responde o mesmo, para os três tipos de uma vez.
- **"Mesma equipe"** (`app.shares_open_team`): unidade **ativa** de um tipo marcado com
  `unit_types.is_team` (configuração da instância; o seed marca o tipo `team`). Dividir a unidade de entrada do estado, a região ou uma equipe arquivada não faz de
  ninguém colega.
- **"Mesma casa"** (`app.shares_open_house`): a mesma casa nacional, com os dois vínculos de casa abertos,
  aceitos **há pelo menos 7 dias**, e o **mesmo território mais próximo**
  (`app.home_territory`: a região do vínculo de equipe, ou o estado se não houver região). Sem
  vínculo de território, a casa sozinha não dá acesso.
- **"Mesma casa"** fica só em `app.shares_open_house`, e "o coordenador da casa conta como
  coordenação" só em `app.is_house_coordinator_of` (sobre `house_members` e
  `role_assignments.house_key`, ADR 0011). Nenhuma das auxiliares é chamável pela API.
- **`public.view_contact(alvo, tipo)`** é a única leitura do contato de terceiros, um tipo por
  chamada: aplica a regra e devolve o valor guardado (WhatsApp e redes cifrados, para o servidor
  decifrar; o e-mail lido de `auth.users`). Grava `contact_viewed` (quem, de quem, o tipo,
  quando; nunca o valor) só quando há valor, e uma vez só se o mesmo ator vê o mesmo tipo da
  mesma pessoa em 10 minutos. Negado: erro 42501, sem registro. O titular lê o próprio sem
  registro. **Limite:** 60 pessoas distintas por hora por quem chama (erro 54000; rever quem já
  entrou na conta da hora não gasta o limite), contado no `audit_log` pelo índice
  `(actor_id, event, created_at)`, com lock por quem chama.
- **`public.list_contact_views()`**: os 200 acessos mais recentes ao contato de quem chama, com o
  nome cifrado de quem viu. O id de quem viu vem junto porque é o AAD da decifragem; o servidor
  decifra e a tela e o arquivo mostram só o nome. Limite conhecido: quem chama a RPC direto vê
  o id (aceito: a pessoa já tem o direito de saber quem viu). Tela "Quem vê meu contato"
  (`/conta/contato`).

### `contact_requests`: pedido de contato (#534)
`id`, `requester_id` (quem pede), `owner_id` (o dono do contato), `team_id` (a equipe em comum
no pedido), `status` (`pending`, `granted`, `refused`, `revoked`), `kinds` (os tipos liberados:
`whatsapp`, `social`, `email`; vazio fora de `granted`), `created_at`, `decided_at`. Não guarda
contato nem texto livre: só controla o acesso. Nada é visível por padrão. Convive com
`contact_visibility`: o `scope` libera para a equipe toda; o pedido, para uma pessoa só.
- **Pedir** (`public.request_contact(dono, equipe)`): as duas pontas ativas e com vínculo aberto
  na mesma equipe ativa, e não a si mesmo (senão `PT422`, sem dizer por quê). A tela usa
  `public.request_contact(dono)`, que pega a equipe aberta de quem pede (só há uma).
- **Recusa silenciosa** (revisão do #585): todo pedido não liberado **expira 7 dias depois de
  feito**. Até lá, pedir de novo dá `PT409`, esteja ele pendente, recusado ou revogado; para quem
  pediu, recusado aparece como pendente. Recusar, ignorar e esperar são iguais para ele. Um
  liberado por par e equipe (índice); o pendente é único pela função.
- **Decidir** (`public.decide_contact_request(id, liberar, tipos)`): só o dono, só pendente no
  prazo (senão `PT409`); liberar exige ao menos um tipo. **Revogar**
  (`public.revoke_contact_request(id)`): só o dono, só o liberado (o pendente se recusa); o novo
  pedido segue o prazo do pedido original.
- **Sair da equipe revoga:** fechar o vínculo de equipe de qualquer das pontas, ou arquivar a
  equipe, encerra os liberados e os não liberados no prazo (pendentes e recusados, iguais para quem
  pediu) dela (gatilhos). A regra de leitura também
  confere o vínculo aberto das duas pontas na equipe do pedido; voltar à equipe não restaura.
- **Quem lê:** a tabela, só o dono (RLS). Quem pediu vê só `public.contact_request_state(dono)`:
  `none`, `pending` (no prazo, pendente ou recusado), `granted` (com os tipos) ou `not_granted`
  (expirado ou revogado), se pode pedir agora e, no revogado ainda no prazo, a partir de quando
  (`retry_at`, a data do próprio pedido + 7 dias); nunca a data da decisão nem a recusa. A lista do
  dono recolhe os já liberados num grupo quando há pedido por decidir. Ninguém grava pela
  API: só as funções acima.
- **Excluir a conta** apaga os pedidos (FK `cascade` nas duas pontas).
- **Telas:** no perfil do colega (`/pessoas/[id]`), o cartão "Pedido de contato" (pedir, aguardando,
  liberado com os tipos, não liberado); em "Quem vê meu contato" (`/conta/contato`), os pedidos
  recebidos no prazo e os liberados, com liberar (marcando os tipos), recusar e deixar de liberar.

### `team_swap_requests`: pedido de troca de equipe (#607, ADR 0016 item 9)
`id`, `profile_id` (quem pede), `from_team_id` (a equipe em que estava), `to_team_id` (a pedida;
nulo = "qualquer outra"), `status` (`pending`, `approved`, `moved`, `refused`, `cancelled`,
`expired`, `closed`), `created_at`, `closed_at`. Sem texto livre: só equipes e datas.
- **Pedir** (`public.request_team_swap(equipe)`): só na janela de troca (senão `C7605`), membro
  ativo numa equipe ativa, para outra equipe ativa com o mesmo pai que o aceite
  (`app.team_accepts`), ou "qualquer outra"; senão `PT422`, sem dizer por quê. Um pedido aberto
  por pessoa (índice; o segundo dá `PT409`). A tela lê `public.my_team_swap()`: a janela (aberta?
  até quando, no automático), a equipe atual, as opções e o último pedido. **Desistir**:
  `public.cancel_team_swap()`.
- **Decidir** (`public.decide_team_swap(id, ação, equipe)`): a gestão (papel manager; não o
  monitor, que desde a #583 inclui o líder de casa da região) com alcance sobre a equipe atual
  (`app.manages_team_swap`), não a própria pessoa. `approve` leva para a pedida, `move` para outra
  equipe, que também tem de estar no alcance de quem decide, e `refuse` recusa.
  Aprovar e mover passam por `add_team_members` (teto, região, `member_moved`). Fora do alcance,
  `PT422`; já fechado, `PT409`. A fila é `public.team_swaps_to_decide()`.
- **Fecha sozinho:** com a janela fechada, o pendente expira, e com ela aberta, o feito antes da
  abertura atual (fechar e reabrir; `app.swap_window_opened_at`). Enquanto a janela não fecha, a
  abertura não muda: trocar o modo ou adiar as datas não expira pedido.
  Cada função expira antes de agir; sem tarefa agendada. Se a pessoa sai da equipe por outro
  caminho, fecha (`closed`, gatilho).
- **Quem lê:** a tabela, a própria pessoa e quem decide (a gestão com alcance sobre a equipe atual; RLS).
  Ninguém grava pela API. Eventos `team_swap_*` no `audit_log`, com a pessoa como alvo.
- **Exportação** (`export_own_data`, `team_swap_requests`): os próprios pedidos, com o nome das equipes, a
  situação e as datas.
- **Excluir a conta** apaga os pedidos (FK `cascade`).
- **Telas:** o membro, em "Trocar de equipe" (`/tarefas/troca-de-equipe`; aviso com link no Início na
  janela aberta ou com pedido aguardando): a janela e até quando, a equipe atual, o pedido aguardando
  com o que acontece depois e "Cancelar pedido", o resultado do último. A gestão, em "Equipes"
  (`/coordenacao/equipes`): os pedidos, no topo quando há algum, com aprovar, recusar e mover.

## Para fazer agora (#678)

`public.coordination_pending()` devolve, por fila, só **quantos** itens esperam por quem chama (espera de liberação,
denúncias, entregas para aprovar, turmas, trocas de equipe, pedidos de remanejamento, trilhas que só a Nacional confere, habilidades sugeridas), com o mesmo recorte de cada fila.
Nenhum dado pessoal sai dela, e nada novo é guardado.

### `problem_reports`: "Reportar problema" (#604)
Texto livre que a própria pessoa escreve pelo botão do fim de toda tela logada, para avisar de um problema sem precisar do GitHub. A triagem é manual; nenhuma issue é criada sozinha.

| Campo | O que é |
|---|---|
| `reporter_id` | quem escreveu (vem da sessão) |
| `route` | o caminho da tela, **sem** query string, fragmento nem identificadores (uuid, e-mail e token viram `[id]`); nunca há captura de imagem |
| `message` | texto livre, 1 a 1000 caracteres; a tela avisa para não escrever dado pessoal de terceiros |
| `status`, `created_at`, `handled_at`, `handled_by` | preenchidos pelo banco |
| `about_id` | só no relato de uma denúncia de mensagem (ADR 0023): contra quem é; essa pessoa não vê nem trata o relato, mesmo sendo `tech_admin`, e a coluna não é legível pela API |

- **RLS:** cada um só cria o próprio relato; **só o `tech_admin`** lê a fila (com o nome de quem escreveu) e marca como tratado. Nem o próprio autor relê pela API.
- **Limite:** 5 relatos por pessoa por hora. A mensagem nunca vai para log (R11). Não é cifrada (R13 cobre nome, WhatsApp e redes).
- **Direitos:** sai em "Baixar meus dados" (formato 17) e **Excluir a conta** apaga (`cascade`); quem tratou vira nulo.
- **Retenção:** até a exclusão da conta (decisão de 2026-12-16, #604).

### Mensagens diretas (ADR 0023)
Texto entre duas pessoas, apagado 180 dias depois do envio. Ligado por `app.messages_enabled()` e `messages.enabled`; as telas leem a outra pessoa por `message_peer` e `blocked_members` (só nome e casa). Regras e telas em
[`adr/0023-mensagens-diretas.md`](adr/0023-mensagens-diretas.md).

| Tabela | Campos | Quem lê |
|---|---|---|
| `conversations` | `id`, `started_by`, `created_at` | os participantes |
| `conversation_participants` | `conversation_id`, `profile_id`, `peer_id`, `last_message_at` | só a própria linha (a caixa de entrada) |
| `messages` | `id`, `conversation_id`, `sender_id`, `body_enc` 🔒, `created_at`, `read_at`, `erased_at` | participante, menos o que apagou e o vencido; a coordenação só a conversa denunciada, com motivo e auditoria |
| `message_retained` | `message_id`, `body_enc` 🔒, `retained_at` | ninguém direto; o apagado para os dois, por 7 dias, só pela denúncia |
| `message_hidden` | `message_id`, `profile_id`, `reason` | só o dono |
| `message_blocks` | `blocker_id`, `blocked_id`, `created_at` | só quem bloqueou |
| `message_reports` | `id`, `conversation_id`, `message_id` (nulo na denúncia da conversa), `reason`, `reporter_id`, `reported_id`, `problem_report_id`, `status`, `created_at`, `resolved_at`, `resolved_by` | ninguém direto; só as funções da denúncia |

- **Escrita:** só funções `security definer`.
- **Guarda:** 180 dias; a conversa e os participantes sem mensagem são apagados; a denúncia, 180 dias depois de
  fechada. Denúncia aberta segura o texto por no máximo 180 dias. A conversa fica enquanto tiver denúncia ou texto nos 7
  dias, mesmo sem autor nem participante.
- **Excluir a conta:** as mensagens enviadas **ficam** na caixa do outro, de "Conta excluída" (exceção à regra de
  apagar texto livre, abaixo); `sender_id`, `peer_id`, `started_by`, `reporter_id`, `reported_id` e `resolved_by` viram
  nulos; a caixa, os bloqueios e as marcas da pessoa somem (`cascade`).
- **"Baixar meus dados":** as mensagens visíveis na caixa, quem a pessoa bloqueou e as denúncias que fez (formato 22).
- **Busca de destinatário:** `app.message_search_attempts` guarda só quem buscou e quando, por um dia (limite).
- **Auditoria:** `reported_conversation_opened` e `message_report_resolved` (`target_id` = a denúncia), lidos só pela
  coordenação nacional.

### `municipalities` e `districts` (referência pública, só leitura)
`municipalities`: `code` (IBGE, 7 dígitos), `name`, `state_code`, `metro_region` (ex.: `rmsp`).
Todos os municípios da API de localidades do IBGE (5.571 registros na consulta de 2026-11-27).
`metro_region` só está preenchida nos 39 da Região Metropolitana de São Paulo: a API de regiões
metropolitanas lista 39 municípios em mais de uma região e a coluna guarda uma chave só.

`districts`: `code` (IBGE, 9 dígitos: os 7 primeiros são o município), `municipality_code`, `name`.
Todos os distritos do IBGE (10.751). Em 3.332 municípios o único distrito é a sede: ali o
formulário **esconde a escolha** e o perfil grava `district_code` nulo (o distrito seria o
próprio município; `save_own_profile` aplica a regra, não só a tela).

As duas são dado público, sem dado pessoal, com a mesma RLS: lê quem está logado e não está na
espera nem bloqueado; escrita só por migration. Vêm de migrations **geradas** por
`npm run db:gen-localities` (`scripts/generate-localities-sql.mjs`), que cita a URL e a data da
consulta no cabeçalho; para atualizar, rode o script e crie uma migration nova com a diferença.
O formulário do perfil carrega as cidades **por UF** (o maior estado tem 853), nunca as 5.570.

**Bairro** (#179, decisão do gestor em 2026-11-27) é opcional e **texto livre**, porque não há base
oficial nacional de bairros. Como texto livre pode virar endereço, é **dado pessoal**: só existe
cifrado (`profiles.neighborhood_enc`, ADR 0003), o banco recusa texto puro, e não há busca nem
filtro por bairro. O servidor valida antes de cifrar: 2 a 60 caracteres (letras, números, espaço,
hífen, apóstrofo e ponto), sem espaços nas pontas, espaços internos colapsados; o formulário pede
"não informe rua nem número". Quem já vê o perfil (`can_view_profile`) o vê pelo servidor, que
decifra; hoje nenhuma tela de terceiros o mostra. Vai no arquivo de exportação (`bairro`) e some
com a conta (cascata).

### `profile_background` (#304)
1:1 com `profiles` (`profile_id` PK, FK `on delete cascade`), no molde de `profile_contacts`: formação e atividade ficam fora de `profiles` para que listagens de perfis nunca as tragam por engano.

| Coluna | Tipo | Observação |
|---|---|---|
| `education_level_enc` | text null | 🔒 nível: um de `elementary`, `high_school`, `college_incomplete`, `college_complete`, `postgraduate`. A lista é validada no servidor (Zod); o banco só confere o formato cifrado |
| `education_detail_enc` | text null | 🔒 "qual?" (curso ou área), texto livre de 2 a 80 caracteres; só guardado quando o nível é superior ou pós |
| `occupation_enc` | text null | 🔒 atividade profissional, texto livre de 2 a 80 caracteres, independente da formação |
| `updated_at` | timestamptz | gravado pelo trigger |

AAD de cada valor: `profile_background.<coluna>.<profile_id>`. Tudo opcional: vazio vira `null`. RLS: o dono
lê e grava a própria linha (`app.can_edit_profile`); monitor e gestor do escopo leem a de membro `active`
(`app.can_view_background`, a mesma regra do contato); porta-voz, admin técnico e quem está fora do escopo não leem.
Sem busca nem filtro por formação ou atividade: se a busca de membros (#23) precisar filtrar por nível, será
preciso rever a cifra de `education_level` (lista fechada, onde um índice cego bastaria). Vai no arquivo de
exportação (`formacaoEAtividade`) e some com a conta (cascata).

### `profile_academy_years` (#397)
Turmas declaradas no programa: **uma linha por ano declarado**, em tabela própria (1:N) porque cada ano tem a sua decisão, e a
decisão da coordenação não pode morar num valor que a própria pessoa escreve.

| Coluna | Tipo | Observação |
|---|---|---|
| `profile_id` | uuid | FK `profiles`, `on delete cascade` (some com a conta) |
| `year_hmac` | text | índice cego do ano (HMAC do id da pessoa e do ano, 64 hex): o banco acha o ano sem saber qual é, e o mesmo ano em duas contas dá índices diferentes. Chave primária junto com `profile_id` |
| `year_enc` | text | 🔒 o ano, cifrado (AAD `profile_academy_years.year_enc.<profile_id>`); validado só no servidor, que é quem vê o ano: precisa estar nas turmas de `config/`, sem repetir |
| `state` | text | `pending`, `approved` ou `refused`, **em claro** de propósito: diz só "esta linha espera decisão" e não revela o ano |
| `declared_at`, `decided_at`, `decided_by` | | quando foi declarado e decidido, e por quem (`decided_by` sem FK, como `audit_log.actor_id`) |

**Quem escreve o quê.** Ninguém escreve a tabela direto. A pessoa chama `set_my_academy(anos)` e só diz **quais** anos declara
(índice cego e ano cifrado de cada um): o banco mantém as linhas que já existem **com a decisão delas**, cria as novas como pendentes
e apaga as retiradas; a situação ela nunca manda. A coordenação nacional (`app.manages_root()`) decide **cada ano separadamente** com
`decide_academy(perfil, índice do ano, aprova)`, e só um ano ainda **pendente** (já decidido, retirado ou inexistente dá `P0002`, no servidor
`not_pending`; é a proteção contra corrida). `list_academy_pending()` é a fila, um item por ano pendente. Consequências: **repetir uma lista
antiga não restaura aprovação nem desfaz recusa**; retirar um ano e marcá-lo de novo o faz voltar pendente; "quantas vezes" é a contagem dos
anos **aprovados**; apagar tudo ("não") e substituir uma lista que não abre (chave trocada) funcionam, porque o índice novo troca as linhas
antigas. **Por que o ano é cifrado e só `state` é claro:** o ano diz que a pessoa participou e quando, o mesmo tipo de dado que a formação e a
atividade; `state` sozinho não diz qual ano, e o índice cego só identifica. O custo é o servidor decifrar na fila, como já faz com o nome.
**Auditoria:** cada decisão grava `academy_approved` ou `academy_refused` com quem decidiu e o perfil (`target_id`), **sem o ano** (padrão do
projeto: não copiar o dado pessoal para o rastro); o rastro vale mesmo que a pessoa retire o ano depois e a linha suma. RLS: o dono e a
coordenação do escopo leem (`app.can_view_background`); anon e quem está fora do escopo não leem. **Termo de consentimento:** o texto atual
cobre "habilidades e formação" e "acompanhar sua participação", mas não cita a participação anterior; fica registrado aqui em vez de mudar o
termo.

**Busca por turma (#519).** O índice cego é por pessoa, então o banco não filtra por ano sozinho: `academy_cohort_candidates(p_search)`
entrega (pessoa, índice) só dos anos **aprovados** de quem quem chama já pode ler (`app.can_view_background`, em conjunto), o
servidor calcula o índice das turmas pedidas e passa às buscas só os ids (`p_cohort`), que apenas **estreitam** o escopo. Nada é
decifrado. Descartado um índice igual para todos: são poucos anos, e quem lesse o banco agruparia as turmas e deduziria o ano.
A função recusa quem já fez as 60 buscas da hora **antes** de varrer, e cada leitura grava `cohort_candidates_read` (só o
ator; 60 por hora, o que limita também a chamada direta).
A turma pedida não vai para a auditoria nem para o log; na URL é um filtro como a UF. Da URL, o servidor só considera os anos
das turmas configuradas.

Vai na exportação (`participacaoAnterior`: cada ano com a situação e a data da decisão, e `vezesAprovadas`) e some com a conta.

### `profile_photos` (#308)
1:1 com `profiles` (`profile_id` PK, FK `on delete cascade`). O servidor de produção **não roda o serviço `storage`** (ADR 0009), então a miniatura mora cifrada no banco, e não num bucket.

| Coluna | Tipo | Observação |
|---|---|---|
| `photo_enc` | text | 🔒 a miniatura (WebP, 192 x 256 px, normalmente ~20 KB e no máximo 40 KB) em base64, cifrada (`v1.iv.ct`, AAD `profile_photos.photo_enc.<profile_id>`); CHECK de formato e de tamanho (65 536 caracteres) |
| `updated_at` | timestamptz | gravado pelo trigger |

O servidor recebe JPEG, PNG ou WebP (confere pelos bytes, até 2 MB e um teto de pixels contra bomba de
descompressão), aplica a orientação, recorta em 3:4, reduz, converte para WebP **sem metadados** e descarta o
original (nunca vai ao banco, ao disco nem ao log). Só a função `save_own_photo(p_photo_enc)` grava (o dono não
tem INSERT/UPDATE direto): ela confere `app.can_edit_profile` e o formato. O limite de **10 envios por hora** por
pessoa é de `reserve_photo_upload()` (`PT429`, contador em `app.photo_upload_attempts`, sem dado da imagem), que o
servidor chama **antes** de converter: até a imagem pesada ou quebrada consome a cota. RLS: o dono lê e **apaga** a
própria linha; todo membro ativo lê a de perfil ativo (`app.can_view_photo`); ninguém mais. A leitura é só pela
rota `/foto/<id>` do servidor, com o JWT de quem pede (R14): decifra e devolve `image/webp` com
`Cache-Control: private, no-store` e `X-Robots-Tag: noindex`; sem permissão responde 404, igual a "sem foto".
Com `profile.photoEnabled` em `false`, o envio (`/conta/dados/foto`), a remoção e a leitura (`/foto/<id>`) respondem 404: nada de foto em lugar nenhum. Vai no arquivo de
exportação (`foto`, base64) e some com a conta (cascata).

### `unit_types`, `units` e `unit_members` (ADR 0005)
`unit_types`: `id`, `key`, `label`, `level`, `is_team` (os membros são colegas de equipe, ADR 0010)
(rótulos configuráveis por instância). A interface lê o rótulo daqui (`readUnitTypeLabels`, módulo `instance`), nunca de texto fixo (R17).
`units`: `id`, `type_id`, `parent_id`, `slug` (rótulo do nó no `path`: `a-z`, `0-9`, `_`),
`name`, `path` (ltree, índice GiST, mantido por trigger a partir de `parent_id` e `slug`),
`state_code` null (marca a unidade que recebe quem se cadastra no estado; única por UF), `motto` null (≤ 80), `colors` (2 a 3 hex: a
"bandeira"), `logo_path` null + `logo_status` (`pending`, `approved`, `rejected`),
`public_links` (redes **da equipe**, até 5 URLs https), `starts_on`/`ends_on` null,
`status`, `coverage_first_set_at` null (região: quando ganhou a primeira área em `unit_coverage`; gravada por gatilho e
nunca apagada, #541). Logo só PNG/JPEG/WebP ≤ 512 KB, **nunca SVG** (ADR 0006 §2).
`unit_members`: `unit_id`, `profile_id`, `member_role` (`lead`, `member`), `joined_at`,
`left_at` null, `left_reason` null, `ended_by` null. É o vínculo de **território** (estado,
região, equipe). Mover alguém encerra o vínculo (não apaga): é o **histórico** da pessoa (ADR
0007 §2). Índice único parcial: um vínculo aberto por pessoa. A casa não é unidade (ADR 0011).

- **`ended_by`**: quem encerrou o vínculo (quem gravou `left_at`, por trigger; nulo quando foi
  operação direta no banco).
- **`left_reason`** (#69): por que acabou, em código: `moved` (foi para outra unidade), `removed`
  (a coordenação tirou da equipe; volta à unidade do estado) ou `unknown` (antes do #69, ou fechado
  sem dizer). Aberto ⇔ sem motivo (restrição do banco). As funções que fecham vínculo gravam o
  motivo; um gatilho põe `unknown` em quem não diz. Vai no "Baixar meus dados".
- **Histórico (`person_history`, #69)**: as unidades da pessoa por período, com o porta-voz de
  cada período (o papel `spokesperson` ativo naquela unidade naquelas datas). Só para monitor ou
  gestor com escopo sobre alguma unidade do histórico. Cada período fora do escopo de quem chama
  vem só com as datas, e só o dia (sem hora, em Brasília), como "outra equipe" (sem nome, motivo
  nem porta-voz): quem coordena a equipe antiga não descobre para onde a pessoa foi, nem liga duas
  pessoas movidas juntas pelo instante exato. Porta-voz, coordenador de casa, membro e a
  própria pessoa recebem 42501. Tela: `/coordenacao/pessoas/[uuid]/historico`.

### `unit_coverage`: as áreas de cada região (ADR 0020, #528)
`unit_id` (a região), `municipality_code`, `district_code` null (nulo: o município inteiro), `created_at`. Quem alterou fica no `audit_log`. A coordenação estadual desenha as regiões do estado marcando municípios e distritos.
Não guarda dado pessoal.

- **Uma área, uma região:** índices únicos parciais, um para o município inteiro e outro para o distrito.
- **O distrito prevalece** (`app.covering_unit(município, distrito)`): o distrito coberto vence o município.
  Sem distrito coberto vale o município. Sem nada, a área não tem região e a pessoa fica no estado. Se só
  parte dos distritos de um município está coberta e a pessoa não escolheu distrito, ela fica no estado.
- **A região** é uma unidade ativa logo abaixo de um estado, que não é equipe. Ela só cobre áreas da UF desse
  estado (gatilho). Região com áreas não se arquiva (`PT422 region_has_coverage`), nem com gente (vínculo aberto,
  `PT409 region_has_members`) ou equipe ativa (`PT409 region_has_teams`): primeiro se movem as pessoas e as equipes.
  Quem cria é `create_region(estado, nome)`, com a mesma regra de `app.can_set_coverage` (o manager do estado ou o
  nacional). O nome tem de 2 a 80 caracteres, sem caractere invisível (o NBSP conta como espaço), e não repete o de
  outra região ativa do estado, comparado sem caixa, acentos e espaços repetidos (`PT409 region_name_taken`). O slug
  é único no estado. A criação grava `region_created` (`target_id` é a região).
  A tela é `/coordenacao/regioes`: cria a região e nomeia quem a coordena pelo `grant_role_by_email` (papel `manager`
  na região). Quem digita o próprio e-mail vê que a nacional faz essa nomeação; para outro e-mail a resposta é neutra.
  A página da região lista quem já a coordena e marca as áreas com busca (município inteiro ou distritos). A prévia
  (`p_dry_run`) mostra as equipes que mudam de unidade pelo nome (de → para, `moved_teams`) e, para cada equipe mista,
  só as decisões que o banco devolve em `targets`; o Salvar vem logo depois. Por último, quantos moram na área
  (`region_members`, inclusive quem está em equipe): à vista só esta região, o estado e as regiões que perdem área no
  pedido, mesmo com zero (`losing_units` do resumo, #576); as outras ficam em "Outras regiões", fechado e sem as linhas
  com zero (#574). Escolher uma decisão refaz a prévia (debounce de 400 ms: escolhas seguidas viram uma chamada).
  Marcar o município inteiro desmarca os distritos dele, e marcar um distrito tira o município inteiro. Salvar só
  habilita quando o pedido (áreas e decisões) é o da última prévia bem-sucedida; recusado (PT409, PT422), a tela limpa
  as decisões, refaz a prévia e avisa que a situação mudou.
  No estado com mapa desenhado (hoje SP), a página do estado tem o **mapa das regiões** (#541): pincel por região e
  Apagar, a capital dividida por distrito, zoom e uma lista com busca que muda junto com o mapa. Cada mudança refaz a
  prévia de `set_state_coverage` com todas as regiões do estado (debounce de 500 ms), com as equipes que mudam pelo
  nome; Salvar grava tudo numa chamada
  e Desfazer volta à última gravação. O desenho sai pronto do servidor; o navegador só recebe as cores e o clique.
  O pedido leva a versão da base que a página leu (`state_coverage_version`, lida antes das áreas). Se outra aba ou
  pessoa mudou o estado, a prévia ou o Salvar é recusado (`PT409 coverage_stale`), a tela avisa e recarrega a base.
- **Quem escreve:** só `set_region_coverage(região, municípios[], distritos[])`, que grava a lista inteira
  da região. A área que estava em outra região do estado passa para esta. Só o `manager` com escopo sobre
  o estado da região pode chamar, ou seja, o estadual ou o nacional (`app.can_set_coverage`). O coordenador
  da própria região não redesenha. Cada chamada grava `region_coverage_changed` no `audit_log`, só com ids
  e contagens (`to_unit_id` e `item_count`, mais um evento com `from_unit_id` por região que perdeu áreas),
  nunca pessoa ou texto.
- **Várias regiões de uma vez** (#541, o mapa do estado): `set_state_coverage(estado, regiões, versão, decisões, prévia)`, com
  `p_regions` = `{região: {municipalities: [], districts: []}}`. Grava a lista de cada região do pedido e realoca uma
  vez, numa transação só: mesma trava, mesmas regras e mesmo resumo de `set_region_coverage`, mais `regions` (quantas
  áreas cada região do pedido passa a ter). Cada região tem de ser filha do estado e o chamador tem de poder redesenhá-la
  (`app.can_set_coverage`). Área em duas regiões do pedido, ou pedido sem região, é recusado (`PT422`). O limite de
  2000 áreas (`app.coverage_max_areas()`) vale por chamada: em `set_region_coverage`, para a região; em
  `set_state_coverage`, para a soma das regiões do pedido (`PT422 coverage_area_invalid`). O município inteiro junto
  com distrito dele na mesma região é recusado nas duas (`PT422 coverage_area_overlap`); em regiões diferentes vale (o
  distrito prevalece). As regiões do pedido são
  gravadas em ordem de id. Os eventos `region_coverage_changed` com `from_unit_id` saem da foto de antes da gravação,
  um por par (região que ganha, região que perde), em ordem de id: a troca de áreas entre duas regiões do pedido
  registra os dois lados.
  - **Base velha:** `p_expected_version` é a versão da cobertura do estado (`state_coverage_version(estado)`, um md5 de
    todas as áreas da UF e de quem as cobre; só o `manager` do estado ou acima a lê). Com a trava tomada, se a versão de
    agora for outra, a chamada é recusada (`PT409 coverage_stale`), inclusive na prévia. O resumo traz `version`, a da
    base depois da chamada; a tela a adota só depois de salvar.
- **RLS:** lê quem coordena a região ou acima (`app.can_manage_unit`). Ninguém grava direto.
- **Alocação** (gatilho do perfil): ao concluir o perfil e a cada troca de município ou distrito, quem está no estado
  ou numa região vai para a unidade da sua área (região que cobre, ou o estado), com `member_moved`. Quem está em
  equipe continua nela, mesmo que a cidade nova seja de outra região (a equipe fica mista).
- **Mudança de cobertura** (`set_region_coverage` e `set_state_coverage`, com `p_team_decisions` e `p_dry_run`, devolvem um resumo):
  - **Trava:** uma gravação por estado de cada vez (`pg_advisory_xact_lock`). A lista igual à atual não grava nada.
  - **Membros:** quem está no estado ou numa região vai para a unidade da sua área (`member_moved`, histórico `moved`).
  - **Região que nunca teve área** (`coverage_first_set_at` nulo e sem linha em `unit_coverage`; o contrário é
    `app.region_is_drawn`): não perde nada para o estado. Quem está direto nela e não é coberto fica; a equipe dela só
    se move se algum integrante for coberto por outra região, e quem não é coberto conta como da própria região (não do
    estado). Assim, o primeiro Salvar de uma região não esvazia as outras regiões do estado que ainda não têm área. As
    equipes dessa região aceitam gente do estado inteiro (`app.team_accepts`).
  - **Região esvaziada** (#541): a que já teve área e ficou sem nenhuma conta como desenhada. Quem está direto nela e
    não é coberto volta para a unidade do estado, como em qualquer área sem região.
  - **Equipe regional:** se todos os membros ficam cobertos por outra unidade, a equipe passa para ela (`team_moved`:
    `target_id` é a equipe; `from_unit_id`/`to_unit_id`, o pai antigo e o novo).
  - **Equipe que ficaria mista:** pede decisão em `p_team_decisions` (`{equipe: unidade}`), ou a gravação é recusada
    (`PT409`). A unidade pode ser o estado (a equipe sobe e ninguém sai), a própria região se ela nunca teve área (a
    equipe fica e ninguém sai) ou uma região do estado (quem não é coberto por ela sai da equipe e vai para a sua área). A equipe que já era mista só aparece no aviso (`decision_required`
    falso).
  - **Resumo:** em `set_region_coverage`, `losing_units` (as outras regiões que perdem área no pedido: as do laço que
    audita a perda em `app.write_region_coverage`, #576); `members_moved` (e, deles, `members_to_state`: quantos voltam para a unidade do estado), `teams_moved`,
    `moved_teams` (`[{team, from, to}]`, as equipes que mudam de unidade), `mixed_teams` (cada uma com `targets`, as
    decisões válidas: o estado, a própria região se ela nunca teve área, e as regiões do estado que cobrem algum
    integrante) e, só na prévia, `region_members` (quantos membros do estado cada região ativa e o próprio estado passam
    a ter, pela área; quem não é coberto e está numa região que nunca teve área, direto ou em equipe dela, conta para ela).
  - **Prévia:** com `p_dry_run`, grava as áreas e as equipes, só conta as pessoas que mudam (`app.state_member_moves`,
    sem gravar os vínculos nem a auditoria delas), devolve o resumo e desfaz. O resumo é o do Salvar, mais
    `region_members` (#555, #536).
- **Onde a equipe fica** (ADR 0020 §6): `create_team` usa `app.can_create_team_under` (sob a raiz, só o gestor
  nacional; sob o estado, só o manager do estado; sob a região, quem a coordena). `add_team_members` usa
  `app.team_accepts`: a equipe regional só aceita quem a região cobre, a estadual quem é do estado, a nacional todos.
  Região ainda sem áreas só exige que a pessoa seja do estado da região. A decisão sobre equipe mista só vale para o
  estado, a própria região (se ela não tem área) ou uma região do mesmo estado que cobre algum integrante. O gatilho do perfil, `add_team_members` e
  `remove_team_member` tomam a trava compartilhada do estado da pessoa; as duas funções a tomam antes de travar a
  equipe, na mesma ordem da gravação, para não haver deadlock.
- **Visibilidade pela área** (ADR 0020 §8): quem está em equipe estadual ou nacional tem uma unidade de área,
  `app.coverage_region_of(pessoa)` (a região que a cobre, ou o estado). Ela é o segundo caminho de escopo
  (`app.has_area_scope_over`), ao lado do vínculo aberto, em `can_view_profile`, `visible_people` (e na RLS de
  `profiles` e nas buscas), `can_view_contact`, `contact_access`, `can_view_background`,
  `coordinates_house_in_territory` e `academy_cohort_candidates`. As funções em conjunto usam
  `app.area_of_team_members()`, que só passa por quem está nessas equipes, pelo índice. Na leitura do `audit_log`
  entra `app.follows_member` (`manages_member` mais a área). As ações não mudam: `manages_member` (bloquear,
  desbloquear, decidir acesso, conceder papel por e-mail) e `can_manage_house_member` (que usa
  `app.coordinates_house_by_link`) seguem só pelo vínculo.

### `profile_region_overrides`: remanejamento (ADR 0028, #743; `20261218500000`)
`profile_id` (PK), `unit_id` (uma região ou um estado ativo), `set_by`, `set_at`. Sem dado pessoal novo. RLS sem
política e sem acesso direto: só `public.relocate_person` grava e só as funções leem.

- **A exceção fica acima da cobertura:** `app.home_unit(pessoa)` = a exceção (se a unidade está ativa) ou a cobertura
  pelo endereço (`app.address_unit`: a região que cobre, ou o estado). Ela vale no gatilho do município, em
  `app.team_accepts` (com exceção, a equipe regional só da região escolhida e a estadual só do estado dela), na área
  (`app.coverage_region_of`), na realocação e na prévia (`app.state_member_moves`, `app.reallocate_state`,
  `region_members` pela UF da exceção), na equipe mista (`app.regional_team_targets`), no mapa (quem tem exceção não
  entra nas contagens por município ou distrito) e na saída de equipe (`remove_team_member` devolve à unidade da
  exceção). Mudar de cidade não a desfaz.
- **Quem remaneja** (`relocate_person(pessoa, destino)`): dentro do estado, o `manager` com escopo na origem e no
  destino; entre estados, só a Nacional (`42501` para os demais e para si mesmo). O destino é uma região ou um estado
  ativo, nunca equipe nem a unidade atual; a pessoa está ativa e tem vínculo aberto (`22023`). Papel ativo na origem ou
  abaixo dela recusa com `22023` e a mensagem `role_at_origin:<papel>` (a autoridade revoga antes).
- **Efeitos:** de volta à unidade da cobertura, a exceção é apagada; senão, gravada. A equipe que continua aceitando a
  pessoa (`team_accepts` com a exceção nova, como a estadual do mesmo estado ou a nacional) fica. Senão, o vínculo
  aberto fecha (`left_reason` `moved`, `ended_by` = quem remanejou; as tarefas abertas na equipe seguem
  `release_team_work`) e abre um no destino. A casa não muda. Grava `member_relocated`.
- **Região arquivada:** `tg_units_archive_with_coverage` apaga as exceções que apontam para ela e grava um
  `member_relocated` por pessoa, da região para a unidade da cobertura, com o ator do arquivamento. Esvaziar a
  cobertura não apaga a exceção.
- **Aviso:** `public.my_relocation()` devolve à própria pessoa o último remanejamento dos últimos 14 dias (nome da
  unidade de destino e data), sem quem remanejou.
- **Tela** (`/coordenacao/pessoas/[id]/remanejar`, `20261218600000`): `public.relocation_options(pessoa)` devolve, só a
  quem pode remanejá-la (senão nulo, e a página dá 404), o nome cifrado, a unidade atual, o papel que impede e os
  destinos (as regiões e os estados onde quem chama tem escopo de `manager` no mesmo estado, ou todos para a Nacional).
  `public.relocatable_people(ids)` diz em quais pessoas do resultado da busca aparece o link "Remanejar" (até 100;
  os destinos de quem chama são montados uma vez). `public.relocation_preview(pessoa, destino)` dá à confirmação a
  equipe atual, se a pessoa sai dela (`app.team_accepts_as`, a regra de `team_accepts` com a exceção que seria
  gravada) e quantas tarefas abertas (`todo`, `doing`) ficam sem responsável.
  As duas só leem; `relocate_person` confere tudo de novo.

### `relocation_requests`: pedido de remanejamento (ADR 0028 §7, #753; `20261223250000`)
`id`, `profile_id` (a pessoa), `from_unit_id`, `to_unit_id`, `reason` (`house_balance`, `team_size`, `proximity`,
`person_asked`, `other`), `reason_note` (só em `other`: 3 a 120 letras, numa linha; a tela avisa para não incluir dado pessoal),
`requested_by`, `status` (`pending`, `approved`, `refused`, `cancelled`, `expired`, `closed`), `decided_by`,
`created_at`, `closed_at`. RLS sem política e sem acesso direto: só as funções leem e gravam.

- **Pedir** (`request_relocation(pessoa, destino, motivo, texto)`): o `manager` da regional onde a pessoa atua, sem alcance sobre o
  estado; senão `42501`. Destino que não é outra regional ativa, motivo fora da lista ou papel na origem, `22023`. Um
  pendente por pessoa (`PT409` `relocation_request_exists`). A tela lê `relocation_request_options(pessoa)`, e a busca,
  `relocation_requestable_people(ids)`.
- **Decidir** (`decide_relocation_request(id, aprova)`): o `manager` com escopo na origem e no destino, dentro do estado; entre
  estados, a Nacional; nunca sobre si mesmo (`42501`). Aprovar chama `relocate_person`. Encerrado, `PT409`
  `relocation_request_closed`. A fila é `relocation_requests_to_decide()`.
- **Quem pediu:** `my_relocation_requests()` (os pendentes e os encerrados há até 14 dias; o nome, só se ainda vê a pessoa) e
  `cancel_relocation_request(id)`.
- **Encerra sozinho:** em 14 dias (`expired`) ou quando deixou de valer (`closed`), por `app.settle_relocation_requests()`,
  que as funções chamam antes de agir.
- **A pessoa não vê o pendente.** Exportação (`relocation_requests`, formato 25): só os encerrados, com o texto de `other`, sem quem pediu nem quem
  decidiu; os eventos `relocation_request*` ficam fora de `audit_events`.
- **Excluir a conta** apaga os pedidos sobre a pessoa (`cascade`); os que ela fez ou decidiu ficam sem autor.

### `houses` e `house_members` (ADR 0008 §2, ADR 0011)
`houses`: `key` (PK; o `id` da casa em `config/instance.ts`: minúsculas, números e hífens, até
63), `active`, `created_at` e `team_role` (o papel que a casa cumpre na equipe, #526: `lead`,
`spokesperson`, `researcher`, `mediator` ou nulo; vem de `houses[].teamRole` na config, e
`tests/house-team-roles.test.ts` confere a migration contra ela; `lead` e `spokesperson` são de uma
casa só). **Sem nome**: o nome e os textos ficam só na config (R17), e
`tests/house-units.test.ts` confere o seed contra a config. Quem está ativo lê as chaves;
ninguém grava pela API (seed ou migration). `active = false` só impede novas entradas e novos
coordenadores; quem já está na casa continua.

`house_members`: `id`, `profile_id`, `house_key`, `join_method` (`self`, `questionnaire`),
`consent_version` null (só pelo questionário), `joined_at`, `accepted_at` null, `left_at` null,
`ended_by` null e `moved` (encerrado por troca, não por remoção; **sem trava individual**: a troca
depende da janela de transferência, ADR 0016). Um vínculo aberto por pessoa, **sem depender de região**. Do questionário,
guarda-se só a forma de entrada; a casa sugerida e o totem ficam em `questionnaire_results`
(que a coordenação de território e de casa **não** leem).

- **O vínculo de casa só conta com `accepted_at`:** sem aceite, não dá visão a quem coordena a
  casa nem entra em "mesma casa". A pessoa continua lendo o próprio vínculo.
- **Escolha e aceite** só pela função `accept_house(house_key, join_method, term_version)`
  (`security definer`): a própria pessoa, liberada e ativa (conferido depois de travar o
  perfil); a casa precisa existir e estar ativa; `questionnaire` exige o aceite de
  **exatamente** essa versão do termo, gravada em `consent_version` (nula em `self`); uma casa
  já aceita só é trocada pela pessoa com a **janela de transferência aberta**, senão `C7605`
  (`C7604` se a casa mudou no meio da troca); a troca gera `house_changed` (`self`). A primeira
  escolha é livre, com a janela fechada. Repetir a mesma casa devolve o mesmo
  vínculo. A primeira definição gera `house_accepted` no `audit_log`.
- **Casa escolhida na coordenação:** `coordination_chosen_houses(pessoas)` (security definer, mesmo alcance
  das telas de resultado; a própria coordenação inclusive, #318) devolve a casa do vínculo aberto e aceito, a data e se a
  troca foi da coordenação (`house_changed` posterior ao aceite). A lista e o resultado comparam com a casa
  sugerida de `questionnaire_results`; só casas e datas, nada do totem. O filtro "escolheu outra casa" é
  `coordination_other_house_results(casa, limite)`: no banco, sobre todas as pessoas do alcance (até 201,
  das mais novas), com o mesmo alcance. Ver ADR 0016.
- **Ciclos** (`cycles`, #607, ADR 0016 e ADR 0007): número, estado (`planned`, `running`, `closed`), datas previstas de
  início e fim (opcionais, alteráveis), início e fechamento. Um planejado e um em andamento por vez (índices únicos
  parciais). Todo membro lê número, estado e datas; ninguém escreve direto. Só a coordenação nacional cria
  (`create_cycle`), inicia (`start_cycle`), fecha (`close_cycle`), reabre o último fechado se nenhum está em andamento
  (`reopen_cycle`) e muda as datas (`set_cycle_dates`); cada uma grava `cycle_created`, `cycle_started`, `cycle_closed`,
  `cycle_reopened` ou `cycle_dates_changed` no `audit_log`, com `cycle_id` (só a nacional lê). Fechar um ciclo não
  encerra equipe.
- **Janelas de cadastro e de troca** (`cycle_windows`, substitui a antiga `house_transfer_window`): uma linha só, com
  `registration_mode` e `swap_mode` (`auto`, `open`, `closed`), `changed_at`, `changed_by`, `swap_opened_at` (quando
  a troca vigente abriu) e `swap_event_at` (o último evento, de modo ou de datas, que a deixou aberta); gatilhos em
  `cycle_windows` e `cycles` os mantêm. Ninguém lê nem escreve a
  tabela direto. No automático, o cadastro está aberto com um ciclo em andamento, mesmo sem datas, ou de 1 mês antes
  até o início previsto do próximo; a troca (de casa e, pelo pedido em `team_swap_requests`, de equipe) segue o início
  previsto de um ciclo não fechado, de 7 dias antes a 7 dias depois; sem data, fica fechada. O membro lê se estão abertas por `cycle_windows_state()` (a tela mostra ou esconde "Trocar de casa"); a
  nacional lê os modos por `cycle_admin_state()` e os muda por `set_cycle_window(janela, modo)`, que grava
  `cycle_window_set` (motivo `janela:modo`, sem alvo) e não repete o evento se nada muda. O cadastro fechado manda
  o primeiro acesso para a espera (#701, ADR 0016 item 11); `cycle_admin_state()` também diz quantas pessoas esperam. Os eventos antigos `house_window_opened`/`house_window_closed` continuam válidos no histórico.
- **Troca pela coordenação** só por `coordination_set_house(profile, house_key)`: a **coordenação
  nacional**, a qualquer momento (com a janela aberta ou fechada); gestor de estado, coordenador de casa e a
  delegação de leitura não trocam; gera `house_changed` (`coordination`). Ver ADR 0016.
- **Quem lê** (RLS): a pessoa lê os próprios vínculos; a coordenação territorial (monitor ou
  manager acima do vínculo de território da pessoa) e o coordenador da casa aberta da pessoa,
  dentro do seu território, leem os vínculos aceitos de perfis ativos.
- **Quem encerra** (#702): só por `end_house_membership(profile)`, sem escrita direta na tabela.
  Encerra o vínculo aberto e aceito de um perfil ativo: o coordenador da casa da pessoa, se o
  território dela está no dele, ou o monitor ou manager acima do vínculo de território (o monitor
  derivado do #582 não conta; só papel não revogado em unidade ativa). Nunca o próprio vínculo. Quem
  encerra precisa alcançar **todos** os papéis ativos da pessoa: de baixo ou do lado ninguém tira a
  coordenação de ninguém, e com papel nacional só a Nacional encerra (regra no ADR 0017). Gera `house_ended` (ator, pessoa e casa),
  que a pessoa lê. Quem tem papel e fica sem casa perde a coordenação até ter casa, e o papel de
  equipe que dependia da casa fica fora da regra (ADR 0011, item 7).
- **`ended_by`**: quem gravou `left_at` (trigger; nulo em operação direta no banco). Se outra
  pessoa encerrou o vínculo, a pessoa escolhe **outra** casa na hora, mesmo com a troca fechada;
  a volta para a **mesma** casa é decisão da coordenação (erro C7602).

### `circles`, `circle_members` e reuniões (ADR 0013, aceito)
Nada disso existe em migration ainda: depende de missões e pontos (ADR 0006), do parecer jurídico e, nos
detalhes das perguntas 91 a 93, dos padrões aceitos. O núcleo é
uma **árvore própria**, fora do território e da casa; os rótulos ("Núcleo", "Subnúcleo" e os
níveis de cargo) vêm de `config/` (R17).

- `circles`: `id`, `parent_id` null, `slug`, `name`, `path` (ltree, como `units`),
  `municipality_code` null (**do núcleo**, nunca da pessoa), `status` (`active`, `archived`),
  `created_by`, `created_at`. Subnúcleo não muda de pai; arquivar arquiva os de baixo.
- `circle_members`: `id`, `circle_id`, `profile_id`, `level` (chave do nível, de `config/`),
  `is_primary`, `join_method`, `joined_at`, `accepted_at` null, `left_at` null, `ended_by` null.
  Várias por pessoa; **um principal** (índice único parcial por pessoa, entre vínculos abertos e
  aceitos). Só conta com aceite; encerrar guarda histórico.
- `circle_join_requests`: `id`, `circle_id`, `profile_id`, `status` (`pending`, `approved`,
  `rejected`), `requested_at`, `decided_by` null, `decided_at` null. **Só o topo do próprio
  núcleo aprova** a entrada; o topo de núcleo acima não.
- **Visão (duas hierarquias):** o nível de topo vê o núcleo e os subnúcleos abaixo (`path <@`),
  com contato pelo ADR 0010; nível intermediário vê só quem está abaixo dele no mesmo núcleo, sem
  contato; o mais baixo vê só a si. O topo de núcleo **acima** também pode **remover** pessoas do núcleo e dos
  subnúcleos abaixo (encerra o vínculo, `circle_member_removed` no `audit_log`). Sem vista para
  cima nem para os lados. Sem escopo territorial.
- `circle_meetings` (`circle_id`, `held_on`, `title`, `agenda` null, ≤ 500) e
  `circle_attendance` (`meeting_id`, `profile_id`, `registered_by`): presença é dado pessoal
  mínimo. Cada presença gera **um lançamento individual** em `points_ledger` (`circle_id`,
  `reason = 'attendance'`) e conta para a medalha `attendance`.
- `mission_runs.circle_id` null e `points_ledger.circle_id` null: a execução é de uma pessoa, de
  uma unidade **ou** de um núcleo.
- **`on delete`:** `circle_members`, `circle_join_requests` e `circle_attendance` são dado da
  pessoa (`cascade`); `ended_by`, `decided_by`, `registered_by` e `created_by`, `set null`.
- Fica **fora**: localização da pessoa, dado de saúde (atividade física só como participação em
  evento) e foto.

### `consent_acceptances` (#11)
`user_id` (FK `auth.users`, `on delete cascade`), `version`, `accepted_at`; PK `(user_id, version)`.
A prova do aceite do termo de consentimento, ligada à conta e não ao navegador. Gravada só por
`public.accept_consent(versão)` (a própria pessoa, ainda sem perfil ou não), que aceita **só a
versão vigente** (`app.current_consent_version()`, definida por migration; versão nova = migration
nova + texto novo em `config/consent.ts`, e um teste confere que os dois batem) e registra
`consent_accepted` no `audit_log`. RLS: a pessoa lê só os seus; nenhum INSERT, UPDATE ou DELETE
pela API. `save_own_profile` recusa (42501) quem não aceitou a vigente; `requireUser` manda para
`/termo`. `/termo`, `/meus-dados` e `/conta/excluir` funcionam sem aceite (direitos do titular).
A exportação inclui os aceites; a exclusão da conta os apaga em cascata.
**Perfil anterior a esta tabela** (criado antes da migration do #11, sem linha aqui) passa pelo termo uma vez no próximo acesso; o aceite então grava a linha e atualiza o espelho. O seed local (`npm run db:seed-profiles`) grava o aceite fictício da versão vigente, lida de `config/consent.ts`.

**`questionnaire_results.answers_enc`** (#256, nulo em resultado anterior ou decidido pela coordenação): a última resposta válida do
questionário, JSON item → intensidade (-5, -3, -1, 1, 3, 5), cifrado no servidor (AAD `questionnaire_results.answers_enc.<profile_id>`; o
banco só confere o formato `v<n>.<iv>.<ct>`, até 4 KB). Gravado só por `record_questionnaire_result` (parâmetro novo, coberto pela
assinatura do servidor). **Sem grant de leitura** para `authenticated`: a própria pessoa o lê por `own_questionnaire_answers_enc()`
(definer; só o servidor decifra). Apaga com a conta (cascata) e entra em "Baixar meus dados". Um resultado reescrito sem respostas novas (decidido pela coordenação, ou o caminho legado `record_totem_pending`, que com os pesos 1-3-5 não roda em respostas novas) as apaga (trigger). Tamanho real: 26 respostas cifradas ocupam menos de 1 KB (teto 4 KB).
Na tela "Trocar de casa" (#268) o servidor lê o resultado e `own_questionnaire_answers_enc()`, decifra e sela o token da comparação; sem respostas guardadas a tela mostra só o gráfico, sem expectativas (as frases gerais por eixo foram canceladas em 2026-11-28; `axes.<eixo>.expectation` é opcional e sem uso).

### `questionnaire_consents` (ADR 0008 §2.1)
`profile_id` (FK `profiles`, `on delete cascade`), `term_version` (FK
`app.questionnaire_term_versions`), `consented_at`; PK `(profile_id, term_version)`. Aceite do
termo do questionário: versão e data, sem assinatura nem e-mail. Gravado só por
`record_questionnaire_consent(term_version)` (a própria pessoa, liberada e ativa; a versão
precisa existir; repetir a versão mantém a primeira data e não gera outro
`questionnaire_consented`).

`app.questionnaire_term_versions` (`version` PK, `created_at`): as versões do termo que
existem. Entram só por migration ou seed (sem grant para a API); a versão do arquivo do
questionário instalado no servidor precisa estar aqui. RLS: só o
titular lê; sem grant de escrita. **A pontuação roda no servidor do app** (ADR 0014 §1): o
navegador manda só as respostas (antes do envio, o andamento fica no `sessionStorage` da aba, sem prazo e com aviso junto do termo, #797, ADR 0008 §2.1). O banco recebe só a casa, o totem e as notas
**cifrados**; as respostas não chegam mais ao banco (só estão em pedidos antigos de `house_analysis_requests`, abaixo).

### `questionnaire_results` e `house_analysis_requests` (ADR 0014, #172)
`questionnaire_results`: `profile_id` (PK, FK `profiles`, cascata), `term_version` (FK
`app.questionnaire_term_versions`), `house_key` (FK `houses`), `totem_enc`, `scores_enc` (as notas dos 4 eixos, JSON cifrado; nulo em resultado antigo) (o totem, duas letras
maiúsculas, cifrado no servidor; o banco só confere o formato `v<n>.<iv>.<ct>`; **nulo enquanto o totem está pendente**, quando só os eixos do totem empataram), `totem_state` (`decided`; `pending`, com o pedido de totem aberto; `undecided`, "totem não decidido": o pedido venceu ou a pessoa foi bloqueada),
`source` (`questionnaire`, pontuação no servidor do app; `analysis`, decidido pela coordenação
nacional), `created_at`. Uma linha por pessoa, a mais recente.

`house_analysis_requests`: `id`, `profile_id` (FK, cascata), `term_version`, `kind` (`full`: a coordenação
decide casa e totem; `totem`: a casa já saiu pelos eixos 1 e 2 e falta só o totem), `tied_axes` (eixos
empatados: `house1`, `house2`, `totem1`, `totem2`; em `kind = totem`, só os do totem), `answers_enc` (JSON item → intensidade
-5, -3, -1, 1, 3 ou 5 (-3 a 3 na chave antiga), cifrado no servidor; até 8 KB), `status` (`open` ou `resolved`), `resolution` (`coordination` ou `self`),
`created_at` (último envio: base do limite de renovação), `opened_at` (primeira abertura, nunca muda: base do prazo de 30 dias), `resolved_at`, `resolved_by` (nulo fora de `coordination` e se a conta de quem resolveu
sair). `resolution`: `coordination`, `self`, `inactive` (pessoa bloqueada ou suspensa) ou
`expired` (passou de 30 dias).
Um pedido aberto por pessoa. **As respostas existem só com o pedido aberto** (o banco recusa
`answers_enc` em pedido resolvido): são apagadas quando a coordenação nacional resolve, quando a
pessoa aceita uma casa (gatilho em `house_members`; só o pedido `full`, o de totem segue aberto), quando refaz o questionário com resultado
conclusivo, quando é bloqueada ou suspensa (gatilho em `profiles`) e **depois de 30 dias**
(`app.analysis_max_age()`: a política de leitura já esconde o pedido vencido, e as respostas são
apagadas na chamada seguinte das funções abaixo). A linha resolvida fica, sem respostas.

`app.server_secrets` (`name`, `value`): segredos que o app e o banco compartilham; hoje a
`questionnaire_signing_key` (ADR 0014 §1), instalada por quem opera (`docs/OPERACAO.md`). RLS sem
política e sem grant: só funções `security definer` leem.

- **Quem lê** (RLS, `app.can_read_questionnaire_data`): a própria pessoa; a coordenação nacional
  (gestor da raiz ativo) sobre pessoa ativa; e um gestor com concessão ativa (abaixo) sobre pessoa
  ativa do escopo dele. Ninguém escreve pela API: só as funções abaixo.
- **`record_questionnaire_result(termo, casa, totem_enc, notas_enc, emitido_em, assinatura)`:** a pessoa da
  sessão (ativa, com o aceite daquela versão do termo; casa existente e ativa) grava o resultado
  conclusivo e fecha um pedido aberto. **Só com a assinatura do servidor do app** (HMAC-SHA256
  sobre pessoa, termo, casa, totem e notas cifrados e hora; vale 5 minutos; erro 42501 se faltar ou não bater):
  chamar a API direto, sem a chave, não impõe resultado.
- **`request_house_analysis(termo, eixos, respostas_enc, emitido_em, assinatura)`** (sem uso no app desde #213 e sem grant para `authenticated` desde #220; fica a função): a pessoa da
  sessão abre (ou renova) o pedido do resultado inconclusivo e apaga o resultado anterior; também
  só com a assinatura (que cobre os eixos e o valor cifrado das respostas: é ela que garante que
  são as respostas completas e válidas, já que o banco não decifra). Valida os eixos e o formato do
  valor cifrado (erro 22023). Renovar um pedido completo antes de 1 hora é recusado (54000); renovar não estende o prazo de 30 dias. Gera `house_analysis_requested`.
- **`record_totem_pending(termo, casa, notas_enc, eixos, respostas_enc, emitido_em, assinatura)`:** quando só os
  eixos do totem empatam, o servidor grava, numa chamada, a casa com `totem_enc` nulo e o pedido `totem` (um
  pedido aberto por pessoa; renova na hora, sem o limite de 1 hora, porque a casa já é conclusiva). Assinatura
  com o prefixo `totem_pending` (cobre o tipo, a casa, as notas, os eixos e as respostas cifradas). Valida
  eixos só de totem, sem repetição, e formato dos valores cifrados (22023). Limites por tipo: o totem pendente só
  pode ser reenviado depois de 10 segundos (54000) e o pedido completo, depois de 1 hora; um tipo não segura o
  outro. Gera `house_analysis_requested`.
- **`resolve_house_analysis(pedido, casa, totem_enc, notas_enc, emitido_em, assinatura)`** (as notas o servidor refaz das respostas do pedido): a coordenação nacional ou um delegado com concessão sobre a pessoa do pedido (fora do escopo, ou de pessoa inativa, o pedido aparece como inexistente; o delegado também não resolve o de quem é gestor ativo na raiz ou na unidade da concessão ou acima dela), **com a assinatura do servidor** (HMAC sobre quem resolve, pedido, casa, totem e notas cifrados e o **hash das respostas** que o servidor leu; 5 minutos; se o pedido mudou desde a leitura, recusa 40001), nunca sobre o
  próprio pedido e só sobre pessoa ativa (trava o perfil na mesma ordem das outras funções). Em pedido `totem`, a casa tem de ser a do resultado (22023). Grava o resultado
  (`source = analysis`), apaga as respostas e gera `house_analysis_resolved`. A pessoa ainda
  aceita a casa pelo fluxo normal (`accept_house`). As telas da coordenação (#174, `/coordenacao/casas/`: resultados,
  análise e delegações) leem pelo servidor, que decifra (`src/modules/houses/server/coordination*.ts`).

`questionnaire_data_grants` (delegação, ADR 0014 §4): `id`, `grantee_id` (FK `profiles`, cascata),
`unit_id` (FK `units`: unidade abaixo da raiz onde o gestor tem o papel de gestor ativo),
`role_assignment_id` (FK `role_assignments`: o papel de gestor a que a concessão está amarrada; revogado
o papel, a concessão não volta com um papel novo, precisa de nova decisão da nacional), `granted_by`, `granted_at`, `revoked_at`, `revoked_by`. Uma concessão ativa por gestor e unidade.
Dá ao gestor o direito de ver o totem, os pedidos de análise e os eventos `house_analysis_*` das
pessoas **ativas** com vínculo aberto na unidade ou abaixo (`units.path <@`); só vale enquanto ele
mantém **esse mesmo papel** de gestor ali; nunca sobre si mesmo; inclui resolver a fila (no escopo).
- **Quem lê** (RLS): a coordenação nacional e o próprio gestor (a que recebeu).
- **`grant_questionnaire_access(gestor, unidade)` / `revoke_questionnaire_access(concessão)`:** só
  o gestor ativo da raiz; ninguém concede a si mesmo; a pessoa precisa estar ativa e ser gestora
  ativa da unidade, que não pode ser a raiz (22023); concessão repetida, 23505 (uma concessão antiga
  de papel já revogado é encerrada ao refazer). Geram `questionnaire_access_granted/revoked` (ator =
  a nacional, alvo = o gestor) com **`unit_id` e `grant_id`** do evento (ids, sem dado pessoal; só
  nesses eventos).

### `role_assignments` (ADR 0002 + 0005)
`id`, `profile_id`, `role` (`monitor`, `manager`, `spokesperson`, `tech_admin`,
`house_coordinator`), `unit_id`, `house_key` (só em `house_coordinator`, obrigatória), `granted_by`,
`granted_at`, `revoked_at`, `revoked_by` (#22: quem revogou, gravado pelo banco; a API não escreve a coluna). O papel
vale na unidade **e em todas abaixo dela**. Um papel ativo por pessoa, papel, unidade e casa.

- **Rastro (#22):** toda concessão grava `role_granted` e toda revogação grava `role_revoked` no `audit_log` (ator e alvo,
  nada mais), por gatilho, em qualquer caminho com sessão (API direta ou função). Sem sessão (operador por SQL, bootstrap),
  o gatilho não grava: quem mexe à mão grava o evento à mão.
- **Concessão por e-mail (`public.grant_role_by_email`, #22):** papéis de território (`monitor`, `manager`, `spokesperson`)
  para uma pessoa **ativa e no escopo** de quem concede (`app.manages_member`), além das regras de `app.can_grant_role`.
  Busca a conta em `auth.users` (como o bloqueio); resposta neutra (e-mail sem conta, fora do escopo ou papel não permitido
  dão o mesmo resultado); no máximo 30 tentativas por hora por quem chama, contadas em `app.role_grant_attempts` (só
  `actor_id` e `attempted_at`, apagadas depois de uma hora).
- **Líder de casa por e-mail (`public.grant_house_leader_by_email`, #526, #540):** mesmas regras e o mesmo limite, e devolve
  se nomeou (`named`, `already`) ou não. O motivo (`outside_territory`, `other_house`) só sai para quem já gere a pessoa
  (`app.manages_member`); e-mail sem conta, conta inativa e pessoa fora do alcance dão todos `not_confirmed`.
- **Tela `/coordenacao/papeis` (#22):** o gestor dá o papel por essa função, vê os papéis de território que pode revogar
  (abaixo da sua unidade ou concedidos por ele, lidos pela RLS) e revoga pelo `UPDATE` de `revoked_at`, que a política
  `role_assignments_revoke` (`app.can_revoke_role`) filtra.
- **Tela `/coordenacao/estados` (#541):** só a coordenação nacional. O mapa do Brasil mostra quais estados (unidades com
  `state_code`) têm `manager` ativo fora de casa; ela nomeia a coordenação estadual pelo mesmo `grant_role_by_email`
  (papel `manager` na unidade do estado, resposta neutra) e retira pelo mesmo `UPDATE` de `revoked_at`. Antes de
  nomear, o servidor confere que a unidade é um estado ativo (com `state_code`); qualquer outra é recusada. Retirar
  pede confirmação na própria linha, dizendo quem perde o papel e em qual estado. Nomear quem mora em outro estado é
  permitido e continua neutro (R11). Depois, a lista de quem coordena mostra "mora em outro estado" quando o
  `profiles.state_code` dessa pessoa, que a RLS já mostra junto com o nome, é de outra UF. Nenhuma leitura nova.

- **`house_coordinator` (ADR 0011):** vê as pessoas **ativas** da casa `house_key`, com vínculo
  de casa aberto e aceito, cujo vínculo de território está em `unit_id` ou abaixo; conta como
  coordenação do escopo para o contato só desses membros. Fora de região não tem escopo territorial:
  não gerencia unidade, não decide acesso, não concede nem revoga. **Numa unidade do tipo `region`
  (a incubadora) é também `monitor` dela (#582)**, derivado em `app.effective_scopes`, sem linha nova
  em `role_assignments`: entra em `app.my_scopes` com o papel `monitor` e vale o mesmo que um monitor
  nomeado ali (gerencia as equipes da região, mapa, dono de missão), enquanto a linha estiver ativa e a
  unidade for região. Nunca concede papel nem alcança o estado. Vê a
  estrutura do território (unidades abaixo e o caminho até a raiz). Vários por casa e por
  território. Concedido por um `manager` estritamente acima do território (como os outros
  papéis); na raiz (coordenador nacional de casa), pelo `manager` ativo da própria raiz, só
  este papel (PR #141), que também o revoga mesmo sem ter concedido (por exemplo, quando quem
  concedeu excluiu a conta). Nunca a si mesmo, e só para casa ativa.
`unit_members.profile_id`, `role_assignments.profile_id` e `role_assignments.granted_by`
apontam para `profiles(id)` (o mesmo id de `auth.users`): ninguém tem vínculo ou papel sem perfil.
As regras de cada papel (ver, ver contato, gerenciar, conceder) estão no cabeçalho de
`supabase/migrations/20261119130100_access_functions.sql`.

### `profile_badge_prefs` e `public_profile` (#305)
Perfil público: todo membro ativo vê **foto, nome e medalhas** de outro membro ativo; o dono escolhe quais
medalhas aparecem e em que ordem. `profile_badge_prefs`: `profile_id` (cascade com o perfil), `badge_kind`
(`house` ou `totem`, CHECK fechado; crescer é trocar o CHECK numa migration), `position` (1 a 20, único por
pessoa, deferível para reordenar), `shown`, `updated_at`; chave (`profile_id`, `badge_kind`). **Sem linhas vale o
padrão (casa, totem).** Só o dono lê (RLS) e grava, pelo conjunto inteiro, `set_my_badge_prefs(tipos, visíveis)`
(`22023` para tipo repetido, fora da lista ou listas de tamanhos diferentes); nenhum INSERT, UPDATE ou DELETE
direto. `public_profile(id)` (security definer) é a única leitura do perfil de outra pessoa: devolve o nome
**cifrado** (o servidor decifra) e a lista de medalhas na ordem do dono. **Zero linhas, igual, para "não existe",
"inativo" e "sem permissão"**, sem como enumerar perfis. Contato (ADR 0010), formação, atividade e respostas
não passam por ela.

### `profile_item_visibility` (#305, ADR 0007 §5.1)
Quem, além do escopo, vê as habilidades e o portfólio: `profile_id` (cascade com o perfil), `item` (`skills`, `portfolio`),
`scope` (`none`, `team_house`, `members`), `updated_at`; chave (`profile_id`, `item`). **Sem linha vale `none`.** É uma
preferência, não um dado pessoal novo. Só o dono lê (RLS) e grava, por `set_profile_item_visibility(item, escopo)` (`22023`
para valor fora da lista). A regra é `app.can_view_profile_item(pessoa, item)`; a leitura, `profile_skills_of(pessoa)` e
`profile_portfolio_of(pessoa)` (o link sai cifrado; o servidor decifra). A RLS de `profile_skills` e `portfolio_items` não muda.
Vai em "Baixar meus dados" (formato 26) e some com a conta.

### `skills`, `profile_skills` e `skill_suggestions` (#8, #15)
`skills`: `id`, `name` (único), `category`, `aliases` (text[], sinônimos para a busca), `active`.
Índice GIN em `aliases`. A chave de nome (`app.norm_text`, que usa `extensions.unaccent`) ignora **caixa,
acento e espaço repetido ou nas pontas**; vale para a unicidade do nome e para os **sinônimos**, gravados já
nessa forma (gatilho). A busca normaliza o termo do mesmo jeito. A **busca por habilidade roda no banco**
(texto puro, indexado); só os nomes da página exibida são decifrados no servidor (ADR 0003 §6). Leitura só
de perfil ativo (`app.is_active_member`); ninguém grava pela API (o catálogo entra por seed, migration ou
pela aprovação de uma sugestão).

`profile_skills`: `profile_id` (cascade com o perfil), `skill_id`; chave (`profile_id`, `skill_id`) e índice
`(skill_id, profile_id)`. **Sem nível** (só "tenho") e **no máximo 10 por pessoa**, conferido no banco
(gatilho que trava o perfil, erro `C7701`) e na função. Lê quem pode ver o perfil (`app.can_view_profile`), o
que mantém a busca da #23 para a coordenação nacional. A pessoa grava só pelo conjunto inteiro,
`set_my_skills(ids)` (só habilidade ativa; a que ela já tem e foi desativada pode ficar); nenhum INSERT,
UPDATE ou DELETE direto.

`skill_suggestions` (#15): `id`, `profile_id` (cascade), `name`, `status` (`open`, `approved`, `rejected`),
`decided_by` (set null), `decided_at`, `created_at`. **`name` é texto livre da pessoa. Finalidade:** virar o
nome de uma habilidade do catálogo, visível a todos os membros, depois da aprovação; antes, só a pessoa e a
coordenação nacional o leem. Sem caractere de controle nem invisível (`\p{Cc}`, `\p{Cf}`), 2 a 80 caracteres.
Fica no lugar da opção "outra". A pessoa sugere por `suggest_skill(nome)`: no máximo **3 abertas** e **5 em
24 horas** (de qualquer estado, para rejeitar não liberar sugestão sem fim) e nunca um nome que já exista
(`C7702`, `C7703`, `C7704`). **Só a coordenação nacional decide**, por `decide_skill_suggestion(id, aprovar,
grupo)`: aprovar usa a habilidade **ativa** de mesmo nome ou com o nome como sinônimo (a que recebeu uma mesclagem ou renomeação), senão cria, e a marca para quem sugeriu se ainda couber no
limite e grava `skill_suggestion_decided` no `audit_log` (ator e alvo, sem o texto); se casar com uma habilidade desativada, a reativa (`skill_reactivated` no `audit_log`). Há um índice único no nome normalizado de `skills`. A fila mostra nome e data,
sem quem sugeriu.

"Baixar meus dados" traz as habilidades (nome e grupo) e as sugestões da pessoa (nome, estado e datas); a
exclusão da conta apaga as duas (cascade). A tela da pessoa é `/conta/habilidades` (busca e marcação múltipla,
"x de 10", "Sugerir habilidade"); a fila é `/coordenacao/habilidades` (só a nacional).

**Gestão do catálogo (#25).** `skills` é só de leitura pela API; só a coordenação nacional escreve, por funções que
gravam o evento no `audit_log` (só ator, sem alvo): `create_skill` (`skill_created`), `rename_skill` (`skill_renamed`; o
id não muda e o nome antigo vira sinônimo), `move_skill` (`skill_moved`), `rename_skill_group` (`skill_group_renamed`,
operação à parte: muda o grupo de todas as habilidades dele), `set_skill_active` (`skill_deactivated` ou
`skill_reactivated`; quem já marcou a habilidade desativada a mantém) e `merge_skills(de, para)` (`skill_merged`: troca
nos perfis, quem já tinha as duas só perde a repetida, passa nome e sinônimos e desativa a antiga; trava as duas linhas
na ordem do id). Grupo é a coluna `category`, sem tabela própria. Erros: `C7704` nome já existe (mesmo desativada),
`C7705` mesclagem inválida. A tela é `/coordenacao/habilidades/catalogo` (só a nacional).

**Busca de pessoas por habilidade (#23).** `search_people_by_skills(habilidades, modo, uf, município, distrito, equipe,
sem_equipe, limite, cursor)` (security definer) roda no banco, pelo índice `(skill_id, profile_id)`. Escopo: a coordenação
nacional (`manages_root`) vê todos os perfis ativos; os demais, o conjunto `app.visible_people()` (a mesma regra de
`app.can_view_profile`, calculada uma vez); quem não coordena território nem casa recebe lista vazia, não erro, sem que as
habilidades sejam lidas (a busca conta e é auditada do mesmo jeito). De 1 a 5 habilidades, com E
(todas) ou OU (qualquer uma). **UF (`state_code`), município (`municipality_code`) e distrito (`district_code`) ficam em
texto puro** (acima: município, UF, equipe, casa não identificam sozinhos), então podem filtrar no banco; formação e
atividade são cifradas e ficam fora do filtro. A lista traz o nome **cifrado** (o servidor decifra só o da página), a equipe, a
quantidade de habilidades em comum e as habilidades da pessoa; **nunca contato** (o botão "ver contato" é da #48, auditado).
Paginação por cursor `(em comum, id)`, 20 por página (máximo 50; o banco devolve uma linha a mais para dizer que há outra
página), ordenada por habilidades em comum. **No máximo 60 buscas por hora por pessoa** (`54000`, contadas no `audit_log` pelo
índice `audit_log_actor_event_created_idx`), e cada busca grava `skills_searched` (só o ator: nem o termo nem as
habilidades vão para o log). Duas buscas ao mesmo tempo da mesma pessoa não passam juntas do limite (trava `pg_advisory_xact_lock` por pessoa, como em `view_contact`). Índice novo: `profiles (state_code, municipality_code)` onde `access_status = 'active' and status = 'active'` (o mesmo predicado da função). Tela:
`/coordenacao/pessoas` (filtros na URL; quem não é gestor recebe 404). O desempenho (meta: menos de 500 ms com 50 mil perfis)
se mede por `scripts/skill-search-benchmark.sql`, fora do CI (o pgTAP só confere que os índices existem).
  Com `p_scope` (e `p_house`), as duas buscas estreitam ao que um papel próprio alcança (#661).

**Busca de pessoas por nome e por e-mail (#420, ADR 0003).** Na mesma tela, um campo só (com `@`, e-mail; sem, nome), só
para gestor (`manager`). Nome: `search_people_name_candidates` devolve (id, nome cifrado) do escopo, já filtrado por
habilidade, UF, município e equipe; o servidor decifra, filtra por parte do nome (sem acento e sem caixa), ordena e pagina;
`people_cards` completa só a página (até 50). O "ver mais" leva no próprio formulário os ids seguintes (até 500) e só pede os cartões: não é outra busca, não conta no limite e não decifra o escopo de novo; passados os 500, a busca se refaz (e conta). O termo não chega ao banco. E-mail: `find_person_by_email` só por
igualdade com o endereço inteiro; fora do escopo e inexistente dão o mesmo vazio. O escopo é o de `can_view_profile`,
calculado em conjunto por `app.visible_people()` (um pgTAP compara os dois). Cada busca grava
`people_searched_by_name` ou `people_searched_by_email` (só o ator, sem termo nem alvo); 60 por hora somando as duas. O
termo é dado pessoal: vai no corpo de um POST (com ou sem JavaScript), nunca na URL nem em log. Medido com 50 mil perfis no escopo
(`scripts/people-search-benchmark.mjs`): nome, cerca de 0,6 s (nacional e estadual); e-mail, menos de 25 ms.

**Catálogo PROVISÓRIO** (98 habilidades em 17 grupos, até o stakeholder aprovar): vai por migration (`..._estrutura_instancia.sql`,
`..._skills_engenharias.sql` e `..._skills_catalogo_completo.sql`), no local e no servidor. Para trocar, crie uma migration nova
(upsert pelo nome; renomear mantém o id). `supabase/tests/catalogo_habilidades.test.sql` compara o banco com a lista versionada
(grupo, nome e sinônimos), gerada do material por `scripts/catalogo-habilidades.mjs`: se o material mudar, regere a lista e crie a migration.

**Perfis fictícios (~50):** `npm run db:seed-profiles` (depois do `db:reset`) cria, só no
Supabase local, 50 contas `perfil-ficticio-NN@example.com` com nome e WhatsApp
(`+55119000000NN`, convenção deste projeto para teste) cifrados pelo código do app, município (da Região Metropolitana de São Paulo), distrito (onde há mais de um) e 2 a 6
habilidades. Roda de novo sem duplicar; recusa produção e qualquer endereço não local.

**Perfis fictícios em volume (#74):** `npm run db:seed-volume -- --count 2000|50000|500000 --sim-local` (só banco local; ver
`docs/TESTES.md`) carrega contas `vol-N@exemplo.invalid` com nome e WhatsApp cifrados pelo código do app e telefone na faixa
reservada **`+5511900` + 6 dígitos a partir de 100000** (`+5511900100001` a `+5511900600000`), a mesma família do seed pequeno
(`+55119000000NN`) e sem colidir com ele. `--clean` apaga só essas contas.

**Faixas de telefone fictício** (família `+55119` + `00…`, disjuntas porque o `whatsapp_hmac` é único): seed de ~50 perfis,
`+5511900000001` a `+5511900000050`; contas do staging de mentira, `+5511900000051` a `+5511900000072`; seed em volume,
`+5511900100001` a `+5511900600000`; E2E (`uniquePhone()` em `e2e/unique-email.ts`), `+5511900700000` a `+5511900999999`.

### Missões do catálogo, entregas e pontos (ADR 0006)
`missions`: `id`, `title`, `description`, `category`, `scope_unit_id`, `status`
(`proposed`, `published`, `archived`), `origin` (`national`, `regional`, por trigger),
`mode` (`individual`, `team`), `repeatable`, `cooldown_days`, `badge_id` null,
`proposed_by_unit_id` null, `created_by`, `created_at`.
`mission_steps`: `id`, `mission_id`, `position`, `title`, `description`, `points` (> 0),
`evidence_type` (`none`, `link`, `protocol_number`, `text`), `requires_previous`.
`mission_runs`: `id`, `mission_id`, `unit_id`, `profile_id` null (missão individual), `status` (`active`, `completed`,
`abandoned`), `started_at`, `completed_at`.
`mission_run_members`: `run_id`, `profile_id`.
`step_submissions`: `id`, `run_id`, `step_id`, `submitted_by`, `evidence_url` null (https),
`evidence_text` null (≤ 500), `status` (`submitted`, `approved`, `rejected`),
`reviewed_by`, `reviewed_at`, `review_note`. Único por (`run_id`, `step_id`) aprovado.
Estas tabelas ainda não existem (#30). O livro de pontos já existe, com outra fonte: a seção seguinte.

> Missões de saúde (doação de sangue): o monitor decide como comprovar, mas **não há upload
> de comprovante**; dado de saúde é sensível (ADR 0006 §7).

### `points_ledger`: livro de pontos (#32, ADR 0006, revisão de 2026-12-22; `20261222100000`)
`id`, `profile_id` null (nulo quando a conta é excluída), `unit_id`, `activity_id` e `team_task_id` (uuid soltos, como em `activity_events`),
`house_key` null (a casa **creditada**, a da atividade ou do curso; nula na tarefa de equipe), `points` (positivo; negativo só na correção), `reason`
(`activity`, `course`, `team_task`, `adjustment`), `elective` (curso de outra casa na hora da aprovação), `adjusts_id` e
`adjustment_reason` (`error`, `fraud`, `duplicate`; só na correção), `created_by` null (quem aprovou ou corrigiu), `created_at`.
Um lançamento por resposta e um por tarefa de equipe (índices únicos). Nenhum texto livre.

- **Exportação** (`points`): cada lançamento da pessoa, com o título da atividade ou da tarefa de equipe, também na correção.
  `team_tasks` sai com o valor em pontos de cada tarefa (formato 26; `20261223700000`).
- **Só INSERT:** um gatilho recusa UPDATE, DELETE e TRUNCATE. A exceção é a exclusão da conta, que só solta `profile_id` e
  `created_by`.
- **Escrita:** o gatilho da aprovação de `activity_responses` (menos a de quem publicou), o da aprovação de `team_tasks`
  (o responsável, menos quando ele criou a tarefa; `20261223600000`) e `adjust_points` (gestor da unidade do lançamento ou acima;
  nunca nos próprios pontos; no máximo o que resta do lançamento; `points_adjusted` no `audit_log`).
- **Leitura:** nada direto pela API. `person_points` (extrato em páginas) e `person_points_by_house` (soma por casa) servem a
  própria pessoa e o monitor ou gestor **nomeado** acima dela. O líder de casa vê só o creditado à casa dele, no território dele
  (`app.leads_points`); o gestor também vê os lançamentos que pode corrigir. `points_access` diz à tela o que quem olha alcança
  (`own`, `full`, `partial` ou nada).
- **Valor:** `activities.points`, escolhido em `create_activity` ou `create_course` e fixo depois da primeira resposta
  (`set_activity_points`, também pela edição do curso). A lista e os padrões, provisórios, moram em `app.activity_point_options()` e
  `app.default_activity_points()`.
- **LGPD:** entra em "Baixar meus dados" (`points`), sem quem aprovou nem quem corrigiu.

### Missões e tarefas de equipe (ADR 0019)
Trabalho interno de **uma** equipe; não usa o catálogo.
`team_missions`: `id`, `unit_id` (equipe), `title` (3 a 120), `description` null (≤ 1000), `owner_id` null (responsável),
`due_on`, `status` (`open`, `completed`, `cancelled`), `created_by`, `created_at`, `closed_at`.
`team_tasks`: `id`, `mission_id`, `unit_id` (a equipe da missão), `title` (3 a 120), `description` null (≤ 500), `assignee_id` null, `assigned_by`
(quem distribuiu), `created_by`, `starts_on` null ("Começa em", ≤ `due_on`, ADR 0024), `requires_approval` ("Requer aprovação da entrega": as seguintes esperam a aprovação, ADR 0024), `due_on`, `status` (`todo`, `doing`, `delivered`, `approved`, `cancelled`),
`delivered_at`, `approved_by`, `approved_at`, `created_at`, `points` (do responsável na aprovação; escolhido na criação por quem conduz a equipe, padrão 0). O quadro é a visão por `status`.
`team_task_dependencies` (ADR 0024): `task_id` espera `depends_on`, as duas da mesma missão (`mission_id`, `unit_id`);
`created_by`, `created_at`. Sem ciclo e no máximo 10 anteriores por tarefa. Sem dado pessoal.
`team_task_items` (ADR 0025): subitens de uma tarefa (`task_id`, `mission_id`, `unit_id`), `position`, `title` (1 a 120),
`done_at` e `done_by` null, `created_by` null, `created_at`. No máximo 20 por tarefa. Marcar e desmarcar gravam
`task_item_done` e `task_item_undone` em `team_task_events` (`related_item_id`). Sem dado pessoal além do título, com o
aviso de não incluir dados pessoais; na exclusão da conta, `done_by` e `created_by` viram nulo.
`mission_templates` (ADR 0025): modelo de missão sem pessoa nem data fixa: `title` (3 a 120), `description` null (≤ 1000),
`anchor_unit_id` (a unidade de onde ele vale para baixo), `owner_id` null, `status` (`active`, `archived`), `created_at`,
`updated_at`. `mission_template_spheres`: as esferas que podem usá-lo (nenhuma = "Só eu"). `mission_template_tasks`:
`position`, `title`, `description`, `requires_approval`, `start_offset_days` e `due_offset_days` ("dia +N", 0 a 365);
`mission_template_dependencies` e `mission_template_items` como nas tarefas. `team_missions.template_id` null guarda de
onde a missão veio. Lê quem tem papel ativo da âncora para baixo numa esfera marcada, ou o dono enquanto tiver poder na
âncora; só escrita por função. Na exclusão da conta, o "Só eu" é apagado e o compartilhado fica com `owner_id` nulo.
"Salvar esta missão como modelo" faz o caminho inverso: títulos, descrições, aprovação, dependências, subitens e os
dias contados do começo da missão, sem pessoa nem marca de feito; o modelo nasce "Só eu".
`team_task_events`: `id`, `unit_id`, `mission_id`, `task_id` null, `event`, `actor_id` e `subject_id` (uuid soltos),
`old_due_on`, `new_due_on`, `refusal_reason` null (lista fechada, só em `task_refused`), `related_task_id` null (a outra
tarefa, só em `task_dependency_added` e `task_dependency_removed`), `created_at`. **Só INSERT**, sem
texto livre: é a trilha de auditoria e a evidência de medalha. O membro comum não vê quem recusou nem o motivo.
Escrita só por funções; quem vê, cria, atribui, recusa, entrega e aprova está no ADR 0019 §7. O líder
(`unit_members.member_role = 'lead'`) passa a mandar nas tarefas da própria equipe, sem virar papel.

### Atividades e proposta de tarefa (ADR 0021; banco em `20261212180000`, telas e leituras em `20261212200000`)
Atividade é a tarefa da Nacional, do estado, da região ou da casa; não é a tarefa de equipe nem a missão do catálogo.
`activities`: `id`, `unit_id` (alvo: raiz, estado, região ou a unidade do líder de casa), `house_key` null (só na da casa),
`assignee_id` null (atividade para uma pessoa só), `title` (3 a 120), `description` null (≤ 500), `due_on`, `status`
(`open`, `closed`, `cancelled`), `created_by`, `created_at`, `closed_at`, `points` (de quem for aprovado; `20261222100000`), `badge_id` null (medalha que a aprovação concede,
`20261216730000`). Quem concede é quem publicou; se na aprovação ele já não puder, a resposta é aprovada sem medalha e o
`audit_log` grava `badge_not_granted` (motivo `publisher_cannot_grant`; `actor_id` = quem aprovou).
`activity_responses`: (`activity_id`, `profile_id`), `status` (`doing`, `delivered`, `approved`, `refused`),
`refusal_reason` null (lista fechada), `return_reason` null (motivo da última devolução, lista fechada de
`app.link_return_reasons()`; só em `doing`, limpo na nova entrega; `20261218300000`), `delivered_at`, `approved_by`,
`approved_at`, `updated_at`. Sem linha = a fazer.
`activity_events`: `id`, `activity_id`, `unit_id`, `event`, `actor_id` e `subject_id` (uuid soltos), `old_due_on`,
`new_due_on`, `reason` null (só em `response_returned`, a mesma lista fechada; `20261218300000`), `old_points` e `new_points`
null (só em `activity_points_changed`, a troca do valor; `20261223200000`), `created_at`. **Só INSERT**, sem texto livre.
Eventos de curso: `course_updated` (`20261218100000`).
`activity_courses` (cursos da casa, ADR 0026, `20261218100000`): 1:1 com a atividade de casa coletiva, `activity_id` (PK,
apagada com a atividade), `format` (`video`, `online`, `in_person`), `audience` (`house`, `unit`, `state`, `national`;
hoje só `house` e `unit` se escolhem), `url` null (só `https://`, até 300, host da lista do tipo), `place` null (3 a 120,
texto puro, sem endereço de pessoa), `starts_at` e `ends_at` null (até 12 horas), `updated_at`. **Sem leitura nem escrita
direta pela API**: só `house_courses`, `create_course` e `update_course`, e o link da aula online só sai de 30 min antes
do início até 15 min depois do fim. Na aula online e no presencial, a resposta só nasce depois do início (gatilho, `20261218200000`). Nenhum dado pessoal: o "feito" de cada um é a `activity_responses`; o curso é
obrigatório só para quem é da casa de origem (calculado na leitura). "Baixar meus dados" traz os campos do curso nas
atividades criadas e a marca `course` nas respostas; excluir a conta não muda o curso (`created_by` fica nulo).
`activity_link_checks` (links das redes, ADR 0027, `20261218300000`): 1:1 com a atividade aberta de uma casa que não é
curso (o banco barra os dois juntos), `activity_id` (PK, apagada com a atividade), `networks` (1 a 5 chaves de
`app.link_check_networks()`, sem repetir; fixas depois da primeira resposta), `updated_at`. Sem dado pessoal.
`activity_response_links` (`20261218300000`): (`activity_id`, `profile_id`, `network`), `url_enc` (o link cifrado; ver a
tabela de dados pessoais acima), `updated_at`; FK composta para `activity_responses` com cascata. A entrega exige um link
por rede pedida (gatilho). As duas tabelas **não têm leitura nem escrita direta pela API**: só `set_activity_link_check`,
`activity_link_networks`, `set_activity_links`, `my_activity_links` e `activity_response_links_for` (a única que entrega
links de outra pessoa, a quem confirma, com registro e limite). A fila (`activity_queue`) não traz os links.
Proposta (`20261216710000`): `team_tasks.status` ganha `proposed` e `due_on` fica nulo só na proposta e na recusada, que
só quem conduz a equipe e o autor leem; `team_task_events` ganha `task_proposed`, `task_proposal_accepted` e
`task_proposal_rejected`. Quem publica, aprova e lê está no ADR 0021 §2 e §6.

### `badges`, `badge_images` e `profile_badges` (#34, #503, ADR 0006 §8 e ADR 0007 §3)
`badges` (catálogo): `id`, `scope_unit_id`, `created_by` (nulo se a conta saiu), `name` (2 a 60,
único na unidade sem diferença de caixa), `description` (até 300), `rule_type` (`manual`, `event`, `worked_with`, `milestone`, `attendance`, `mission_completed`,
`team_mission_completed`, `points_threshold`, `elective_course`; `event`, `worked_with`, `milestone`, `attendance` e
`mission_completed` ainda não são criadas), `rule_params` null (jsonb; só em `points_threshold`: `{"points": 1 a 100000}`),
`last_seq`, `created_at`. A medalha de marco com nome de pessoa e história (#71) e a ligação com entregas (#30) ainda não têm coluna.

`badge_images` (1:1, #503): `badge_id`, `image_enc`, `updated_at`. Quem cria a medalha envia JPEG, PNG ou WebP
de até 2 MB e escolhe zoom, posição, giro e formato; o navegador só sugere o recorte. O servidor confere o tipo
pelos primeiros bytes e gera um WebP 256x256 sem EXIF nem outro metadado (redonda: cantos transparentes); o
original não é guardado, então ajustar depois é enviar de novo. A imagem fica no banco (a produção não roda o
serviço `storage`, ADR 0009), cifrada: não por sigilo, mas para a API não aceitar bytes que não passaram pelo
reencode. Lê quem lê o catálogo, pela rota `/medalha/<id>` (404 igual para inexistente e sem permissão; medalha
sem imagem mostra um desenho padrão); grava quem gerencia a medalha (`create_badge`, `set_badge_image`, que grava
`badge_image_changed` só com ids). 20 envios por hora por pessoa, contando os que falham
(`app.badge_image_attempts`: quem e quando, apagado depois de uma hora ou com a conta). **A imagem é pública entre
os membros: sem foto de pessoa nem dado pessoal** (aviso na tela).

`profile_badges` (concedidas): `id`, `profile_id` (cascata com a conta), `badge_id`, `seq` ("você é o
N-ésimo"; nunca é reaproveitado), `awarded_at`, `awarded_by`, `reason` (3 a 300), `revoked_at`,
`revoked_by`, `revoked_reason`, `shown`, `position`. Uma concessão ativa por pessoa e medalha; revogar não apaga.

**`name`, `description`, `reason` e `revoked_reason` são texto livre, e os três primeiros são
públicos entre os membros: não levam dado pessoal** (nome, contato, endereço, dado sensível). Toda
tela que grave um deles (#35) avisa isso ao lado do campo. Telas (#35): `/coordenacao/medalhas` cria e revoga; a concessão é no perfil da pessoa
(`/pessoas/[id]`), só para quem tem medalha do próprio escopo. A justificativa e o motivo vão no corpo do
POST, nunca na URL nem em log.

**No perfil (#37, ADR 0007 §3: "medalhas são visíveis").** A medalha nasce visível; o dono escolhe quais
mostra e em que ordem (`shown`, `position`; sem grant de `select`, gravadas só por `set_my_award_prefs`),
em `/medalhas`. Todo membro ativo vê no perfil de outro membro ativo (`public_profile_badges`) as
não revogadas e não ocultadas: nome, descrição, imagem, unidade, número, data e justificativa; nunca o
motivo de revogação nem quem concedeu. A RLS de `profile_badges` não muda: ocultar vale para o perfil, e
a coordenação da unidade da medalha continua vendo a concessão. Risco baixo aceito: o número (`seq`) é
por medalha, então quem reúne os números de uma medalha em muitos perfis nota que falta um, o que indica
que alguma concessão está oculta, revogada ou saiu com a conta, sem dizer de quem. Se incomodar, o
perfil deixa de mostrar o número.

**Automática de missão de equipe (#434, ADR 0019 §8).** Uma só, nacional (não revela a equipe), criada na primeira
conclusão. `complete_team_mission` a concede a quem teve tarefa aprovada na missão e é membro de verdade, uma vez por
pessoa (a revogada não é refeita); quem conclui também recebe, porque a aprovação da própria tarefa é sempre de outra
pessoa. Sem quem concedeu (`awarded_by`, `created_by` e ator do audit nulos), nome e justificativa fixos, nada da
missão. `grant_badge` a recusa; revogar e trocar a imagem, só quem gerencia as medalhas nacionais. Sem retroativo.

**Automáticas por pontos e de curso optativo (#36, #71; `20261223100000`).** As duas saem na transação da aprovação, uma vez
por pessoa (a revogada não é refeita), só a membro de verdade no alcance da medalha, sem quem concedeu e com justificativa
fixa.
- `points_threshold`: criada por `create_badge` com `p_threshold`. Um gatilho do `points_ledger` compara o total da pessoa, de
  todas as casas e já corrigido. A correção não tira a medalha. Quem já passou do limite quando ela é criada a recebe no
  próximo lançamento. Quem a criou não a recebe.
- `elective_course`: uma só, nacional, criada no primeiro uso. Sai quando o curso optativo aprovado não tem medalha escolhida,
  mesmo valendo 0 ponto, e nunca para quem publicou. Nome e textos, provisórios, moram em `app.elective_badge_text()`.
- `create_course` aceita `p_badge`, com a mesma regra da atividade (ADR 0021 §9).

**Quem pode** (a regra mora só em `app.my_badge_units`): monitor ou gestor com escopo sobre a unidade
da medalha cria, concede, revoga e vê as concedidas. Líder de equipe e coordenação de casa ficam
fora até decisão. Ninguém concede a si, quem criou não recebe a própria medalha e ninguém revoga a
que recebeu. Recebe quem é membro de verdade (`app.is_member_profile`: liberado, termo vigente, perfil
completo e casa aceita; quem está na `/espera` não recebe) e tem vínculo aberto na unidade da medalha
ou abaixo (nacional: qualquer membro). Medalha de unidade arquivada não é mais concedida; revogar
continua possível.

**Quem lê:** o catálogo, todo membro ativo (sem `created_by` nem `last_seq`); a concedida, na tabela,
a própria pessoa e quem pode na unidade (sem `awarded_by` nem `revoked_by`). A lista pública de quem
recebeu, respeitando o que cada um escolheu mostrar, é da #37.

**Sem escrita direta:** `create_badge`, `grant_badge` e `revoke_badge` gravam `badge_created`,
`badge_granted` e `badge_revoked` no `audit_log` (alvo = quem recebeu), sem nome nem justificativa.
Em "Baixar meus dados" entram as recebidas, inclusive revogadas, e as que a pessoa concedeu (só nome
da medalha e data, sem ids nem quem recebeu). Excluir a conta apaga as recebidas e anula a autoria nas
demais.

### `portfolio_items` e `member_evaluations` (ADR 0007)
`portfolio_items`: `id`, `profile_id`, `url_enc` (🔒), `kind` (`video`, `image`, `text`, `other`), `title` (1 a 80, em claro; a tela avisa que quem vê o perfil lê), `position` (1 a 3, única por pessoa: é o limite de 3).
Cada pessoa adiciona e apaga os próprios (sem edição); lê quem `app.can_view_profile` deixa. O servidor valida o link (`https`, sem usuário, porta nem IP) **antes de cifrar** e de novo ao mostrar; a prévia incorporada é só do YouTube, montada a partir do id do vídeo, e só carrega com o clique de quem está vendo (antes disso nada vai ao Google) (ADR 0007 §5). Sai em "Baixar meus dados" e **Excluir a conta** apaga (`cascade`).
`member_evaluations`: `id`, `profile_id`, `evaluator_id`, `unit_id`, `axis` (`team`,
`house`), `mission_id` null, `cycle_ends_on`, `grade_enc`, `note_enc` null, `created_at`
(avaliação dupla, ADR 0008 §3). Só INSERT; leitura por
`app.request_evaluation_access` (gera `evaluation_viewed`).

### `member_map_counts` e o mapa dos membros (#24)
`counted_on` (date), `unit_id`, `area_kind` (`municipality` ou `district`), `area_code` (código IBGE), `people` (> 0).
Não tem dado pessoal: é a contagem de pessoas ativas (`access_status` e `status` ativos) por unidade do vínculo aberto e
por município do perfil; na capital, também por distrito.
- **Como é calculada:** sem cron nem timer. A primeira chamada do dia (horário de Brasília) de `public.member_map`
  roda `app.member_map_refresh()`, que, sob uma trava, apaga a contagem anterior e grava a do dia. As outras chamadas do
  dia usam essa. Não fica histórico.
- **Leitura:** RLS ligada, nenhuma política e nenhuma permissão para `anon` ou `authenticated`. Só `member_map(rmsp|sp, p_unit)`
  lê, e só para monitor ou gestor ativo. Ela devolve, para cada área do mapa, só a faixa (`< 5` (zero incluído), `5–9`,
  `10–19`, `20–49`, `50–99`, `100–199`, `200+`, regra única em `app.member_map_band`), somando as unidades do escopo de
  quem vê (ou só a de `p_unit`, que precisa ser uma unidade em que a pessoa tem papel, #661). Nunca número exato nem total, para que nem a subtração entre áreas, nem entre o município e os seus
  distritos, nem entre dias revele uma área pequena.
- **Risco que sobra:** sondagem de limiar ao longo dos dias. Quem olha o mapa todo dia vê uma área passar de `< 5` para
  `5–9` (ou o contrário) e sabe que, naquele dia, alguém entrou ou saiu ali, mas não quem. A contagem diária e a ausência
  de histórico limitam isso a uma mudança por dia, e só dentro do escopo de quem vê. Registrado na revisão do #498; filtro
  novo ou contagem mais frequente pedem rever.
- **Só por POST:** `member_map` é `volatile` (grava a contagem) e recusa GET e HEAD (`request.method`), que ficaria em cache e
  em log de URL.
- **Uma pessoa, uma vez:** a conta usa o vínculo aberto de `unit_members` (no máximo um por pessoa, índice único); o de
  casa mora em `house_members` e fica fora.
- **Desenhos:** os caminhos SVG por código IBGE ficam em `src/modules/member-map/geo/`, gerados por
  `npm run map:generate` a partir das malhas do IBGE, que não entram no repositório. O script confere o sha256 dos
  downloads e para se o arquivo mudar. São quatro: RMSP e distritos da capital (detalhados, para o zoom), o estado de SP
  com os 645 municípios (editor de regiões) e o Brasil por UF, com a sigla como código (coordenações estaduais).

### `audit_log`
`id`, `actor_id`, `event` (`contact_viewed`, `role_granted`,
`role_revoked`, `member_moved`, `logo_approved`, `export`, `badge_granted`, `badge_revoked`, `submission_approved`,
`submission_rejected`, `points_adjusted`, `account_deleted`, `allowlist_imported`,
`access_granted`, `access_blocked`, `data_exported`, `house_accepted`, `questionnaire_consented`, `consent_accepted`,
`member_blocked`, `member_unblocked`, `house_analysis_requested`, `house_analysis_resolved`,
`house_changed`, `house_ended`, `house_window_opened`, `house_window_closed`, `contact_requested`, `contact_granted`,
`contact_refused`, `contact_revoked`, `activity_links_viewed`, `member_relocated`, `relocation_requested`,
`relocation_request_approved`, `relocation_request_refused`, `relocation_request_cancelled`, `relocation_request_expired`,
`relocation_request_closed`, `registration_released`),
`target_id`, `item_count`, `reason`, `term_version`, `house_key`, `activity_id`, `created_at`.
`member_relocated` (#743, ADR 0028): `actor_id` é quem remanejou (ou arquivou a região), `target_id` a pessoa,
`from_unit_id`/`to_unit_id` a origem e o destino. Os `relocation_request*` (#753) têm a mesma forma, com quem agiu em
`actor_id` (nulo quando expirou ou fechou sozinho) e, em `relocation_requested`, o motivo em `reason`.
`activity_links_viewed` (#742, ADR 0027): `actor_id` é quem leu os links das redes, `target_id` a pessoa e
`activity_id` a atividade (só neste evento); sem o link nem motivo. Uma vez a cada 10 minutos por pessoa e atividade.
Os dois eventos somam no mesmo limite de 60 pessoas distintas por hora, em `view_contact` e em
`activity_response_links_for`, e a pessoa vê os dois em "quem acessou o meu contato" (`list_contact_views`, tipo
`activity_links`) e em "Baixar meus dados" (ADR 0010).
`item_count` só existe em evento de lote (`allowlist_imported`, `registration_released` e outros): a quantidade, nunca os itens.
`reason` existe nas decisões de acesso (`manual`, fila do gestor; `import`, liberação
automática na importação), em `house_accepted` (a forma de entrada: `self` ou
`questionnaire`) e em `contact_viewed` (o tipo do contato: `whatsapp`, `social` ou `email`); nesses
eventos é obrigatório. Em `member_blocked` é opcional (`impersonation`, `conduct` ou `other`). Em `contact_viewed`, `actor_id` é quem viu e `target_id` a pessoa vista. `term_version` é a versão do termo do questionário: obrigatória em
`questionnaire_consented` e em `house_accepted` pelo questionário. Em `house_accepted`,
`actor_id` e `target_id` são a pessoa e `house_key` é a casa (obrigatória). `house_changed`: o
ator é quem trocou (a pessoa, motivo `self`, ou a coordenação, motivo `coordination`), o alvo é a
pessoa e `house_key` é a casa nova. `house_ended` (#702): o ator é quem encerrou, o alvo é a pessoa e
`house_key` é a casa encerrada; sem motivo. `house_window_opened` e `house_window_closed`: o ator é a
coordenação nacional; sem alvo, motivo nem casa.
Pedido de contato (#534): `contact_requested` (ator = quem pediu, alvo = o dono),
`contact_granted`, `contact_refused` e `contact_revoked` (ator = o dono, alvo = quem pediu), todos com a
equipe em `unit_id`; nunca o contato nem os tipos. `contact_revoked` leva o motivo: `owner`, `left_team` ou
`team_archived`; na revogação automática o ator é quem fez a mudança (ou o dono, sem sessão).
A coordenação **não** lê esses quatro eventos (`app.can_read_audit`).
Em `house_analysis_requested`, ator e alvo são a pessoa; em `house_analysis_resolved`, o ator é a
coordenação nacional e o alvo é a pessoa. Nenhum dos dois leva as respostas, o totem nem a casa.
**Leem a coordenação nacional e quem ela delegou sobre aquela pessoa**: o gestor territorial comum
que gerencia a pessoa não. `questionnaire_access_granted/revoked` (ator = a nacional, alvo = o
gestor): só a coordenação nacional os lê; o gestor os vê no próprio arquivo.
`questionnaire_result_viewed` (ator = quem abriu o resultado ou o caso, alvo = a pessoa vista; sem conteúdo, um por ator e alvo a cada 10 minutos,
gravado por `log_questionnaire_view`, só para quem pode ler os dados do alvo; sobre si, só a coordenação, #318): só a
coordenação nacional o lê; a pessoa vista o vê no próprio arquivo. `questionnaire_coordination_access()`
diz ao menu e às telas se quem chama é a nacional e/ou delegado (só para o 404; não concede nada).
Registros antigos da #76 (alvo = unidade de casa, sem `house_key`) ficam como estão. Nunca
respostas do questionário.
**Nunca contém dados pessoais em claro.** Quem lê (`app.can_read_audit(evento, alvo, ator,
casa)`): `allowlist_imported`, o gestor da raiz; eventos sobre uma pessoa, o gestor com escopo
sobre ela; `house_accepted`, também o coordenador da casa do registro, dentro do seu território,
enquanto a pessoa está nessa casa (#132); e a própria pessoa lê os seus `house_accepted` e
`questionnaire_consented`. A coordenação não lê `questionnaire_consented`, mas o `house_accepted`
que ela lê vai inteiro, com a forma de entrada e, pelo questionário, a versão do termo. Ninguém grava, altera nem apaga pela API: só as funções do banco.
Um trigger recusa `UPDATE`, `DELETE` e `TRUNCATE` até para o dono do banco: o log só aceita
inserções. `account_deleted` (#18): ator e alvo = o id da conta apagada, que fica como uuid solto
em todos os eventos (veja "Excluir minha conta"). Limpeza (retenção, LGPD) precisa de migration própria que desligue o trigger de
forma explícita; nenhum teste ou migration atual limpa o log.

### "Baixar meus dados" (#20, LGPD art. 18)
A pessoa baixa, pelo botão da página inicial, **da tela de espera** (#130, parte 1: quem está `waitlisted` também tem o direito
de acesso) **ou da tela do bloqueio** (#703: quem está `blocked` também; a rota exige só a sessão, sem o portão de acesso, e o banco lê só as linhas dela), um JSON com tudo o que a plataforma guarda sobre
ela. O servidor chama `public.export_own_data()` (`security definer`) com o JWT dela; a função
lê só as linhas de `auth.uid()` (perfil, contato, vínculos de território e de casa inclusive
encerrados, aceites do termo do questionário, o resultado do questionário (casa, **totem** e **notas por eixo**, cifrados e decifrados pelo servidor; formato 9 do arquivo), as medalhas recebidas e o nome e a data das que concedeu (#34; formato 14), os pedidos de
análise (com as respostas, se abertos, idem), as concessões de acesso que recebeu, papéis (com a casa do coordenador de casa),
eventos do `audit_log` cujo alvo é a pessoa (as trocas de casa, `house_changed`, da pessoa ou da coordenação; **sem** `locked_until`, que não existe mais), os `house_accepted` e `questionnaire_consented` que
ela fez (#132), quem acessou o contato dela, os pedidos de contato que fez ou recebeu (#534) e os remanejamentos (`relocations`: origem, destino e data, sem quem autorizou; ADR 0028), e os pedidos de remanejamento já encerrados (`relocation_requests`, formato 25; #753)) e devolve os valores ainda cifrados. O servidor
decifra (ADR 0003) e acrescenta o e-mail de login, lido da sessão, e, de quem entrou com o Google, nome, nome completo, foto e e-mail do perfil que o Auth guarda (`conta.perfilDoGoogle`, formato 24; #378, ADR 0003).

- **Fica de fora:** `whatsapp_hmac`, os HMACs de e-mail (lista e espera), ids de terceiros
  (`granted_by`, `actor_id`), colegas de unidade e o próprio id interno. Dos vínculos e papéis
  vão só o nome e o tipo da unidade; da casa, o nome da config (ou a chave, se saiu da config). De quem acessou o contato (ADR 0010, #119) vão o nome,
  o tipo do contato e quando, nunca o id. Dos pedidos de contato (#534) vão o lado (pediu ou
  recebeu), a situação, os tipos e as datas do próprio lado; a outra ponta aparece só como
  "membro da equipe", sem id nem nome. Quem pediu vê a situação da tela (pendente, liberado ou não
  liberado) e nunca a data da decisão; os eventos de pedido não entram nos registros da auditoria.
- **Auditoria e limite:** cada exportação grava `data_exported` (ator e alvo = a pessoa, sem
  dado pessoal); a 6ª na mesma hora é recusada (erro 54000). O contador é o próprio
  `audit_log`, que só aceita inserções.
- **Resposta:** anexo `meus-dados-AAAA-MM-DD.json`, `Cache-Control: private, no-store`. O
  conteúdo nunca vai para log (R11).

### "Excluir minha conta" (#18, LGPD art. 18, VI)
A pessoa exclui a própria conta pelo link da área Conta (ou da tela de espera, ou da tela do bloqueio), em
`/conta/excluir`. A exclusão é **real e imediata**: não há "conta desativada".

- **Quem:** qualquer pessoa com sessão, inclusive quem está na espera, quem ainda não preencheu o
  perfil e quem está `blocked` (#703). A página fica fora do portão de acesso de propósito. Quem está
  bloqueado cai em `/bloqueado`, que só oferece "Baixar meus dados", "Excluir minha conta" e "Sair";
  toda outra rota volta para lá.
- **Como:** o servidor chama `public.delete_own_account(p_email_hmac)` (`security definer`) com o JWT da
  pessoa e o HMAC do e-mail verificado da sessão (`auth.getUser()` + a chave do servidor, como no
  `resolve_access`). A função **não recebe alvo**: apaga só `auth.uid()`. Se o HMAC não pode ser
  calculado, o servidor não exclui (falha fechada). Nunca `service_role` (R6): o app
  não tem essa chave. O dono da função é quem roda as migrations: `supabase_admin`
  (superusuário) no servidor, onde o `postgres` deve ser NOLOGIN (conferir em volumes anteriores à #95: `docs/OPERACAO.md`), e `postgres` no `supabase start`
  local. Os dois apagam `auth.users` e leem `auth.sessions`.
- **Confirmação forte:** escrever `EXCLUIR` (conferido no servidor, com Zod) **e** ter entrado
  há no máximo 10 minutos. O **banco** confere pela sessão do JWT: o `session_id` (assinado
  pelo GoTrue) precisa existir em `auth.sessions`, ser da pessoa e ter `created_at` (a hora do
  login) de no máximo 10 minutos. Renovar o token não muda a sessão (E2E ao vivo confere).
  Sem `session_id` ou sem a sessão, falha fechado (erro `PT401`, `reauth_required`). A tela
  só usa o `amr` do JWT como pista para mostrar a confirmação ou o botão "Sair e entrar de
  novo"; se o banco recusar, ela passa a pedir o login. Cookie roubado ou aparelho esquecido
  aberto não bastam.
- **O que some:** `auth.users` e, em cascata, sessões, identidades e tokens do GoTrue,
  `profiles`, `profile_contacts`, `unit_members`, `house_members` e `role_assignments` da pessoa,
  `access_waitlist_hmac`, `questionnaire_consents`, `questionnaire_results`, `house_analysis_requests`, `consent_acceptances`, `app.profile_save_attempts` e `app.member_block_attempts`. A função
  apaga também o rastro do GoTrue com e-mail e IP (`auth.audit_log_entries`, pelo id ou pelo
  e-mail exato da conta, lido antes de apagar) e o `auth.flow_state`. Depois, a sessão é encerrada e a pessoa vê `/conta-excluida`.
- **O que fica dos outros:** quando a pessoa aparece no dado de outra
  (`role_assignments.granted_by`, `unit_members.ended_by`, `house_members.ended_by`), a linha fica e a referência vira
  nula. O trigger de `ended_by` aceita esse nulo só quando o perfil citado não existe mais.
- **`audit_log`:** continua só-inserção (o trigger não muda; ninguém pseudonimiza linhas). Os
  eventos antigos guardam o id da conta apagada como uuid solto, sem FK: sem `auth.users` e
  sem perfil, nada no banco liga esse id a uma pessoa. A função grava `account_deleted` (ator e
  alvo = o id apagado, sem mais nada). Esse evento serve também para **reaplicar** a exclusão
  quando um backup antigo for restaurado (`docs/OPERACAO.md`). Gestores não leem esse evento
  pela API (o escopo depende de vínculo, que já não existe). O JWT de uma conta apagada vale
  até expirar; por isso um trigger recusa evento cujo `actor_id` não é uma conta existente, e
  nada mais é gravado com o uuid morto (nem pelo dono do banco).
- **A lista de autorizados:** `access_allowlist` é a lista que a organização importa (só HMAC do
  e-mail, sem ligação com a conta). A exclusão de conta **não bloqueada** não mexe nela: se a pessoa
  quiser sair da lista, o pedido vai à organização, que a reimporta sem ela. A exclusão de conta
  **bloqueada** (#703, decisão da #130, opção A) tira dela o HMAC do e-mail da sessão, na mesma
  transação: se a pessoa voltar com o mesmo e-mail, cai na espera, e nada dela fica guardado (nem
  marca de bloqueio, nem HMAC). O banco não tem a chave do HMAC; sem ela ninguém calcula o de outro
  e-mail, e nenhuma função devolve HMAC. `access_allowlist.added_by` é uuid solto.
- **Contagem anônima de ações:** os lançamentos de `points_ledger` ficam, sem dono. Missões e
  entregas do catálogo ainda não têm tabela; a regra abaixo diz como tratam a exclusão.
- **Backups:** saem do ar com menos de 4 semanas (7 diários + 4 semanais, `docs/OPERACAO.md`),
  dentro dos 35 dias que o termo promete.

#### Regra para tabelas novas (`on delete`)
Toda tabela que cita uma pessoa precisa sobreviver à exclusão da conta sem guardar nada dela:

| Caso | `on delete` | Exemplos (alguns futuros) |
|---|---|---|
| A linha é **dado da pessoa** | `cascade` | `profile_skills`, `profile_badges`, `portfolio_items`, `mission_run_members` |
| A pessoa é **autora/ator** numa linha de outra pessoa ou de uma unidade | `set null` | `granted_by`, `ended_by`, `reviewed_by`, `awarded_by`, `created_by`, `member_evaluations.evaluator_id` |
| **Contagem anônima** que precisa ficar (ações da unidade) | `set null` na coluna da pessoa | `points_ledger.profile_id`, `step_submissions.submitted_by`: o lançamento fica para a unidade, sem dono |
| Log só-inserção | **sem FK** (uuid solto) | `audit_log.actor_id`/`target_id` |

- `restrict` ou `no action` para `auth.users`/`profiles` é proibido: impediria a exclusão. O
  teste `supabase/tests/delete_own_account.test.sql` falha se alguma FK de `public`/`app`
  fizer isso.
- Exceção decidida: as mensagens diretas que ela mandou ficam com quem recebeu (ADR 0023).
- Texto livre que possa identificar a pessoa numa linha que fica (ex.: `badges.story` de uma
  medalha com `named_after_profile_id`) precisa ser apagado junto, na própria função ou por
  trigger.
- Trigger que "protege" uma coluna de referência (como o de `ended_by`) precisa aceitar o nulo
  da cascata.
- Quem cria tabela que cita pessoa acrescenta uma linha da pessoa A no teste da exclusão: a
  checagem `leftovers` varre toda coluna uuid e falha se o id sobrar.

## Acesso

A matriz completa está em [`adr/0002-permissoes-hierarquicas.md`](adr/0002-permissoes-hierarquicas.md).
Toda política RLS usa as funções `app.can_*`, e toda mudança atualiza
`supabase/tests/permissions_matrix.test.sql`.

- **Totem para os membros (#303):** `public.member_totems(pessoas)` (security definer, até 200) devolve a quem é membro
  ativo só `(profile_id, totem_enc)` de pessoas ativas com totem definido; nunca notas, respostas nem assinatura. Quem
  decifra é o servidor do app (AAD `questionnaire_results.totem_enc.<id>`), e o navegador recebe só o código. A RLS da
  tabela não muda. Ver ADR 0014 (revisão de 28/11).
- **Casa para os membros (#303):** `public.member_houses(pessoas)` (security definer, até 200) devolve a quem é membro
  ativo só `(profile_id, house_key)` da casa **aceita e vigente** de pessoas ativas; nunca vínculo, datas, forma de entrada,
  resultado nem totem. A RLS de `house_members` não muda (só a própria pessoa e a coordenação leem a tabela). O servidor
  valida a chave contra as casas da config. É a medalha da casa do perfil público (#305).

  **A própria linha (#318):** a RLS (`app.can_read_questionnaire_data`) deixa a pessoa ler o próprio resultado só
  enquanto ela está em onboarding (`app.is_onboarding_member()`: liberada pela lista), não "qualquer membro". As
  funções `coordination_chosen_houses`, `coordination_other_house_results` e `log_questionnaire_view` incluem quem
  chama apenas se for da coordenação (`app.manages_root()` ou `app.holds_questionnaire_grant()`); quem não é
  não recebe a própria linha nem grava auditoria sobre si.
- **Novidades da página inicial (#307, ADR 0022):** `public.news`.
  - **O que guarda:** a unidade, a casa opcional (`house_key`), o título (até 80), o texto (até 280), o link https opcional, a validade e o arquivamento.
  - **Validade:** obrigatória, de 14 dias por padrão, no máximo 90 depois da publicação (*check* `news_expires_window`). As novidades antigas sem validade receberam a publicação + 90 dias.
  - **Quem escreve:** só `publish_news` e `archive_news`.
    - **Na unidade toda:** publica o gestor com escopo sobre a unidade.
    - **Numa casa:** publica só o líder daquela casa (`house_coordinator`) na própria unidade, como as atividades do ADR 0021.
    - **Arquivar:** o gestor com escopo e, na de casa, o líder dela (`app.manages_news`).
  - **Quem lê** (RLS `app.sees_news`): o membro ativo, a novidade da própria unidade e as de cima; a de casa, só quem é daquela casa (vínculo aceito). O texto é puro, sem HTML.
  - **Auditoria:** `news_published` e `news_archived` guardam quem, quando e **qual novidade** (o id em `target_id`, sem chave estrangeira), nunca o texto.
  - **Gestão:** a tela de gestão lista pelo que a pessoa pode arquivar (`list_managed_news(unidade, casa)`, com a casa), não pela pertença à unidade; o recorte da coordenação escolhida vai como argumento e entra antes do limite de 50 (#685).
  - **Janela de troca de casa:** o cartão "troca de casa aberta" não é linha desta tabela; vem da janela de troca (`cycle_windows_state()`).
- **Novidades lidas (#307, ADR 0022):** `public.news_reads`.
  - **O que guarda:** a pessoa, a novidade e quando ela marcou "Marcar como lida". É uma linha por par; não é campo pessoal novo.
  - **Quem lê e grava:** a pessoa lê só as próprias linhas (RLS). Grava só `mark_news_read`, que é idempotente e responde `PT422` `news_unavailable` ao que a pessoa não vê.
  - **A área da tela inicial:** `unread_news()` traz as não lidas, até 5. Abrir a tela não conta como leitura.
  - **Auditoria:** nenhuma (seria ruído e dado de comportamento).
  - **Exportação:** vai na exportação (`news_reads`: o título e quando).
  - **Excluir a conta:** apaga as linhas (FK `cascade`).
- **Equipes (#28, #29):** a equipe é uma `unit` do tipo `team`, sem tabela nova. Só `create_team`, `add_team_members`, `remove_team_member`, `set_team_lead` e `archive_team` escrevem em `units` e `unit_members` (sem INSERT ou UPDATE direto), e só monitor ou gestor com escopo sobre a equipe (`app.can_manage_unit`). Cada entrada e saída grava `member_moved` com ator, alvo e as duas unidades (ids, sem nome). Quem sai da equipe volta para a unidade da sua área (a região que a cobre, ou o estado; #528); só equipe sem membros se arquiva; o líder é um só. O teto provisório é de 100 membros por equipe (`teamMaxMembers`, um só lugar no código): o teto é do banco (`app.team_max_members()`): o `add_team_members` recusa quem passaria dele (resposta parcial, sem o motivo) e `p_max` só pode apertá-lo, nunca afrouxá-lo; o app repete o número só para mostrar as vagas, e um teste confere que os dois são iguais. **Papéis pela casa (#526, ADR 0011 item 7):** o líder (`set_team_lead`) e o porta-voz (`set_team_spokesperson(equipe, pessoa|nulo)`, só o `manager` acima da equipe; também `grant_role_by_email` e a RLS) só são nomeados se a casa aceita da pessoa cumpre o papel (`app.house_team_role`; senão `PT422` `team_lead_wrong_house` / `team_spokesperson_wrong_house`). Quem já ocupava o cargo fora da regra continua até ser trocado. Um porta-voz por equipe, sem ciclo: trocar revoga o atual. `team_member_roles(equipe)` (quem coordena a equipe) devolve o papel de cada membro (`lead`, `spokesperson`, `researcher`, `mediator`, `militant`) `house_fits` (falso = cargo fora da regra da casa) e `house_role` (o papel que a casa da pessoa cumpre). A tela da equipe mostra o papel de cada membro, marca "fora da regra da casa" e só oferece "Tornar coordenador" a quem é de Esparta e "Tornar porta-voz" (só ao `manager` acima) a quem é de Atenas; sem ninguém da casa certa, diz que a equipe fica sem. O líder de casa (`house_coordinator`) é nomeado por `grant_house_leader_by_email(email, unidade, casa)` (resposta neutra) e revogado na seção de líderes de casa de `/coordenacao/papeis`: o coordenador regional (`manager` na região) só na própria incubadora ("Líderes de casa da incubadora"); o estadual, no próprio estado e nas regiões abaixo dele; o nacional, na raiz, num estado ou numa região ("Líderes de casa", com o seletor "Território"; #540, ADR 0011 item 7). Nunca numa equipe: o papel só cabe na raiz, num estado ou numa região (`app.house_leader_unit`, também no insert pela RLS). O nomeado é sempre da casa (vínculo aceito e aberto com ela) e do território (`app.house_leader_fits`), seja quem for que nomeie, pela função ou pelo insert direto (RLS; ADR 0011 §5). Quem nomeia na própria região ou no próprio estado é `app.manages_house_leader_unit`. Um porta-voz vigente por unidade também no banco (índice único parcial). As telas ficam em `/coordenacao/equipes` (criar, abrir, coordenador, porta-voz, tirar, arquivar) e na busca de pessoas (`/coordenacao/pessoas`), onde se marcam as pessoas e se escolhe a equipe. A tela lê pelo escopo de papel (RLS), sem função de listagem própria, e hoje o atalho da coordenação e a busca de pessoas exigem papel de gestor (`manager`); o monitor abre `/coordenacao/equipes` pelo endereço, mas ainda não marca pessoas na busca.
