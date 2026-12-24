# Runbook de operação (#88)

O que fazer na hora. O detalhe de cada procedimento está em [OPERACAO.md](OPERACAO.md); aqui só o
caminho. **[Oracle]** marca o que depende do servidor e ainda falta escrever ou testar.

| Ambiente | Situação | Quem implanta |
|---|---|---|
| Staging | no ar, só dado fictício, sem backup | todo push na `main` |
| Produção | ainda não existe (#83) | release publicada, com aprovação |

## 1. Algo caiu ou parece errado

1. `curl -s https://<domínio>/api/healthz`: `status`, `version`, `db`, `schema` e `terms`.
2. Logs: `data/logs/app.log` no diretório do deploy; dos serviços,
   `docker compose -f docker-compose.supabase.yml --env-file secrets/env logs --tail 50 <serviço>`
   ([Subir, parar, ver](OPERACAO.md#subir-parar-ver)). Falha no login: olhe o Kong antes de reverter.
3. Começou logo depois de um deploy? Volte a versão (§3).
4. Quem avisar: os mantenedores. **[Oracle]** canal, contatos e quem pode entrar no servidor.

Painel do banco (Studio): só [por túnel SSH](OPERACAO.md#studio-painel-por-túnel-ssh).

## 2. Suspeita de vazamento

**Avise os mantenedores já.** Primeiro **conter**, depois remover, por fim registrar. Os passos estão em
[SECURITY.md](../SECURITY.md#incidente-suspeita-de-vazamento).

- Para cortar o acesso de fora, pare o `kong` (API) e o app. O volume do banco fica: nunca `down -v`.
  **[Oracle]** comandos exatos e nome dos projetos compose de cada ambiente.
- Uma pessoa só comprometida: bloqueie a conta em `/coordenacao/bloqueio`.

## 3. Deploy e volta de versão

- **Normal:** o push na `main` publica a imagem e implanta no staging. Confira `version` no healthz.
- **Automático:** se o teste de fumaça falhar, o `deploy.sh` volta o **app** para a imagem anterior.
- **Voltar à mão:** `gh workflow run deploy.yml -f tag=sha-<curto> -f ambiente=staging`
  (ou `vAAAA.MM.DD` em `production`).
- **Sem o Actions ou sem o registro resolver o digest:** no servidor, `deploy.sh ... emergencia:<tag>`
  ([Deploy do app](OPERACAO.md#deploy-do-app-81)).

Antes de voltar uma versão:

- **O banco não volta.** Migrations são expand/contract; se a última quebrou a versão anterior,
  corrija para frente.
- O deploy normal grava no disco a infra **da imagem escolhida** (compose e `kong.yml`). Se ela mudou
  entre as duas versões, leia [A sincronia da infra](OPERACAO.md#a-sincronia-da-infra-adr-0015);
  o modo `emergencia` não mexe na infra.
- Os scripts em `/opt/complexo42/` são cópia à mão: deploy e merge não os atualizam.

## 4. Segredos

Guardados no `secrets/env` de cada ambiente, com cópia offline; nunca no repositório.

| Segredo | Como girar | Situação |
|---|---|---|
| Senhas dos papéis do Postgres | [`senhas-papeis.sh --rotacionar`](OPERACAO.md#senhas-por-papel-do-postgres); depois recriar o `db` numa janela | escrito |
| Chave de assinatura do questionário | [instalar no banco e no app juntos](OPERACAO.md#questionário-das-casas-adr-0014) | escrito |
| `FIELD_ENCRYPTION_KEY` (cifra dos dados) | [Girar a chave de cifra](#girar-a-chave-de-cifra-50) | escrito; falta o ensaio no staging (#50) |
| `BLIND_INDEX_KEY` | trocar invalida as buscas por e-mail e WhatsApp e a lista de autorizados, que precisa ser **reimportada** (ADR 0003 §3) | **falta** (#50) |
| `JWT_SECRET`, `ANON_KEY`, `SERVICE_ROLE_KEY` | `gen-secrets.sh` gera para ambiente novo | **[Oracle]** troca em ambiente no ar |
| Senha do relay de e-mail | `secrets/env` e o arquivo `.smtp` do vigia | **[Oracle]** depende de #73 |
| Segredo do cliente Google | novo no Google Cloud, `secrets/env`, apagar o antigo | **[Oracle]** reinício necessário |
| Chave do Turnstile, `DEPLOY_SSH_KEY`, chave `age` do backup, token do `rclone`, secret `VIGIA_URLS` | | **[Oracle]** |

Chave trocada depois de um backup: restaurar o backup antigo traz a chave antiga. Confira antes.

### Girar a chave de cifra (#50)

Quando: suspeita de vazamento da `FIELD_ENCRYPTION_KEY`, ou troca periódica. O app fica no ar, salvo dois reinícios. Entre o
passo 3 e o 5 ele grava com a chave nova e lê as duas. **Nenhum deploy** até o passo 5.

Uma vez: instalar `chave-campo.sh`, `recifrar-banco.sh` e `recifrar.mjs` em `/opt/complexo42/`
([como](OPERACAO.md#script-instalado-no-servidor-não-é-código-implantado)). Em cada sessão de terminal, como root:

```bash
set -a; . /etc/complexo42/<ambiente>.conf; set +a
export APP_CONTAINER=<container do app> DB_CONTAINER=<container do banco>   # para o recifrar-banco.sh
```

O `APP_CONTAINER` muda quando o app é recriado se for o id; use o nome.

1. **Backup** recente, com a restauração conferida ([§5](#5-backup-e-restauração-84)). O staging não tem backup: lá, decidir antes
   se aceita o risco.
2. `/opt/complexo42/chave-campo.sh --preparar`. Confere que tudo no banco se lê hoje e gera a chave nova em
   `<secrets/env>.chave-nova`. **Guarde-a no cofre offline, ao lado da antiga.** Sem essa cópia, perder o servidor perde os dados. O passo 3
   apaga esse arquivo: `--guardada` sem ter guardado deixa a chave nova só no `secrets/env`.
3. `/opt/complexo42/chave-campo.sh --iniciar --guardada`. A chave nova vira a versão seguinte; a antiga só lê. Recria o app.
4. `/opt/complexo42/recifrar-banco.sh --recifrar`. Recifra em lotes e confere. Parou no meio? Rode de novo.
   Medido no local: cerca de 224 mil valores (10 mil pessoas, 100 mil mensagens, 3 mil fotos) em menos de 20 s.
5. Conferir que a chave **antiga** também está no cofre e rodar `/opt/complexo42/chave-campo.sh --concluir --guardada`. Só aceita se
   a conferência zerar; retira a chave antiga do servidor e recria o app.
6. Apagar cópias do `secrets/env` feitas à mão e o `<secrets/env>.chave-nova`, se sobrou de uma sessão que caiu (o `--conferir`
   diz se ele existe; antes, confira que a chave está no cofre). No cofre, a chave antiga fica enquanto existir backup feito com ela.

**Voltar atrás** (entre o 3 e o 5): `chave-campo.sh --voltar`, depois os passos 4 e 5. A chave antiga volta a valer como mais uma
versão; a que sai também fica no cofre enquanto existir backup feito durante a rotação. **Não desfaça o `secrets/env` à mão:** o que o app já gravou com a chave nova ficaria ilegível. Depois do 5, trocar de
novo é outra rotação.

| Sinal | O que fazer |
|---|---|
| o `chave-campo.sh` falhou ao recriar o app, ou o SSH caiu no meio | `chave-campo.sh --recriar`, e siga do passo em que parou |
| "o container do app está na v1 e o arquivo, na v2" | o app não foi recriado: `--recriar`. Até lá, o "OK" do `recifrar-banco.sh` vale para a chave velha |
| `recifrar-banco.sh` sai 1 | os lotes gravados valem; corrija a causa e repita |
| sai 3, "a recifrar" | repita o `--recifrar` |
| sai 3, "ilegíveis" | o valor não abre com nenhuma chave do ambiente e foi mantido como estava. **Não conclua**: veja a coluna na saída e abra uma issue |
| "coluna cifrada fora do catálogo" | o script instalado é mais velho que o banco: atualize os três arquivos |

Efeito para as pessoas: nenhum aviso, evento ou data de edição muda. Quem estiver com o resultado do questionário aberto na hora do
passo 5, ou resolvendo um pedido de análise durante o passo 4, pode precisar recarregar a página.

## 5. Backup e restauração (#84)

Scripts e procedimento prontos em [Backup cifrado e restauração](OPERACAO.md#backup-cifrado-e-restauração-84),
incluindo reaplicar as exclusões de conta. **Ainda não instalado em produção.**

- [ ] **[Oracle]** timer instalado e primeira cópia fora do servidor conferida
- [ ] **[Oracle]** restauração testada, com data e tempo medido: ______
- [ ] Onde estão as duas cópias offline da chave `age` (responsáveis, não o local): ______

## 6. Monitoramento (#85)

`vigia.sh` no servidor (disco, memória, containers, idade do backup, certificado) e o workflow "Vigia
externo", de melhor esforço e com atraso de horas ([Vigia e alertas](OPERACAO.md#vigia-e-alertas-85)).

- [ ] **[Oracle]** o que está instalado hoje e para quem vai o alerta
- [ ] **[Oracle]** o alerta externo chega aos mantenedores (teste derrubando o app no staging)

## 7. Atualizar imagens do Supabase

1. PR trocando tag **e digest** em `deploy/docker-compose.supabase.yml`, uma imagem por vez, lendo as
   notas da versão. Postgres com versão maior nova não entra por aqui: é migração (§8).
2. O CI monta o "staging de mentira" com o compose novo.
3. No merge, o deploy sincroniza o compose no staging; aplicar segue
   [a sincronia da infra](OPERACAO.md#a-sincronia-da-infra-adr-0015).
4. Conferir healthz, login e uma escrita. Só então ir para produção, por release.

**A imagem do `db` é exceção, mesmo em versão menor.** O deploy percebe que o banco seria recriado,
**para** e devolve os arquivos, e os deploys seguintes param no mesmo ponto. Combine uma janela e um passo
manual antes do merge, com backup antes na produção. **[Oracle]** comandos.

Para voltar, reverta o PR. **[Oracle]** tempo de parada observado no staging.

## 8. Mudar de máquina

Roteiro a ensaiar (#88). **Nunca foi executado.**

1. Preparar a máquina nova: Docker, a borda ([Cloudflare e proxy](OPERACAO.md#borda-cloudflare-e-proxy-86)),
   os scripts em `/opt/complexo42/` e os `/etc/complexo42/*.conf`.
2. Copiar o `secrets/env` **do cofre** e o `questionnaire.json`. **Não rode o `gen-secrets.sh`**: com chaves
   novas os dados não abrem.
3. [Subir o Supabase](OPERACAO.md#subir-parar-ver), sem o app.
4. Na máquina antiga, **parar o app e o `kong`** (só com o app parado, a API ainda grava) e fazer o backup final. Se ela se perdeu, vale o último backup.
5. Na nova, [restaurar e reaplicar as exclusões de conta](OPERACAO.md#restaurar-em-produção-reaplicar-as-exclusões-de-conta-18),
   **com o app parado**. A lista de ids sai do banco antigo antes, se ele ainda abrir.
6. Atualizar os secrets do GitHub (`DEPLOY_HOST`, `DEPLOY_USER`, `DEPLOY_SSH_KEY`, `DEPLOY_KNOWN_HOSTS`),
   para o deploy não ir à máquina antiga.
7. Implantar a versão que estava no ar. O deploy pelo Actions termina conferindo os cabeçalhos no endereço
   público, que ainda leva à máquina antiga: o job pode ficar vermelho com a nova certa. Confira **dentro da máquina nova**
   (`curl --resolve <domínio>:443:127.0.0.1 https://<domínio>/api/healthz`; de fora, a borda só aceita a
   [Cloudflare](OPERACAO.md#borda-cloudflare-e-proxy-86)); só então trocar o DNS. **[Oracle]** confirmar no
   ensaio o certificado antes da troca.

- [ ] **[Oracle]** ensaio em máquina descartável, com tempo por etapa: ______
- [ ] **[Oracle]** plano de contingência: restaurar num Supabase Cloud gratuito e apontar o app
