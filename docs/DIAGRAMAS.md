# Diagramas: estrutura, papéis e fluxo do pedido

Visão geral para quem chega. A fonte da verdade continua sendo os ADRs
([0002](adr/0002-permissoes-hierarquicas.md), [0005](adr/0005-framework-e-hierarquia-generica.md),
[0007](adr/0007-equipes-rotativas-medalhas-avaliacao.md), [0008](adr/0008-acesso-casas-avaliacao-dupla.md),
[0010](adr/0010-visibilidade-do-contato.md), [0011](adr/0011-casa-nacional-coordenador-por-territorio.md),
[0013](adr/0013-nucleos-fora-do-territorio.md),
[0019](adr/0019-missoes-e-tarefas-de-equipe.md) e [0020](adr/0020-regioes-por-cobertura.md))
e as funções `app.can_*` das migrations. Os diagramas mostram o que está decidido; o que ainda é
intenção do stakeholder vem marcado.

> Revisão com o stakeholder: **pendente** (issue #67).

## 1. Unidades e hierarquia (ADR 0005, 0008, 0011)

Há **dois eixos independentes** (e, proposto, um terceiro: o núcleo). O território é uma árvore (`units`, com `ltree`); a casa é uma
trilha nacional, fora da árvore (`houses`). Cada pessoa tem **um vínculo de território aberto**
(`unit_members`) e **um vínculo de casa aberto** (`house_members`).

```mermaid
flowchart TB
  subgraph T["Eixo do território (units)"]
    direction TB
    BR["Nacional (raiz)"] --> SP["Estado"]
    SP --> RG["Região (incubadora)"]
    RG --> EQ["Equipe"]
    SP --> TR["Equipe sem região"]
  end
  subgraph C["Eixo da casa (houses, nacional)"]
    direction LR
    H1["Casa 1"]
    H2["Casa 2"]
    H3["Casa 3"]
    H4["Casa 4"]
  end
  subgraph N["Eixo do núcleo (circles, ADR 0013)"]
    direction LR
    N1["Núcleo"] --> N2["Subnúcleo"]
  end
  P(("Pessoa")) -- "unit_members: 1 vínculo aberto" --> EQ
  P -- "house_members: 1 vínculo aberto, com aceite" --> H1
  P -. "circle_members: vários, 1 principal, com aceite" .-> N2
```

- A regra de escopo é uma só: quem tem papel na unidade **U** enxerga **U e tudo abaixo**
  (`path <@`). A região e a equipe sem região são opcionais por instância.
- A casa não tem relação com o município. O **coordenador de casa** tem casa **e** território
  (`unit_id` + `house_key`): vê as pessoas ativas daquela casa cujo vínculo de território está
  nele ou abaixo.
- Quem ainda está em `waitlisted` não aparece em nenhum dos dois eixos (ADR 0008 §1).
- **Núcleo (ADR 0013, aceito; sem código ainda):** árvore própria (`ltree`) de núcleos e subnúcleos, fora do
  território, com pessoas de regiões diferentes. Valem **duas hierarquias juntas**: a árvore diz
  *onde* a pessoa alcança e o cargo diz *o quê* ela faz. Só o nível de topo desce a árvore: vê o
  núcleo e os subnúcleos abaixo e pode **remover** pessoas deles (auditado). **A entrada é
  aprovada só pelo topo do próprio núcleo**; o de núcleo acima não aprova. Os cargos intermediários
  valem dentro de cada núcleo. Sem vista para cima nem para os lados, e sem localização.

## 2. Papéis e quem concede quem

```mermaid
flowchart TB
  TA["tech_admin<br/>(sistema, sem dados pessoais)"] -- "concede só o 1º manager da raiz" --> MR
  MR["manager da raiz (nacional)"] -- "concede, em unidade abaixo" --> MG["manager de unidade"]
  MR -- "exceção: na raiz" --> HCN["house_coordinator nacional"]
  MG -- "concede, em unidade estritamente abaixo" --> MO["monitor (coordenador da equipe)"]
  MG --> SPK["spokesperson (porta-voz da equipe)"]
  MG --> HC["house_coordinator (casa + território)"]
```

`monitor` e `spokesperson` nunca concedem. Regras (`app.can_grant_role`, `app.can_revoke_role`):

- Só um `manager` **ativo** concede, em unidade **estritamente abaixo** da sua. Ninguém concede a si
  mesmo.
- Revoga quem concedeu ou um `manager` acima da unidade. Na raiz, o `manager` ativo da raiz revoga
  também o coordenador nacional de casa, mesmo sem tê-lo concedido (ADR 0011 §5).
- A pessoa comum (membro) não tem linha em `role_assignments`: é só o vínculo.

## 3. O que cada papel vê

```mermaid
flowchart LR
  subgraph Papéis
    M["Membro"]
    MO["Monitor / coordenador da equipe"]
    SP["Porta-voz"]
    GE["Manager"]
    HC["Coordenador de casa"]
    TA["tech_admin"]
  end
  subgraph Dados
    PF["Perfil: nome, habilidades, região<br/>can_view_profile"]
    CT["Contato: WhatsApp, redes, e-mail<br/>can_view_contact"]
    UN["Estrutura de unidades<br/>can_view_unit"]
    AU["Auditoria<br/>can_read_audit"]
    AC["Aprovar a lista de espera<br/>can_decide_access"]
    AL["Importar a lista de autorizados<br/>can_import_allowlist"]
    HM["Encerrar vínculo de casa<br/>can_manage_house_member"]
  end
  M -->|"o próprio; dos demais, o perfil público (conforme #305)"| PF
  M -->|"o próprio; colega só se autorizou"| CT
  M -->|"a sua cadeia até a raiz"| UN
  MO -->|"unidade e abaixo"| PF
  MO -->|"unidade e abaixo, auditado"| CT
  MO --> UN
  MO -->|"unidade e abaixo"| HM
  SP -->|"unidade e abaixo"| PF
  SP -.->|"não vê contato"| CT
  SP --> UN
  GE -->|"unidade e abaixo"| PF
  GE -->|"unidade e abaixo, auditado"| CT
  GE --> UN
  GE -->|"membros do escopo"| AU
  GE --> AC
  GE -->|"só o manager da raiz"| AL
  GE --> HM
  HC -->|"da sua casa, no seu território"| PF
  HC -->|"da sua casa, no seu território, auditado"| CT
  HC -->|"território e cadeia até a raiz"| UN
  HC -->|"a sua casa, no território"| HM
  HC -->|"house_accepted da sua casa"| AU
  TA -->|"estrutura, sem pessoas"| UN
```

Resumo em tabela (o que as funções permitem hoje):

| Papel | Perfil | Contato | Auditoria | Concede papéis |
|---|---|---|---|---|
| Membro | o próprio; dos demais, o perfil público (conforme #305) | o próprio; colegas se ele autorizou (equipe; casa há 7 dias no mesmo território, ADR 0010) | os próprios eventos de casa | não |
| Monitor | escopo | escopo | não | não |
| Porta-voz | escopo | **não** | não | não |
| Manager | escopo | escopo | membros do escopo | monitor, manager, porta-voz e coordenador de casa, abaixo |
| Coordenador de casa | membros da casa no território | idem | `house_accepted` da casa | não |
| tech_admin | **nenhum** | **nenhum** | não | só o 1º manager da raiz |

"Escopo" é a unidade do papel e tudo abaixo. Todo acesso a contato gera `contact_viewed`.
Pessoas que não estão ativas não veem nem são vistas.

## 4. Fluxo do pedido: porta-voz → coordenador da equipe → membros

> **Ainda sem tabela nem função no banco.** O pedido do porta-voz é intenção da reunião de kickoff;
> as missões e tarefas de equipe seguem o ADR 0019.

```mermaid
sequenceDiagram
  autonumber
  participant PV as Porta-voz
  participant CE as Coordenador da equipe
  participant ME as Membros da equipe
  participant CC as Coordenador de casa
  PV->>CE: Pede o trabalho (conteúdo, edição, evento)
  Note over CE: Diretrizes vêm da coordenação.<br/>Decide como executar.
  CE->>ME: Ele ou o líder cria a missão e distribui as tarefas
  ME-->>CE: Entregam (ele ou o líder aprova)
  CE-->>PV: Entrega o resultado
  Note over PV,CE: Fim do ciclo: o porta-voz concede a medalha "trabalhou com"
  PV->>ME: Avaliação reservada
  CE->>ME: Avaliação da equipe
  CC->>ME: Avaliação da casa
```

- O membro **roda** entre porta-vozes: a equipe é da organização, não do porta-voz (ADR 0007 §2).
- O porta-voz só vê o perfil (nome, habilidades, portfólio, medalhas) de quem está na unidade do
  seu papel; não vê contato.
- As avaliações ficam desligadas até o parecer jurídico. Cada uma só é lida por quem avaliou; a
  hierarquia lê por pedido auditado (ADR 0007 §4).

### Estados da tarefa de equipe (ADR 0019)

```mermaid
stateDiagram-v2
  direction LR
  state "A fazer" as todo
  state "Fazendo" as doing
  state "Entregue" as delivered
  state "Aprovada" as approved
  [*] --> todo: criada e atribuída
  todo --> doing: responsável inicia
  doing --> delivered: responsável entrega
  delivered --> approved: coordenação ou líder (nunca o responsável)
  delivered --> doing: devolvida
  doing --> todo: recusada, reatribuída ou saída da equipe
  todo --> todo: recusada, reatribuída ou saída da equipe
  state "Cancelada" as cancelled
  todo --> cancelled: cancelada
  doing --> cancelled: cancelada
  delivered --> cancelled: cancelada
  approved --> [*]
  cancelled --> [*]
```

Recusada ou deixada por quem saiu, a tarefa fica sem responsável e volta para quem distribuiu.
Cancelada sai do quadro.

## 5. Modelo de dados

Gerado das migrations de `supabase/migrations` (schema `public` e as tabelas relevantes de `app`),
um diagrama por área. Legenda: `PK` chave primária, `FK` chave estrangeira, **cifrado** = AES-GCM no
servidor (ADR 0003; o banco só guarda o texto cifrado), **HMAC** = valor derivado para busca ou
unicidade, sem o dado em claro. Os campos listados são os principais; o detalhe de cada coluna, as
regras e as RLS estão em [MODELO_DADOS.md](MODELO_DADOS.md). O teste `tests/diagrama-modelo-de-dados.test.ts`
confere que toda tabela criada nas migrations aparece aqui: **PR que muda o schema atualiza este diagrama.**

### 5.1 Pessoas e acesso

```mermaid
erDiagram
    profiles {
        uuid id PK "= auth.users.id"
        text display_name_enc "cifrado"
        integer municipality_code FK
        integer district_code FK
        char state_code
        text neighborhood_enc "cifrado"
        text status
        text access_status
        text consent_version
        timestamptz consent_at
    }
    access_allowlist {
        uuid id PK
        text email_hmac "HMAC"
        text source
        uuid added_by FK
        timestamptz added_at
    }
    access_waitlist_hmac {
        uuid profile_id PK, FK
        text email_hmac "HMAC"
        timestamptz created_at
    }
    consent_acceptances {
        uuid user_id PK "auth.users.id"
        text version PK
        timestamptz accepted_at
    }
    profile_contacts {
        uuid profile_id PK, FK
        text whatsapp_enc "cifrado"
        text whatsapp_hmac "HMAC"
        text social_links_enc "cifrado"
        timestamptz updated_at
    }
    profile_background {
        uuid profile_id PK, FK
        text education_level_enc "cifrado"
        text education_detail_enc "cifrado"
        text occupation_enc "cifrado"
        timestamptz updated_at
    }
    profile_academy_years {
        uuid profile_id PK, FK
        text year_hmac PK "índice cego do ano"
        text year_enc "cifrado"
        text state "pendente, aprovado ou recusado"
        timestamptz declared_at
        timestamptz decided_at
    }
    profile_photos {
        uuid profile_id PK, FK
        text photo_enc "cifrado"
        timestamptz updated_at
    }
    contact_visibility {
        uuid profile_id PK, FK
        text kind PK
        text scope
        timestamptz updated_at
    }
    contact_requests {
        uuid id PK
        uuid requester_id FK
        uuid owner_id FK
        uuid team_id FK
        text status
        text_array kinds
        timestamptz created_at
        timestamptz decided_at
    }
    team_swap_requests {
        uuid id PK
        uuid profile_id FK
        uuid from_team_id FK
        uuid to_team_id FK
        text status
        timestamptz created_at
        timestamptz closed_at
    }
    skills {
        uuid id PK
        text name
        text category
        text_array aliases
        boolean active
    }
    profile_skills {
        uuid profile_id PK, FK
        uuid skill_id PK, FK
    }
    skill_suggestions {
        uuid id PK
        uuid profile_id FK
        text name "texto livre da pessoa; vira nome do catálogo se aprovado"
        text status "open, approved ou rejected"
        uuid decided_by FK "coordenação nacional"
        timestamptz decided_at
        timestamptz created_at
    }
    profile_badge_prefs {
        uuid profile_id PK, FK
        text badge_kind PK "house ou totem"
        smallint position "ordem no perfil público"
        boolean shown
        timestamptz updated_at
    }
    profile_item_visibility {
        uuid profile_id PK, FK
        text item PK "habilidades ou portfólio"
        text scope "quem vê, além do escopo"
        timestamptz updated_at
    }
    problem_reports {
        uuid id PK
        uuid reporter_id FK
        text route "caminho da tela, sem query string"
        text message "texto livre, até 1000"
        text status "new ou handled"
        timestamptz created_at
        timestamptz handled_at
        uuid handled_by FK
    }
    portfolio_items {
        uuid id PK
        uuid profile_id FK
        text url_enc "link cifrado"
        text kind "video, image, text ou other"
        text title "até 80"
        smallint position "1 a 3"
        timestamptz created_at
    }
    profiles ||--o| access_waitlist_hmac : "espera"
    profiles |o--o{ access_allowlist : "adicionou"
    profiles ||--o| profile_contacts : "contato"
    profiles ||--o| profile_photos : "foto"
    profiles ||--o| profile_background : "formação e atividade"
    profiles ||--o{ profile_academy_years : "turmas (um ano por linha)"
    profiles ||--o{ contact_visibility : "quem vê"
    profiles ||--o{ contact_requests : "pede contato"
    profiles ||--o{ contact_requests : "libera o contato"
    profiles ||--o{ consent_acceptances : "aceitou o termo"
    profiles ||--o{ profile_skills : "tem"
    profiles ||--o{ skill_suggestions : "sugere"
    profiles ||--o{ profile_badge_prefs : "escolhe medalhas"
    profiles ||--o{ profile_item_visibility : "escolhe quem vê"
    profiles ||--o{ problem_reports : "relata problema"
    profiles ||--o{ portfolio_items : "mostra trabalhos"
    skills ||--o{ profile_skills : "usada em"
```

### 5.2 Unidades e hierarquia (ADR 0005, 0008, 0011)

```mermaid
erDiagram
    unit_types {
        uuid id PK
        text key
        text label
        smallint level
        boolean is_team
        timestamptz created_at
    }
    units {
        uuid id PK
        uuid type_id FK
        uuid parent_id FK "auto-relação"
        text slug
        text name
        ltree path "caminho na árvore"
        char state_code
        text status
        timestamptz created_at
    }
    unit_members {
        uuid id PK
        uuid unit_id FK
        uuid profile_id FK
        text member_role
        timestamptz joined_at
        timestamptz left_at
        text left_reason "moved, removed ou unknown; nulo se aberto (#69)"
        uuid ended_by FK
    }
    role_assignments {
        uuid id PK
        uuid profile_id FK
        text role
        uuid unit_id FK
        text house_key FK "coordenador de casa"
        uuid granted_by FK
        timestamptz granted_at
        timestamptz revoked_at
        uuid revoked_by FK "quem revogou (#22)"
    }
    profiles {
        uuid id PK
    }
    houses {
        text key PK
    }
    unit_types ||--o{ units : "tipo"
    units |o--o{ units : "pai"
    units ||--o{ unit_members : "membros"
    units ||--o{ contact_requests : "equipe do pedido"
    profiles ||--o{ team_swap_requests : "pede troca de equipe"
    units ||--o{ team_swap_requests : "equipe atual"
    units ||--o{ team_swap_requests : "equipe pedida"
    profiles ||--o{ unit_members : "vínculo de unidade"
    profiles ||--o{ role_assignments : "papéis"
    units ||--o{ role_assignments : "alcance"
    houses |o--o{ role_assignments : "casa coordenada"
```

### 5.3 Casas e questionário (ADR 0008, 0011, 0014, 0016)

```mermaid
erDiagram
    houses {
        text key PK "id da casa na config"
        boolean active
        timestamptz created_at
    }
    house_members {
        uuid id PK
        uuid profile_id FK
        text house_key FK
        text join_method "self ou questionnaire"
        text consent_version FK
        timestamptz joined_at
        timestamptz accepted_at
        timestamptz left_at
        uuid ended_by FK
        boolean moved "encerrado por troca"
    }
    news {
        uuid id PK
        uuid unit_id FK "unidade da novidade; vale dela para baixo"
        text title "até 80, texto puro"
        text body "até 280, texto puro"
        text link "https opcional"
        text house_key FK "nula: a unidade toda; preenchida: só a casa"
        uuid published_by FK
        timestamptz published_at
        timestamptz expires_at "obrigatória, até 90 dias"
        timestamptz archived_at
        uuid archived_by FK
    }
    news_reads {
        uuid profile_id PK "quem marcou como lida"
        uuid news_id PK
        timestamptz read_at
    }
    cycles {
        uuid id PK
        int number "único"
        text status "planned, running ou closed"
        date planned_start "opcional"
        date planned_end "opcional"
        timestamptz started_at
        timestamptz closed_at
        uuid created_by FK
    }
    cycle_windows {
        boolean singleton PK "uma linha só"
        text registration_mode "auto, open ou closed"
        text swap_mode "auto, open ou closed"
        timestamptz changed_at
        uuid changed_by FK
        timestamptz swap_opened_at "abertura vigente da troca"
        timestamptz swap_event_at "último evento com a troca aberta"
    }
    questionnaire_term_versions {
        text version PK "schema app"
        timestamptz created_at
    }
    questionnaire_consents {
        uuid profile_id PK, FK
        text term_version PK, FK
        timestamptz consented_at
    }
    questionnaire_results {
        uuid profile_id PK, FK
        text term_version FK
        text house_key FK "casa sugerida"
        text totem_enc "cifrado; o código é visto pelos membros"
        text scores_enc "cifrado, notas"
        text answers_enc "cifrado, últimas respostas; sem leitura pela API"
        text totem_state
        text source
        timestamptz created_at
    }
    house_analysis_requests {
        uuid id PK
        uuid profile_id FK
        text term_version FK
        text_array tied_axes
        text answers_enc "cifrado, só nos pedidos abertos"
        text kind "full ou totem"
        text status
        text resolution
        timestamptz opened_at
        timestamptz created_at
        timestamptz resolved_at
        uuid resolved_by FK
    }
    questionnaire_data_grants {
        uuid id PK
        uuid grantee_id FK
        uuid unit_id FK
        uuid role_assignment_id FK
        uuid granted_by FK
        timestamptz granted_at
        timestamptz revoked_at
        uuid revoked_by FK
    }
    profiles {
        uuid id PK
    }
    units {
        uuid id PK
    }
    role_assignments {
        uuid id PK
    }
    houses ||--o{ house_members : "um vínculo aberto por pessoa"
    house_members ||--o{ series_events : "mudanças de série (ADR 0029)"
    house_members ||--o{ series_trail_items : "itens da trilha"
    house_members ||--o{ series_trail_links : "links das redes da trilha"
    houses ||--o| series_trail_houses : "desde quando a trilha vale"
    house_members ||--o| series_trail_videos : "vídeo da análise"
    profiles ||--o{ house_members : "casa escolhida"
    profiles ||--o{ questionnaire_consents : "aceitou o termo"
    questionnaire_term_versions ||--o{ questionnaire_consents : "versão"
    questionnaire_term_versions |o--o{ house_members : "termo do vínculo"
    profiles ||--o| questionnaire_results : "resultado"
    houses ||--o{ questionnaire_results : "casa sugerida"
    questionnaire_term_versions ||--o{ questionnaire_results : "versão"
    profiles ||--o{ house_analysis_requests : "pedido de análise"
    questionnaire_term_versions ||--o{ house_analysis_requests : "versão"
    profiles ||--o{ questionnaire_data_grants : "delegado"
    units ||--o{ questionnaire_data_grants : "escopo"
    units ||--o{ news : "publicadas em"
    houses ||--o{ news : "só da casa"
    profiles ||--o{ news_reads : "marcou como lida"
    news ||--o{ news_reads : "lida por"
    role_assignments ||--o{ questionnaire_data_grants : "papel que sustenta"
```

### 5.4 Localidades e cobertura das regiões (ADR 0020)

```mermaid
erDiagram
    municipalities {
        integer code PK "código IBGE"
        text name
        char state_code
        text metro_region
    }
    districts {
        integer code PK
        integer municipality_code FK
        text name
    }
    profiles {
        uuid id PK
    }
    municipalities ||--o{ districts : "distritos"
    municipalities ||--o{ profiles : "mora em"
    districts |o--o{ profiles : "bairro/distrito"
    unit_coverage {
        uuid id PK
        uuid unit_id FK "região (#528)"
        integer municipality_code FK
        integer district_code FK "nulo: o município inteiro"
        timestamptz created_at
    }
    units {
        uuid id PK
    }
    units ||--o{ unit_coverage : "áreas da região"
    municipalities ||--o{ unit_coverage : "coberto por"
    districts |o--o{ unit_coverage : "coberto por"
    profile_region_overrides {
        uuid profile_id PK "remanejamento (ADR 0028)"
        uuid unit_id FK "região ou estado"
        uuid set_by FK
        timestamptz set_at
    }
    relocation_requests {
        uuid id PK "pedido de remanejamento (ADR 0028 §7)"
        uuid profile_id FK
        uuid from_unit_id FK
        uuid to_unit_id FK
        text reason
        text reason_note "só em other"
        uuid requested_by FK
        text status
        uuid decided_by FK
        timestamptz created_at
        timestamptz closed_at
    }
    profiles ||--o{ relocation_requests : "pedido sobre"
    units ||--o{ relocation_requests : "origem e destino"
    profiles ||--o| profile_region_overrides : "remanejada para"
    units ||--o{ profile_region_overrides : "recebe"
```

A exceção do remanejamento (ADR 0028) fica acima da cobertura: onde a pessoa atua é `app.home_unit` (a exceção, ou a
região que cobre o endereço, ou o estado).

### 5.5 Auditoria e infraestrutura

```mermaid
erDiagram
    audit_log {
        bigint id PK "append-only: sem UPDATE nem DELETE"
        uuid actor_id "sem FK: sobrevive à conta"
        text event
        uuid target_id "sem FK"
        integer item_count
        text reason
        text term_version
        text house_key
        uuid unit_id
        uuid grant_id
        timestamptz created_at
    }
    member_block_attempts {
        uuid actor_id "schema app: limite de tentativas"
        timestamptz attempted_at
    }
    role_grant_attempts {
        uuid actor_id "schema app: limite de 30 concessões por e-mail por hora (#22)"
        timestamptz attempted_at
    }
    profile_save_attempts {
        uuid profile_id "schema app: limite de tentativas"
        timestamptz attempted_at
    }
    photo_upload_attempts {
        uuid profile_id "schema app: limite de 10 envios de foto por hora"
        timestamptz attempted_at
    }
    badge_image_attempts {
        uuid profile_id "schema app: limite de 20 envios de imagem de medalha por hora"
        timestamptz attempted_at
    }
    server_secrets {
        text name PK "schema app: segredo do servidor"
        text value "nunca lido pelo navegador"
    }
```

### 5.6 Missões e tarefas de equipe (ADR 0019)

Escrita só por funções; `team_task_events` não tem FK (guarda uuid soltos) e só aceita inserção.

```mermaid
erDiagram
    team_missions {
        uuid id PK
        uuid unit_id FK "equipe"
        text title "3 a 120, texto puro"
        text description "até 1000"
        uuid owner_id FK "responsável; nulo se saiu"
        date due_on
        text status "open, completed ou cancelled"
        uuid created_by FK
        timestamptz created_at
        timestamptz closed_at
    }
    team_tasks {
        uuid id PK
        uuid mission_id FK
        uuid unit_id FK "a mesma equipe da missão"
        text title "3 a 120, texto puro"
        text description "até 500"
        uuid assignee_id FK "nulo = para redistribuir"
        uuid assigned_by FK "quem distribuiu"
        uuid created_by FK
        date starts_on "opcional, até o prazo (ADR 0024)"
        boolean requires_approval "seguintes esperam a aprovação (ADR 0024)"
        date due_on
        text status "todo, doing, delivered, approved ou cancelled"
        timestamptz delivered_at
        uuid approved_by FK
        timestamptz approved_at
        timestamptz created_at
    }
    team_task_events {
        bigint id PK "append-only: sem UPDATE nem DELETE"
        uuid unit_id
        uuid mission_id
        uuid task_id
        text event
        uuid actor_id
        uuid subject_id
        date old_due_on
        date new_due_on
        text refusal_reason "só em task_refused"
        uuid related_task_id "só nos eventos de dependência"
        uuid related_item_id "só nos eventos de subitem"
        timestamptz created_at
    }
    team_task_dependencies {
        uuid task_id PK "a que espera"
        uuid depends_on PK "a anterior, da mesma missão"
        uuid mission_id FK
        uuid unit_id FK
        uuid created_by FK
        timestamptz created_at
    }
    team_task_items {
        uuid id PK
        uuid task_id FK
        uuid mission_id FK
        uuid unit_id FK
        int position "ordem na tarefa"
        text title "1 a 120"
        timestamptz done_at "null: aberto"
        uuid done_by FK
        uuid created_by FK
        timestamptz created_at
    }
    mission_templates {
        uuid id PK
        text title "3 a 120"
        text description "até 1000"
        uuid anchor_unit_id FK "vale da âncora para baixo"
        uuid owner_id FK "nulo: sem autor"
        text status "active ou archived"
        timestamptz created_at
        timestamptz updated_at
    }
    mission_template_spheres {
        uuid template_id PK
        text sphere PK "nenhuma = Só eu"
    }
    mission_template_tasks {
        uuid id PK
        uuid template_id FK
        int position
        text title "3 a 120"
        text description "até 500"
        boolean requires_approval
        int start_offset_days "dia +N"
        int due_offset_days "dia +N"
    }
    mission_template_dependencies {
        uuid template_id FK
        uuid task_id PK
        uuid depends_on PK
    }
    mission_template_items {
        uuid id PK
        uuid template_task_id FK
        int position
        text title "1 a 120"
    }
    units {
        uuid id PK
    }
    profiles {
        uuid id PK
    }
    units ||--o{ team_missions : "equipe"
    units ||--o{ mission_templates : "âncora (ADR 0025)"
    profiles |o--o{ mission_templates : "dono"
    mission_templates ||--o{ mission_template_spheres : "esferas"
    mission_templates ||--o{ mission_template_tasks : "tarefas"
    mission_template_tasks ||--o{ mission_template_dependencies : "espera"
    mission_template_tasks ||--o{ mission_template_items : "subitens"
    mission_templates |o--o{ team_missions : "veio do modelo"
    team_missions ||--o{ team_tasks : "tarefas"
    team_tasks ||--o{ team_task_dependencies : "espera (ADR 0024)"
    team_tasks ||--o{ team_task_items : "subitens (ADR 0025)"
    profiles |o--o{ team_missions : "responsável"
    profiles |o--o{ team_tasks : "responsável"
```

Atividades da Nacional, do estado e da casa (ADR 0021): mesma regra de escrita; `activity_events` sem FK e só inserção; o curso da casa (ADR 0026) é uma atividade com a linha de detalhes em `activity_courses`; o pedido de links das redes (ADR 0027) fica em `activity_link_checks`, e os links cifrados de cada resposta em `activity_response_links`.

```mermaid
erDiagram
    activities {
        uuid id PK
        uuid unit_id FK "alvo: raiz, estado ou unidade do líder"
        text house_key FK "só na da casa"
        uuid assignee_id FK "atividade para uma pessoa só"
        text title "3 a 120, texto puro"
        text description "até 500"
        date due_on
        text status "open, closed ou cancelled"
        uuid created_by FK
        timestamptz created_at
        integer points "de quem for aprovado; fixo depois da 1a resposta"
        timestamptz closed_at
    }
    activity_responses {
        uuid activity_id PK
        uuid profile_id PK
        text status "doing, delivered, approved ou refused"
        text refusal_reason "lista fechada"
        timestamptz delivered_at
        uuid approved_by FK
        timestamptz approved_at
        timestamptz updated_at
    }
    activity_events {
        bigint id PK "append-only: sem UPDATE nem DELETE"
        uuid activity_id
        uuid unit_id
        text event
        uuid actor_id
        uuid subject_id
        date old_due_on
        date new_due_on
        integer old_points "só na troca do valor"
        integer new_points
        timestamptz created_at
    }
    activity_courses {
        uuid activity_id PK "curso da casa (ADR 0026); sem leitura direta"
        text format "video, online ou in_person"
        text audience "house, unit, state ou national"
        text url "https, host da lista do tipo"
        text place "presencial"
        timestamptz starts_at
        timestamptz ends_at
        timestamptz updated_at
    }
    activity_link_checks {
        uuid activity_id PK "pede links das redes (ADR 0027); sem leitura direta"
        text_array networks "chaves da config, fixas depois da 1a resposta"
        timestamptz updated_at
    }
    points_ledger {
        bigint id PK "só INSERT; sem leitura direta (#32)"
        uuid profile_id FK "nulo se a conta saiu"
        uuid unit_id "solto"
        text house_key FK "casa creditada"
        uuid activity_id "solto"
        integer points "negativo só na correção"
        text reason "activity, course ou adjustment"
        boolean elective "curso de outra casa"
        bigint adjusts_id "o lançamento corrigido"
        text adjustment_reason "error, fraud ou duplicate"
        uuid created_by FK
        timestamptz created_at
    }
    activity_response_links {
        uuid activity_id PK "FK composta para a resposta, com cascata"
        uuid profile_id PK
        text network PK
        text url_enc "cifrado; some na aprovação e ao encerrar"
        timestamptz updated_at
    }
    units {
        uuid id PK
    }
    profiles {
        uuid id PK
    }
    houses {
        text key PK
    }
    units ||--o{ activities : "alvo"
    houses |o--o{ activities : "da casa"
    activities ||--o| activity_courses : "curso"
    activities ||--o| activity_link_checks : "pede links"
    activity_responses ||--o{ activity_response_links : "links"
    profiles |o--o{ points_ledger : "recebe pontos"
    houses |o--o{ points_ledger : "creditada"
    activities ||--o{ activity_responses : "respostas"
    profiles ||--o{ activity_responses : "responde"
```

### 5.7 Medalhas (#34)

Escrita só por `create_badge`, `set_badge_image`, `grant_badge`, `revoke_badge` e, nas automáticas, `complete_team_mission` e os gatilhos da aprovação e do livro de pontos.

```mermaid
erDiagram
    badges {
        uuid id PK
        uuid scope_unit_id FK "unidade a que a medalha pertence"
        uuid created_by FK "nulo se a conta saiu"
        text name "2 a 60, único na unidade"
        text description "até 300, pública"
        text rule_type "manual, team_mission_completed, points_threshold ou elective_course"
        jsonb rule_params "só em points_threshold: o limite"
        integer last_seq "último número de ordem"
        timestamptz created_at
    }
    profile_badges {
        uuid id PK
        uuid profile_id FK "cascata com a conta"
        uuid badge_id FK
        integer seq "N-ésimo a receber"
        timestamptz awarded_at
        uuid awarded_by FK
        text reason "3 a 300, pública"
        timestamptz revoked_at
        uuid revoked_by FK
        text revoked_reason
        boolean shown "o dono mostra no perfil"
        smallint position "ordem no perfil"
    }
    badge_images {
        uuid badge_id PK,FK "cascata com a medalha"
        text image_enc "WebP 256x256 cifrado"
        timestamptz updated_at
    }
    units ||--o{ badges : "tem"
    badges ||--o| badge_images : "imagem"
    badges ||--o{ profile_badges : "é concedida"
    profiles ||--o{ profile_badges : "recebe"
```

### 5.8 Mapa dos membros (#24)

Contagem do dia, sem pessoa: escrita só por `app.member_map_refresh()` (primeira leitura do dia) e lida só por
`member_map`, que devolve faixas. RLS sem política e sem permissão para `anon` e `authenticated`.

```mermaid
erDiagram
    member_map_counts {
        date counted_on PK "o dia (Brasília); a de antes é apagada"
        text area_kind PK "municipality ou district"
        integer area_code PK "código IBGE"
        uuid unit_id PK "unidade do vínculo aberto (sem FK: fotografia do dia)"
        integer people "maior que zero; nunca sai daqui"
    }
    units {
        uuid id PK
    }
    units ||..o{ member_map_counts : "contagem do dia"
```

### 5.9 Mensagens diretas (ADR 0023)

A escrita é só por funções; cada um lê o que é seu. A denúncia aponta o relato da fila em `problem_reports` (5.1).

```mermaid
erDiagram
    conversations {
        uuid id PK
        uuid started_by FK
        timestamptz created_at
    }
    conversation_participants {
        uuid conversation_id PK
        uuid profile_id PK "a caixa de cada um"
        uuid peer_id FK "nulo: conta excluída"
        timestamptz last_message_at
    }
    messages {
        uuid id PK
        uuid conversation_id FK
        uuid sender_id FK "nulo: conta excluída"
        text body_enc "AES-256-GCM; nulo depois de apagada"
        timestamptz created_at
        timestamptz read_at
        timestamptz erased_at
    }
    message_retained {
        uuid message_id PK "apagada para os dois, 7 dias"
        text body_enc
        timestamptz retained_at
    }
    message_hidden {
        uuid message_id PK
        uuid profile_id PK
        text reason "deleted ou blocked"
    }
    message_blocks {
        uuid blocker_id PK
        uuid blocked_id PK
        timestamptz created_at
    }
    message_reports {
        uuid id PK
        uuid conversation_id FK
        uuid message_id FK "nulo: a conversa"
        uuid reporter_id FK
        uuid reported_id FK
        uuid problem_report_id FK
        text reason
        text status
        timestamptz created_at
        timestamptz resolved_at
        uuid resolved_by FK
    }
    message_search_attempts {
        uuid profile_id FK "schema app: limite da busca"
        timestamptz created_at
    }
    conversations ||--o{ conversation_participants : "participa"
    conversations ||--o{ messages : "tem"
    messages ||--o| message_retained : "guardada"
    messages ||--o{ message_hidden : "escondida de"
    conversations ||--o{ message_reports : "denunciada"
```

## O que ainda não existe

- Núcleos, cargos internos, reuniões e presença: só o ADR 0013 (aceito), nas issues #168 a
  #170, bloqueadas por missões e pontos; nas perguntas 91 a 93 valem os padrões.
- Porta-voz do ciclo e avaliação (dupla): sem código ainda, nas issues #69 e #72. O painel da casa
  (ADR 0008 §3) e as funções `app.can_*` dele ainda não têm issue própria.
