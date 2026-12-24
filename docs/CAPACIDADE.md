# Capacidade e carga (#75)

Cenários, como rodar e o que já se sabe. Os SLOs são os de [TESTES.md](TESTES.md) §5; as medições de banco, app e disco
também estão lá ("Capacidade do servidor").

## Cenários (`tests/load/`)

| `CENARIO` | O que faz | Duração | Para quando |
|---|---|---|---|
| `fumaca` | uma passada em cada fluxo, para validar telas e formulários | segundos | p95 < 1,5 s, erros < 1% |
| `esperado` | 5 páginas/s logadas + 1 busca/s com mapa | 10 min | p95 < 500 ms, erros < 1% |
| `pico` | 9 páginas/s + 1 cadastro/s (termo e perfil) | 15 min | p95 < 1,5 s, erros < 2% |
| `alem` | sobe de 10 a 120 páginas/s, 2 min por degrau | até 12 min | aborta com 5% de erro ou p95 > 5 s |
| `soak` | 3 páginas/s | 2 h | p95 < 500 ms, erros < 1% |

Fora por falta da funcionalidade: placar (#58) e validação de entrega de missão (#30, #32). Os pontos de atividades e cursos
já existem, mas ainda não têm cenário. O login fica de fora de
propósito: as sessões são criadas antes (Turnstile e limite do Auth), e o limite de e-mails é a #73.

## Rodar no local

```bash
npm run setup && npm run db:seed-volume -- --count 2000 --sim-local
npm run build && npm start   # outro terminal, em produção: exige as chaves de teste de playwright.config.ts
CARGA_API_URL=http://127.0.0.1:54321 CARGA_ANON_KEY=… CARGA_SERVICE_ROLE_KEY=… npm run carga:usuarios -- preparar --novos 1   # a fumaca cadastra uma pessoa; o pico pede 900
k6 run -e CENARIO=fumaca -e ALVO=http://127.0.0.1:3000 tests/load/k6/carga.ts
npm run carga:usuarios -- limpar && npm run db:seed-volume -- --clean --sim-local
```

- `preparar` cria 15 gestores e 100 membros, e as contas novas de `--novos`; sem as que o cenário pede, o k6 para antes
  de começar. O banco deixa cada pessoa fazer 60 buscas por
  hora, por isso as buscas giram entre os gestores.
- O Auth local aceita 30 verificações de link em rajada e 100 a cada 5 min: para criar as contas, suba `token_verifications`,
  `sign_in_sign_ups` e `token_refresh` em `supabase/config.toml`, reinicie o Supabase e **não** faça commit disso.
- Use o k6 instalado no host. Pelo contêiner (Docker Desktop, `ALVO=http://host.docker.internal:3000`), 1% das conexões
  falhou com `dial: i/o timeout`, sem erro no app; o mesmo cenário no host teve zero falhas.
- As sessões valem 1 h: rode `limpar` e `preparar` antes de cada cenário. No `soak`, cada VU guarda o cookie que o app
  renova (são 40 VUs para 100 membros, um por pessoa). O script
  recusa qualquer alvo que não seja local; o staging exige `STAGING_HOST=<host>` e `CONFIRMO_STAGING=sim`. Produção nunca.

## Resultados (local, 22/12/2026)

2 mil perfis fictícios, build de produção (um processo Node), app, banco e k6 no mesmo Mac arm64 de 14 núcleos.
**Não vale como capacidade do servidor**, que é menor e dividido.

| Cenário | Pedidos | Erros | p95 | Uso |
|---|---|---|---|---|
| `esperado` | 5.404 | 0 | 74 ms | app até 29% de um núcleo, 216 MiB |
| `pico` (900 cadastros) | 15.300 | 0 | 41 ms | app até 41%, 237 MiB |
| `alem` | 28.005 | 0 | 3,6 s | satura perto de 65 páginas/s; app ~1,1 núcleo (pico 3,4), até 2,7 GiB |

- `esperado` e `pico` cumprem os SLOs com folga.
- No `alem`, o primeiro limite é o processo único do app: a latência sobe, a fila cresce na memória e nenhum pedido
  falha. O PostgREST teve picos curtos de CPU (até 8 núcleos) que não foram investigados.
- `soak` (2 h) não foi rodado.

## Plano para o staging (só com o ok do responsável)

O staging é a **demo**: o banco nunca é recriado, e o `db:seed-volume` **não** roda nele (ele mesmo recusa). O servidor
é dividido com outros projetos.

- **Antes:** backup do banco conferido (#84); aviso de janela; vigia de CPU e memória ligado; horário sem demonstração.
- **Volume:** nenhum. Só 101 contas `carga-*` (15 gestores, 85 membros e 1 nova, usada pela fumaça), com o volume
  atual do banco.
- **O quê:** a fumaça e depois `esperado` por 10 min (6 páginas/s). `pico` só com novo ok, em outra janela. `alem` e
  `soak` não rodam no staging: o primeiro derruba a demo por construção; o segundo ocupa o servidor por 2 h.
- **Parar:** o k6 aborta sozinho com 5% de erro (de pedido ou de página) ou p95 > 5 s, medidos a partir de 30 s. Parar
  à mão (Ctrl-C) se qualquer outro container do servidor for afetado.
- **Limpeza:** `carga:usuarios limpar` e conferir que não sobrou `carga-*@exemplo.invalid`. A trilha de auditoria é só
  de inserção, então os eventos da carga **ficam**: uma `skills_searched` por busca, uma `consent_accepted` por
  cadastro, uma `house_accepted` por conta, e as entradas do Auth (`auth.audit_log_entries`).

### Criar e apagar as contas (no servidor)

`preparar` e `limpar` usam `/auth/v1/admin`, que de fora responde 404 (`deploy/kong.yml`). Por isso rodam no servidor,
num container Node temporário na rede interna do staging, falando com `http://kong:8000`. As chaves vão do arquivo de
segredos direto para o container: não são copiadas nem saem do servidor. A trava só aceita esse endereço com
`AMBIENTE_DE_TESTES=1`, que a produção não tem. A imagem do app não serve: ela não leva `scripts/` nem `tests/`.

Como root, em `bash`, com `SEGREDOS` apontando para o `secrets/env` do **staging** (o projeto sai dele, para não
misturar ambientes):

```bash
PROJETO=$(sed -n 's/^COMPOSE_PROJECT_NAME=//p' "$SEGREDOS")
git clone --depth 1 https://github.com/felipemaion/Complexo42.git carga && cd carga
docker run --rm -v "$PWD":/w -w /w node:22 npm ci --ignore-scripts
carga() {
  docker run --rm --network "${PROJETO}_interna" -v "$PWD":/w -w /w \
    --env-file <(grep -E '^(ANON_KEY|SERVICE_ROLE_KEY|FIELD_ENCRYPTION_[A-Z_]+|BLIND_INDEX_KEY|AMBIENTE_DE_TESTES)=' "$SEGREDOS") \
    -e CARGA_API_URL=http://kong:8000 -e CONFIRMO_STAGING=sim node:22 sh -c \
    'CARGA_ANON_KEY="$ANON_KEY" CARGA_SERVICE_ROLE_KEY="$SERVICE_ROLE_KEY" exec node --conditions=react-server \
     --experimental-strip-types --import ./scripts/ts-resolve.mjs scripts/carga-usuarios.mjs "$@"' sh "$@"
}
carga preparar --gestores 15 --membros 85 --novos 1
# copie tests/load/sessoes.json (scp) para o mesmo caminho na máquina do k6
```

Só **depois do teste**, no mesmo shell, o outro bloco. A pasta só é apagada se o `limpar` terminar: o `sessoes.json`
é o único registro das contas criadas. Se ele falhar, rode de novo (retoma de onde parou).

```bash
carga limpar && cd .. && rm -rf carga
```

O k6 roda de fora, pela URL pública:
`k6 run -e CENARIO=fumaca -e ALVO=https://<host> -e STAGING_HOST=<host> -e CONFIRMO_STAGING=sim tests/load/k6/carga.ts`
e depois o mesmo com `CENARIO=esperado`. Fora do local o script exige o `CENARIO`, recusa `alem` e `soak` e, antes da
carga, confere que `/entrar` manda `X-Robots-Tag: noindex` (só o ambiente de testes manda): endereço da produção é
recusado. O `sessoes.json` tem sessões de gestor: apague-o nas duas máquinas ao terminar.

## Plano de capacidade

O piloto (até 2 mil) pede 6 páginas/s no esperado e 10 no pico. No Mac o app aguentou 65; a estimativa de
[TESTES.md](TESTES.md) para o servidor é de 25 páginas/s, com a CPU do app como primeiro limite, e **ainda não foi medida
lá**. 50 mil cadastrados não cabem.
