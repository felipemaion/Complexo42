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
| `FIELD_ENCRYPTION_KEY` (cifra dos dados) | o app lê a versão nova e as anteriores (ADR 0003 §3) | **falta** o passo que recifra o banco (#50) |
| `BLIND_INDEX_KEY` | trocar invalida as buscas por e-mail e WhatsApp e a lista de autorizados, que precisa ser **reimportada** (ADR 0003 §3) | **falta** (#50) |
| `JWT_SECRET`, `ANON_KEY`, `SERVICE_ROLE_KEY` | `gen-secrets.sh` gera para ambiente novo | **[Oracle]** troca em ambiente no ar |
| Senha do relay de e-mail | `secrets/env` e o arquivo `.smtp` do vigia | **[Oracle]** depende de #73 |
| Segredo do cliente Google | novo no Google Cloud, `secrets/env`, apagar o antigo | **[Oracle]** reinício necessário |
| Chave do Turnstile, `DEPLOY_SSH_KEY`, chave `age` do backup, token do `rclone`, secret `VIGIA_URLS` | | **[Oracle]** |

Chave trocada depois de um backup: restaurar o backup antigo traz a chave antiga. Confira antes.

## 5. Backup e restauração (#84)

Scripts e procedimento prontos em [Backup cifrado e restauração](OPERACAO.md#backup-cifrado-e-restauração-84),
incluindo reaplicar as exclusões de conta. **Ainda não instalado em produção.**

- [ ] **[Oracle]** timer instalado e primeira cópia fora do servidor conferida
- [ ] **[Oracle]** restauração testada, com data e tempo medido: ______
- [ ] Onde estão as duas cópias offline da chave `age` (responsáveis, não o local): ______

## 6. Monitoramento (#85)

`vigia.sh` no servidor (disco, memória, containers, idade do backup, certificado) e o workflow "Vigia
externo" a cada 15 min ([Vigia e alertas](OPERACAO.md#vigia-e-alertas-85)).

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
