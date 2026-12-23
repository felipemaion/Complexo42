# Plano de testes e pentest

Só ferramentas gratuitas (R19). Escrever os testes de cada funcionalidade continua sendo
trabalho da issue dela (R2, R5, R16); aqui está **o que roda quando** e **o que ainda falta**.
Plano da #68; as lacunas viraram issues, listadas no §2.

## 1. O que roda e quando

| Quando | O que | Onde |
|---|---|---|
| **Em todo PR** (CI) | Guardrails: gitleaks, campos pessoais proibidos (R4), testes bash de `deploy/` | job `guardrails` |
| | Lint, tipos, Vitest (unidade e contratos de configuração) e build | job `app` (`npm run check`) |
| | pgTAP: RLS em toda tabela, matriz de permissões, guardas de privilégio, regras por tabela | job `database` (`supabase test db`) |
| | Playwright sem banco e com Supabase local (login, perfil, casa, contato, navegação, exclusão, fluxo completo, equipes da coordenação) | jobs `e2e` e `e2e-live` |
| | Imagem Docker: sem `.env`, não-root, `/api/healthz`; Trivy (alto/crítico com correção reprova) | job `image` |
| | `npm audit --omit=dev` (alto/crítico com correção reprova; o resto, relatório) | job `dependencies` |
| | Semgrep `p/typescript` + `p/nextjs` (achado `ERROR` reprova; o resto, relatório) | job `semgrep` |
| | Staging de mentira (#319): banco só com migrations (`migra.sh`, sem seed), app pelo compose do deploy, passos de operador pelos scripts, E2E do caminho inteiro; a matriz reverte os três consertos de 28/11 e exige a falha | job `staging` (`scripts/staging-ci.sh`) |
| **Antes do deploy** (staging, #82) | Os mesmos jobs verdes na `main`; `restore-test.sh` com o backup real, todo mês, à mão (#84) | CI + `deploy/` |
| **Antes do lançamento** (#39) | Pentest do §4, carga do §5, revisão manual de segurança | staging |

**Login social (#291).** `e2e/google-negativo-live.spec.ts` cobre os erros da volta do login com um provedor **falso**
(`[auth.external.keycloak]` em `supabase/config.toml`, só local e CI; o servidor não o tem), sem chamar o Google: o GoTrue
não deixa trocar o endereço do Google, então o teste troca o provedor no caminho. O que é próprio do Google fica fora.

## 2. Cobertura por risco

| Risco | Já coberto | Lacuna |
|---|---|---|
| **RLS** | `rls_enabled`, `permissions_matrix`, um pgTAP por tabela e função; `privilege_guards` (#68): função definer com `search_path` fixo, `anon` só executa lista curta e não tem tabela | Matriz gerada papel × tabela × operação, em vez de casos à mão (#154) |
| **Cripto** (R13) | Vitest de `src/server/crypto/`; rotação da chave num Postgres descartável (`deploy/recifrar-banco.test.sh`); CHECK de valor cifrado; varredura de colunas em texto puro | Ensaio da rotação da chave no staging (#50); teste que lê o banco e prova que `*_enc` não é texto legível (#155) |
| **XSS** | ESLint barra `innerHTML` e afins (`tests/eslint-xss.test.ts`); `react/no-danger`; teste de redes sociais; CSP com nonce (#152): `src/server/csp.test.ts` e `e2e/csp.spec.ts` (todo `<script>` com o nonce, Turnstile carrega, nada bloqueado) | E2E que injeta `<script>` em todo campo de texto (#156) |
| **Auth** | Vitest de sessão, rotas, Turnstile e erros; E2E do link mágico e da senha (definir, entrar, senha errada genérica, recuperar, remover); política da senha; travas do compose e do Kong (`tests/senha-gotrue.test.ts` e `ci.yml`); allowlist | E2E de toda rota protegida sem sessão → login (#156); expiração e reuso do link (passo 3 do §4); reautenticação por código de e-mail para sessão com mais de 24 h (ADR 0018, fora da v1) |
| **Deploy** | Testes bash de deploy, backup e segredos; `ci-hardening` (actions por SHA); `check-image.sh`; montagem do servidor e backup + restauração com par `age` descartável no job `staging` (#84); npm audit, Trivy e Semgrep (§3) | O `deploy.sh` em si (pull por digest, sincronia da infra) só roda com dublês |
| **Cabeçalhos HTTP** | `tests/security-headers.test.ts` (#68): nosniff, frame, referrer, permissions, HSTS; CSP do proxy com nonce novo por requisição, até no redirecionamento (#152) | Conferir no staging que o proxy de borda não remove os cabeçalhos |
| **Acessibilidade e visual** (#324) | `e2e/a11y.spec.ts`: axe (WCAG 2.2 AA) no tema Cinema, sempre escuro (#540), em 390 e 1440 px, sem rolagem horizontal, em todas as telas (públicas sempre; logadas no job com banco); `tests/design-tokens.test.ts`: nenhuma cor ou fonte fixa nos componentes, só os tokens de `globals.css`, e as cores da instância com 4,5:1 sobre o fundo escuro | Capturas visuais automáticas (comparação de imagem) |
| **Desempenho** | Nada | §5 inteiro (#74, #75) |

## 3. Ferramentas

| Ferramenta | Para quê | Por que esta |
|---|---|---|
| Vitest | Unidade e contratos | Já no projeto; rápido, sem servidor |
| pgTAP | RLS, permissões, funções SQL | Testa a regra onde ela mora (R15) |
| Playwright | Ponta a ponta, XSS, rotas protegidas | Já no projeto; só Chromium |
| axe-core (`@axe-core/playwright`) | WCAG 2.2 AA nos E2E | Gratuita (MPL-2.0), roda dentro do Playwright |
| gitleaks | Segredo no histórico | Já no CI |
| `npm audit`, Trivy | Dependências e imagem | Sem conta, saída própria para CI |
| Semgrep (`p/typescript`, `p/nextjs`) | Padrão inseguro no código | Regras públicas, roda local e no CI |
| OWASP ZAP (`zap-baseline`, depois ativo) | Pentest automatizado do app | Imagem Docker; o modo baseline é passivo |
| Nuclei (modelos de exposição e configuração) | Painéis, arquivos e portas expostos | Só leitura nos modelos escolhidos |
| k6 | Carga (§5) | Script em JS |
| Lighthouse CI | Desempenho no celular (Android de entrada, 4G) | Gratuita |

## 4. Roteiro de pentest

**Alvo: somente o staging, com dados fictícios (#82). Nunca a produção**, nem para "só olhar".
Antes de cada execução, confirmar o alvo: o `/api/healthz` do endereço testado deve responder
como staging.

**Dentro do escopo:** o app web, `/auth/v1/*` e `/rest/v1/*` do staging, o proxy e os
cabeçalhos. **Fora:** produção, o servidor (SSH, painel do provedor), Cloudflare, GitHub,
engenharia social e negação de serviço. Contas: só as fictícias do seed.

> **404 não é ausência de rota.** Teste que roda contra a **URL pública** do
> staging recebe `404` em `/auth/v1/signup`, em `/rest/v1/*` e em
> `/auth/v1/admin/*` — é o Kong terminando o pedido de propósito, pelo
> `X-Forwarded-For` que o proxy acrescenta (ADR 0018 §3). Pela rede interna os
> mesmos caminhos respondem normalmente. Quem automatizar conferência de fora
> deve **esperar** esses 404 em vez de tratá-los como regressão; e quem
> precisar do `admin/generate_link` numa medição tem de chamá-lo de dentro do
> servidor.

**Regras**

1. Janela combinada com o gestor; avisar a equipe antes de começar.
2. Se aparecer dado real no staging, parar e tratar como incidente (`SECURITY.md`).
3. Achado vira reporte **privado** de vulnerabilidade no GitHub, nunca issue pública.
4. Provar, não extrair: mostrar que dá, sem baixar dados.
5. Guardar relatório e comandos fora do repositório; nada de URL de staging commitada.

**Passos, em ordem**

| # | Passo | Ferramenta | Passa quando |
|---|---|---|---|
| 1 | Cabeçalhos, TLS, cookies (`Secure`, `HttpOnly`, `SameSite`) | ZAP baseline | Nenhum alerta médio ou alto |
| 2 | Exposição: painéis, `.env`, Studio e Postgres acessíveis de fora | Nuclei + `nmap` no endereço público | Só 80 e 443 respondem |
| 3 | Auth: enumeração de e-mail, força bruta, reuso e expiração do link, rate limit | ZAP + curl | Resposta igual para e-mail existente e inexistente; 429 no limite |
| 4 | Autorização: com o JWT de cada papel, ler e escrever em tabelas e funções fora do escopo | Script contra `/rest/v1` | Tudo negado (R14, R15) |
| 5 | Injeção e XSS em campos de texto, URL e redes sociais | ZAP ativo, só nos campos do app | Nada executa; sai escapado |
| 6 | Dado pessoal: nenhuma resposta traz `*_enc` nem texto puro de outro aluno | Script sobre as respostas do passo 4 | Zero ocorrências |
| 7 | Reteste dos achados corrigidos | O mesmo passo | Issue fecha |

Roda **antes do lançamento** (#39) e de novo a cada mudança grande de auth, permissão ou proxy.
O item 1 roda sozinho depois de cada deploy no staging (#157, job `zap` do `deploy.yml`): ZAP baseline, só
passivo, nunca contra a produção. Antes de varrer, o job confere pelo healthz que o alvo é o staging com a imagem
recém-implantada. O spider não envia formulário e fica fora do `/auth/v1`. Não sobe artefato (o repositório é
público): só id, risco, nome e contagem, no log e no resumo da execução. Alerta médio ou alto reprova, a não ser
que esteja em `security/zap-excecoes.tsv` com padrão e justificativa; o padrão restringe a exceção às instâncias
justificadas, e uma instância nova da mesma regra reprova (`scripts/zap-avalia.sh`). Ao lado dele, o job
`e2e-staging` (#82) abre as páginas públicas do staging de verdade num Chromium, só lendo, e confere faixa, `noindex`,
`robots.txt`, CSP sem bloqueio, Turnstile e o commit no healthz (`e2e/staging-real.spec.ts`). O restante é manual,
guiado por esta tabela.

## 5. Desempenho e capacidade

Cenários, execução e plano de capacidade em [CAPACIDADE.md](CAPACIDADE.md) (#75); o limite de e-mails do
login, em #73. **Teste de carga nunca roda em produção**: usa o staging, o Supabase auto-hospedado no servidor
próprio (ADR 0009), que divide CPU, memória e disco com outros projetos.

| Cenário | Descrição | Meta (SLO) |
|---|---|---|
| Esperado | Piloto, ~2 mil cadastrados | p95 < 500 ms, erros < 1% |
| Pico | 30–50% da base cadastrando em 15 min depois de um disparo no WhatsApp | p95 < 1,5 s, erros < 2% |
| Além da margem | Subir a carga até quebrar, para saber o que quebra primeiro | Sem meta; registrar o primeiro limite |
| Soak | Horas em carga moderada | Memória e conexões estáveis |

**Busca de pessoas por habilidade (#23).** A meta é menos de 500 ms com 50 mil perfis. A medição é manual e fica **fora do
CI**: `psql "<banco local>" -f scripts/skill-search-benchmark.sql` gera 50 mil perfis fictícios numa transação (que no fim
desfaz tudo) e imprime o `EXPLAIN (ANALYZE, BUFFERS)` do miolo da busca (uma habilidade; duas com E, em SP). Confira o
"Execution Time" e que o plano usa o índice de habilidade, não Seq Scan. O pgTAP só confere que os índices existem: com poucas
linhas o planejador escolhe Seq Scan e um teste de `EXPLAIN` ficaria instável.

Medido em 03/12/2026 (#415), como `authenticated`, com o volume do `db:seed-volume`, no Supabase local de um Mac
(tempo de execução; "antes" é a medição da #411):

| Busca | Papel | 50 mil | 500 mil | antes, 50 mil | antes, 500 mil |
|---|---|---|---|---|---|
| 1 habilidade (OU) | membro sem papel | 1 ms | 1 ms | 12,2 s | 112 s |
| 1 habilidade (OU) | gestor `br.sp` | 29 ms | 484 ms | 8,3 s | 83 s |
| 1 habilidade (OU) | gestor `br.sp.abc` | 23 ms | 387 ms | | |
| 1 habilidade (OU) | gestor nacional | 10 ms | 154 ms | 0,14 s | 2,3 s |
| 2 habilidades (E) em SP | gestor `br.sp` | 29 ms | 475 ms | 2,3 s | 22,6 s |
| 2 habilidades (E) em SP | gestor nacional | 7 ms | 110 ms | 0,05 s | 0,62 s |
| 1 habilidade (OU) | coordenador da maior casa em SP | 45 ms | 912 ms | | |

As seis primeiras linhas são a mediana de 5 rodadas; a do coordenador de casa é uma
rodada do `skill-search-benchmark.sql`. No volume, quase todo o estado de SP está no escopo do gestor `br.sp`.

**Perfis em volume (#74).** `npm run db:seed-volume -- --count 2000 --sim-local` (ou `50000`, `500000`) carrega perfis 100%
fictícios no **banco local** do Supabase, para medir desempenho (a busca por habilidade usa esse volume quando ele existe).
Nome e WhatsApp saem cifrados pelo mesmo código do app (`src/server/crypto`) com a **chave de teste** do `.env.local`; conta
`vol-N@exemplo.invalid`, telefone `+5511900` + 6 dígitos a partir de 100000 (a faixa reservada do projeto, a mesma do seed pequeno; fictício só por convenção). Distribuição:
capital com 35% e o resto da RMSP em Zipf, 1 a 8 habilidades por perfil (a maioria 2 a 4, as primeiras do catálogo mais
populares), distrito onde o município tem mais de um, uma casa aceita, uma equipe de SP (o vínculo de estado que a ativação abre é fechado) e as **turmas** declaradas (os anos de `config/instance.ts`;
20% sem ano, 70% com um, 10% com dois; 70% aprovados, 25% pendentes, 5% recusados; ano cifrado e com índice cego, como no app). Depois dos perfis, as equipes ganham
trabalho: a cada 20 membros, uma missão com uma tarefa por pessoa, nos vários estados do quadro, parte das missões concluída, e
a trilha de eventos (50 mil perfis dão 2,5 mil missões, 50 mil tarefas e 183 mil eventos). Depois, as **atividades** (#527): 20 da
Nacional, 20 de SP, 10 por casa e 1 por 100 perfis só para uma pessoa, com a resposta de 1 em cada 10 perfis às coletivas
(50 mil perfis dão 580 atividades e 250 mil respostas). O catálogo tem só 3 equipes em SP,
então cada uma fica muito maior que uma equipe real (~16,7 mil membros com 50 mil). `points_ledger`, entregas e missões
individuais ainda não têm tabela (#30, #32): entram quando existirem. A mesma `--seed` gera as mesmas pessoas; rodar de novo ignora o que já existe; `--clean` apaga só
as contas `vol-*` e o trabalho das equipes do volume (para a trilha só-inserção das missões, desliga e religa o gatilho na
mesma transação; só o dono da tabela faz isso, e o script só roda no local). Precisa do `npm run setup`; usa o `psql` do host ou, na falta dele, o do contêiner do banco (que entra como `postgres`: da URL de `--db` vale só o nome do banco).

O `db:seed-profiles` (~50 perfis, #8) também roda no CI, com o comando do `package.json` (`e2e/seed-profiles-live.spec.ts`).

*Nunca em servidor.* O script recusa: `NODE_ENV=production`; endereço que não seja `127.0.0.1` ou `localhost`; porta que não
seja a do banco do Supabase local (a de `supabase/config.toml`); falta de `--sim-local`; e banco que já tenha qualquer conta
que não seja fictícia (a demo, por exemplo). O gerador e as travas têm teste (`tests/seed-volume.test.ts`) e o **SQL do lote roda no banco do CI** com 2.000 perfis
(`e2e/seed-volume-live.spec.ts`, no job "E2E com banco", sozinho e depois do resto da suíte, #467: perfis completos, 1 a 8 habilidades, casa aceita, equipe aberta, rodar de
novo não duplica, `--clean` deixa zero); os 50 mil e 500 mil ficam fora do CI. *Tempo e espaço* (Mac M4 Max, Docker,
15/12/2026, com turmas e atividades): 50 mil carregam em 23 s, o banco vai de 17 MB a 270 MB e o `--clean` leva 18 s;
500 mil carregam em 4 min, o banco fica com 2,5 GB e a pasta de dados do Postgres com 3,5 GB. O staging divide o disco do
servidor com outros projetos: carga em volume, só no local.

**Linha de base com RLS (#411).** `psql "<banco local>" -f scripts/perf-baseline.sql`, com o volume carregado (sem `psql` no
host: `docker exec -i supabase_db_complexo42 psql -U postgres -d postgres < scripts/perf-baseline.sql`, o mesmo para os outros
scripts `.sql` daqui). O script fica
fora do CI e roda numa transação desfeita no fim.
- Mede cada consulta das telas **como `authenticated`**, com o `request.jwt.claims` de quatro pessoas do volume:
  - um membro sem papel;
  - uma gestora estadual (`br.sp`);
  - uma gestora regional (`br.sp.abc`);
  - uma gestora nacional (`br`).
- O `EXPLAIN` como `postgres` não vale: ele ignora o RLS.
- Para as telas de coordenação terem o que mostrar, o script cria, só na transação:
  - 5% dos perfis na fila de espera;
  - 30% com resultado do questionário;
  - 1% com caso de casa aberto.
- A saída traz a tabela abaixo (mediana de 5 rodadas; a consulta que passa de 2 s mede uma vez), mais:
  - as consultas mais caras no `pg_stat_statements`;
  - os seq scans por tabela;
  - as chaves estrangeiras sem índice;
  - os índices não usados.
- `-v planos=1` imprime também os planos de dentro das funções (auto_explain).
- A coluna de Seq Scan só enxerga o plano de fora; nas RPCs, as varreduras de dentro aparecem só com `planos=1`.
- `-v rodadas` vai de 1 a 28: a busca por habilidade tem limite de 60 por hora por pessoa.
- No fim, depois do rollback, o script refaz o `analyze`: o rollback não desfaz o `reltuples` que o ANALYZE grava.
- Rodar com 50 mil leva ~10 min; com 500 mil, ~55 min (os gargalos dominam).

Tempo de execução em ms; "membro / estadual br.sp / regional br.sp.abc / nacional".

| Consulta | 50 mil | 500 mil | Plano | Issue |
|---|---|---|---|---|
| Pessoas: listagem por escopo (50) e contagem | 27.484 / 19.287 / 22.589 / 19.838 | 296.375 / 209.459 / 232.863 / 202.811 | **Antes da #414**: `can_view_profile` por linha. Hoje, com 50 mil: 10 / 59 / 39 / 54 (listagem) e 10 / 56 / 37 / 50 (contagem); com 500 mil: 28 / 1.245 / 773 / 1.246 e 28 / 1.231 / 770 / 1.178 | #414, resolvida |
| Busca 1 habilidade (meta 500 ms) | 29.227 / 19.210 / 22.625 / 149 | 110.382 / 88.737 / 93.448 / 1.783 | **Antes do #424**: `can_view_profile` por candidato. Hoje: ≤ 29 ms com 50 mil e ≤ 484 ms com 500 mil (tabela da busca, acima) | #415, resolvida no #424 |
| Busca 2 habilidades (E) em SP | 3.011 / 2.153 / 2.463 / 50 | 29.957 / 24.360 / 26.426 / 604 | **Antes do #424**. Hoje: ≤ 29 ms com 50 mil e ≤ 475 ms com 500 mil | #415, resolvida no #424 |
| Casas: resultados recentes (51) e RPC de outra casa | 12.197 / 12.052 / 12.490 / 7.889 | 124.311 / 129.606 / 127.690 / 83.283 | **Antes da #416**: Seq Scan + `can_read_questionnaire_data` por linha. Hoje: ≤ 16 ms com 50 mil e ≤ 215 ms com 500 mil (índice em `created_at` e a regra em conjunto) | #416, resolvida |
| Casas: casos abertos (51) | 403 / 416 / 415 / 265 | 4.108 / 4.276 / 4.424 / 2.726 | **Antes da #418**: `can_read_questionnaire_data` por linha. Hoje, com 500 mil: ≤ 2 ms (regra em conjunto e índice dos casos abertos) | #418, resolvida |
| Coordenação: fila de espera (50) | 1.084 / 1.119 / 1.118 / 1.120 | 11.374 / 11.509 / 11.629 / 11.725 | **Antes da #417**: `can_decide_access` em cada pessoa da fila. Hoje: 0,2 / 11 / 7 / 9 com 50 mil e 0,2 / 65 / 41 / 60 com 500 mil (escopo uma vez e índice parcial da espera) | #417, resolvida |
| Equipes: membros de uma equipe | 4.667 / 14 / 15 / 15 | 47.282 / 15 / 46.753 / 14 | **Antes da #418**: `can_manage_unit` por vínculo para quem não gere a equipe. Hoje, com 500 mil: 14 / 0,5 / 0,4 / 0,5 | #418, resolvida |
| Perfil próprio, contato, habilidades, portão da casa | ≤ 0,5 | ≤ 2,4 | Index Scan pelo id (o próprio perfil não monta o conjunto da #414) | — |
| Perfil de outra pessoa, casas e totens da página (20) | ≤ 0,2 | ≤ 0,3 | Index Scan | — |
| Papéis dados; as minhas equipes | ≤ 1,1 | ≤ 1,3 | tabelas pequenas | — |

As duas linhas da busca por habilidade são o "antes": filtrava cada candidato por `can_view_profile`, e a gestão estadual e a
regional pagavam quase o mesmo que o membro. A #421 (busca por nome) e o #424 (busca por habilidade, #415) trocaram esse
filtro pelo escopo em conjunto (`app.visible_people`). Os números de hoje estão na tabela da busca, acima. A #414 fez o
mesmo nas políticas de `profiles` e `profile_skills`: a linha é conferida contra `app.visible_profile_ids()`, montado uma vez
por consulta (SubPlan com hash), e o próprio perfil passa direto. Ler o perfil de OUTRA pessoa pela tabela custa montar o
conjunto (até ~60 ms com 50 mil e ~1,2 s com 500 mil); as telas leem os dos outros por RPC: `public_profile` (0,2 ms) e,
nas listas da coordenação, `profile_names`, que aplica a mesma regra só aos ids pedidos (200 nomes em 85 ms com 500 mil,
contra ~6 s dos quatro lotes de 50 pela tabela). As demais linhas ainda filtram linha a linha.

*Leitura.* O que é lido pelo id fica abaixo de 3 ms com 500 mil. O resto cresce na mesma proporção do volume. A causa é uma
só: as políticas e as RPCs chamam funções `app.can_*` em SQL `security definer`, que o Postgres não embute no plano. Cada
linha refaz as buscas de quem chama: `is_active_member` (4 buscas), `my_scopes` e `has_scope_over`. Na medição de 500 mil, o
`pg_stat_statements` contou 3,5 milhões de chamadas a `can_view_profile` e 15 milhões a `is_onboarding_member`.

O membro sem papel paga o custo inteiro sem ver nada, e qualquer pessoa logada pode disparar essas leituras direto no
PostgREST, com o próprio JWT. O gargalo vira, portanto, risco de indisponibilidade, e não só de lentidão. No staging
nenhum papel tem `statement_timeout` (conferido em 03/12): cada requisição dessas roda até o fim, ocupando uma conexão e
um núcleo, e poucas ao mesmo tempo bastam para travar o banco. Um limite no `authenticated` (o Supabase hospedado usa
8 s) contém o custo por requisição, mas a tela passa a dar erro 57014 em vez de demorar (#426). O script não reproduz esse limite:
o `set local role` não aplica as configurações do papel.

*Índices e políticas (#419).* As chaves estrangeiras sem índice ganharam índice, e as funções de quem lê chamadas
soltas nas políticas foram para `(select ...)`. O pgTAP `index_policy_guards` impede que isso volte. Cinco índices não
foram usados na medição com 500 mil e **ficam**, por decisão de 03/12:

| Índice | Na medição, 500 mil | No staging (03/12, 23 perfis, ~6,5 dias) |
|---|---|---|
| `profiles_state_code_idx` | 0 leituras, 11 MB | 0 |
| `profiles_active_location_idx` | 0, 10 MB | 0 |
| `profiles_municipality_code_idx` | 0, 3,5 MB | 0 |
| `house_members_house_open_idx` | 0, 3,2 MB | 5 (do script de contas de teste) |
| `house_members_ended_by_idx` | 0, 3,2 MB | 0 |

Os números não decidem. O staging tem 23 perfis, e com tabela minúscula o planejador prefere a varredura. As consultas
do script não cobrem todos os caminhos do app. E dois desses índices servem chave estrangeira (`municipality_code` e
`ended_by`), usados quando a linha referenciada é apagada. Rever com `pg_stat_user_indexes` em produção, depois de uso
real; somam ~28 MB com 500 mil.

A meta da #23 (busca por habilidade, 500 ms com 50 mil) é cumprida desde o #424, com folga, em todos os papéis; com
500 mil, o coordenador da maior casa de SP fica em 912 ms. A da #74 (listagem por escopo, menos de 200 ms com 50 mil) é cumprida desde a
#414 em todos os papéis. Depois de cada correção, rode o script de novo e atualize esta tabela.

**Listagem por escopo com 50 mil (#74; meta < 200 ms).** Medida em 03/12/2026 com o volume acima, `perf-baseline.sql -v
planos=1`, Supabase local, M4 Max. Consulta: `select id, display_name_enc, municipality_code from public.profiles order by
created_at desc, id limit 50`, como `authenticated`.

| ms (mediana / pior de 5) | membro sem papel | gestor `br.sp` | gestor `br.sp.abc` | gestor nacional |
|---|---|---|---|---|
| Listagem (50) | 10,1 / 10,5 | 57,8 / 58,5 | 43,3 / 45,3 | 56,9 / 62,1 |
| Contagem | 9,5 / 10,0 | 55,7 / 62,3 | 40,9 / 42,7 | 60,7 / 66,2 |

`EXPLAIN (ANALYZE, BUFFERS)` como gestor `br.sp` (primeira execução, com `auto_explain` ligado, por isso mais lenta):

```
Limit (actual time=90.038..90.042 rows=50 loops=1)  Buffers: shared hit=4126 read=1
  ->  Sort (top-N heapsort, 31kB)
        ->  Seq Scan on profiles (actual time=79.837..86.851 rows=47500)
              Filter: (id = próprio) OR (ANY (id = hashed SubPlan 2))
              SubPlan 2 ->  ProjectSet: visible_profile_ids() (actual time=44.758..75.525 rows=47500)
```

O custo é montar uma vez o conjunto visível (#414); a leitura de `profiles` é inteira porque o escopo cobre quase todos.

**Atividades com 50 mil (#74; medida em 12/12/2026, `perf-baseline.sql`, mesmo formato da tabela acima).**

| Consulta | 50 mil (ms) | Situação |
|---|---|---|
| Pessoas: listagem por escopo (50) | 9 / 64 / 45 / 60 | dentro da meta de 200 ms |
| Pessoas: contagem no escopo | 10 / 54 / 43 / 56 | dentro da meta |
| Atividades: as minhas (`my_activities`) | 15 / 16 / 15 / 21 | ok |
| Atividades: listagem pela política (50) | 1 / 2 / 1 / 2 | **Antes da #633**: ~200, com 580 linhas |
| Atividades: contagem pela política | 1 / 2 / 1 / 2 | idem |
| Atividades: fila de uma da Nacional (`activity_queue`) | 0,6 / 26 / 19 / 21 | **Antes da #639**: 3.100 a 5.300 |
| Atividades: as que cuido ou aprovo (`managed_activities`) | 0,3 / 217 / 0,4 / 165 | **Antes da #639**: 185 a 193 s, também para o membro. Quem publica fica pouco acima de 200 ms |

### Capacidade do servidor (#43)

Medido em 04/12/2026. Plano: "até X usuários custa R$ 0; o primeiro limite é Y; resolver custa Z", contra o teto de
R$ 100/mês (R19). A carga com muitos usuários de verdade, no staging, é o #75; os números abaixo são o teto otimista.

**O servidor hoje** (staging, leitura do agente do servidor): ARM A1, 2 OCPU e 12 GB, dividido com 6 containers de outros
projetos (~1 GB de RAM, CPU quase parada). Os nossos limites, em `deploy/docker-compose.*.yml`, somam 2 GB e 1,75 CPU:

| Serviço | Limite | Uso em repouso |
|---|---|---|
| db | 768 MB, 0,5 CPU | 44 MB (23 perfis, banco de 16 MB) |
| app | 384 MB, 0,5 CPU | 71 MB |
| kong | 512 MB, 0,25 CPU | 216 MB |
| auth, rest | 192 MB, 0,25 CPU cada | 22 MB e 18 MB |

Disco: 114 GB livres de 193 GB. Postgres: `shared_buffers` 160 MB, `max_connections` 60. Não há histórico de pico (o
vigia só compara o instante com 90% do limite) e o staging ainda não tem backup (#84).

**Disco e memória por volume** (`db:seed-volume`, depois de `vacuum analyze`; o seed também cria tarefas e eventos de equipe):

| Perfis | Banco | Postgres em repouso |
|---|---|---|
| 0 | 15 MB | 75 MB |
| 2 mil | 25 MB | |
| 50 mil | 206 MB | |
| 500 mil | 1,87 GB (≈ 3,9 KB por pessoa, metade em índices) | 280 MB |

Disco não é limite: 500 mil perfis, com WAL e duas semanas de backup, cabem em menos de 10 GB, supondo o backup como dump
comprimido (menor que o banco; o tamanho real do arquivo não foi medido).

**CPU é o limite.** Medido num Mac M4 Max, com o container preso pelo `docker update --cpus`; um núcleo Neoverse-N1 é
mais lento, então no servidor conte com menos.

- Banco, 500 mil perfis, `pgbench` com o dia a dia de um membro (o próprio perfil, um perfil público, `contact_access` e as
  próprias tarefas): **~50 transações/s com 0,5 CPU**, de 10 a 50 clientes (latência média de 190 ms a 980 ms, sem erro);
  129/s com 1 CPU e 299/s com 2. O `contact_access` era 12,7 ms dos ~17 ms de cada uma; numa passada só (#514), ele
  sozinho foi de 33 para 8 ms por chamada (105 → 293 chamadas/s, 0,5 CPU, 4 clientes), com a mesma regra.
- App (imagem de produção, 0,5 CPU e 384 MB), `/inicio` logado: **~25 páginas/s com 10 conexões** (p50 316 ms, p99 1 s).
  Com 25 conexões, cai para 12/s e o Node **morre por falta de heap** ("JavaScript heap out of memory", saída 139). O
  `restart: unless-stopped` sobe de novo, mas derruba tudo o que estava em voo. **Mais limite não resolve:** numa
  segunda rodada, a config atual aguentou 25 e 50 conexões, e com 512 MB, 1 CPU e `--max-old-space-size=384` o app
  morreu com 25. O heap enche rápido (a amostra por segundo não passou de ~100 MB) e as consultas de `/inicio` devolvem 1
  ou 2 linhas: a causa está no app sob carga, e a investigação é o #500.
  **A causa (#500):** o `fetch` do Next deduplica os GETs, e cada GET do Supabase deixava a chave (com o JWT de quem
  chamou) e uma cópia da resposta numa lista que sobrevivia à requisição. Depois de 500 páginas, ~142 MB ficavam presos
  mesmo após o GC. O cliente Supabase agora passa um `signal` (a saída documentada do Next) e vai direto ao fetch de
  verdade. Resultado: 87 a 91 MB depois do GC, estável em 2 mil requisições, e o dobro de páginas/s com 1 CPU (27 → 55).
  Com a CPU saturada (1 CPU, 50 conexões), o app ainda pode morrer: o trabalho de limpeza fica na fila do event loop. A
  proteção é limitar a concorrência na frente do Node (proxy). **A prova da correção é o `scripts/heap-check.sh`** (à
  mão, com o volume; 6 rodadas de 1000 páginas): a mediana do heap depois do GC foi 193 e 202 MB na versão antiga e 114 e
  131 MB na corrigida, e o teto de 155 MB separa as duas com ~20 MB de folga para cada lado. No CI, o Staging de
  mentira põe 25 conexões numa página logada e reprova se o app reiniciar, mas é só fumaça: com 2 pessoas no banco, ele
  passa também com o fetch antigo (conferido no #505).
  Com 1 e 2 CPUs ficou em ~24/s, porque toda a carga veio de uma só sessão; medir com muitas pessoas é o #75.

**Até quantos usuários.** Hipóteses: no uso normal, 5% da base ao mesmo tempo, uma página a cada 20 s; no pico (tabela
acima), 40% da base se cadastrando em 15 min, ~10 páginas por pessoa.

| Base | Uso normal | Pico | Cabe no servidor de hoje? |
|---|---|---|---|
| 2 mil (piloto) | 5 páginas/s | ~9 páginas/s | Provavelmente; a folga depende de quantas transações do banco cada página custa (não medido) |
| 50 mil | 125 páginas/s | ~220 páginas/s | Não: falta CPU (~5 a 10 vezes o que o app tem) |
| 500 mil | 1.250 páginas/s | — | Não num servidor só; pede outro desenho (cache, réplicas) |

**O que fazer sem custo**, antes do piloto:

1. App: a retenção por requisição foi corrigida (#500). Falta limitar a concorrência no proxy, para o excesso esperar ou
   receber 503 em vez de acumular memória no Node; isso fica com o servidor. Não aumente a CPU do app sem esse limite:
   com 1 CPU e 50 conexões, ele ainda morreu.
2. Feito (#514): `contact_access` numa passada só, ~4 vezes mais barato, com pgTAP de equivalência contra a regra.
3. Guardar o pico de CPU e de memória (o vigia, ou o `sysstat`), para comparar com estes números.
4. Backup do staging (#84).

**Em aberto:** quantas transações do banco custa cada página típica (`/inicio`, `/tarefas`). Sem isso, não dá para juntar as
~25 páginas/s do app às ~50 transações/s do banco, e a folga do piloto fica sem número. Mais CPU no app não mudou as ~24
páginas/s medidas (0,5, 1 e 2 CPUs), então o limite pode estar no banco ou na sessão única do teste; o #75 responde isso.

Uma equipe gigante derrubou o banco de 768 MB (o `team_roster` de 166 mil membros, 10 chamadas juntas), mas só porque o
seed insere direto: o banco limita a equipe a 100 pessoas (`app.team_max_members`).

**Se faltar servidor** (proposta, nenhum serviço contratado; preços de referência, a conferir na data):

- **Oracle, além da cota gratuita:** cada OCPU A1 custa ~US$ 0,01/h e cada GB ~US$ 0,0015/h. Mais 2 OCPU e 4 GB dão
  ~US$ 19/mês (~R$ 105), no teto da R19.
- **VPS ARM só nossa** (ex.: Hetzner CAX21, 4 vCPU e 8 GB, ou CAX31, 8 vCPU e 16 GB): de ~R$ 45 a ~R$ 90/mês, dentro do
  teto. Servidor fora do Brasil é transferência internacional de dados pessoais (LGPD, art. 33): precisa de base no termo
  (#7) antes de mudar.
- Para 50 mil ou mais, o gargalo deixa de ser o tamanho da máquina e passa a ser o desenho (cache das páginas, réplicas do
  app). Isso pede um ADR próprio, com os números do #75.

## 3. Scanners de segurança (#153)

Todos gratuitos e sem conta (R19), em paralelo aos outros jobs.

- **Quando reprovam:** só vulnerabilidade **alta ou crítica com correção disponível** (npm audit, pelo
  `scripts/audit-gate.mjs`; Trivy, pelo `scripts/trivy-gate.py`). No Semgrep, reprova achado `ERROR`
  (`scripts/semgrep-gate.py`). O resto aparece no resumo do job.
- **Exceção é uma a uma, com motivo e validade**, nunca em massa:
  - npm audit: `security/npm-audit-exceptions.json`, com `{ "id": "GHSA-…", "reason": "…", "reviewBy": "AAAA-MM-DD" }`;
  - Trivy: `security/trivyignore.yaml`, com `id`, `statement` e `expired_at`, conferido por `scripts/check-trivyignore.py`;
  - Semgrep: `// nosemgrep: <regra> -- <motivo>` na linha, nunca a regra desligada inteira.
  Exceção vencida volta a reprovar. Relatório com erro (sem rede) também reprova: não medir não é "limpo".
- **"Data limit exceeded" no log do Supabase CLI não é a causa da falha** (#350). O `public.ecr.aws`
  recusa por cota de IP compartilhado, e o CLI cai sozinho no `ghcr.io/supabase` (o log mostra
  `Downloaded newer image for ghcr.io/…`). Se o job falhou, a causa está mais abaixo no log.
  Não fixe `SUPABASE_INTERNAL_IMAGE_REGISTRY`: com ele, o CLI desliga esse fallback.

