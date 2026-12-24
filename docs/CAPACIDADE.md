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
- **Volume:** nenhum. Só as contas `carga-*` (115 no `esperado`; 900 a mais no `pico`), com o volume atual do banco.
- **Contas:** `preparar` e `limpar` usam `/auth/v1/admin`, que de fora responde 404 (`deploy/kong.yml`): **como criar
  as contas no staging ainda está em aberto** e se decide antes da janela.
- **O quê:** `esperado` por 10 min (6 páginas/s). Se passar e o dono concordar, `pico` em outra janela. `alem` e `soak`
  não rodam no staging: o primeiro derruba a demo por construção; o segundo ocupa o servidor por 2 h.
- **Parar:** abortar com 5% de erro, p95 > 5 s ou qualquer outro container do servidor afetado.
- **Limpeza:** `carga:usuarios limpar` e conferir que não sobrou `carga-*@exemplo.invalid`. A trilha de auditoria é só
  de inserção, então os eventos da carga **ficam**: uma `skills_searched` por busca, uma `consent_accepted` por
  cadastro, uma `house_accepted` por conta, e as entradas do Auth (`auth.audit_log_entries`).

## Plano de capacidade

O piloto (até 2 mil) pede 6 páginas/s no esperado e 10 no pico. No Mac o app aguentou 65; a estimativa de
[TESTES.md](TESTES.md) para o servidor é de 25 páginas/s, com a CPU do app como primeiro limite, e **ainda não foi medida
lá**. 50 mil cadastrados não cabem.
