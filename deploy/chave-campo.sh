#!/usr/bin/env bash
# Troca a FIELD_ENCRYPTION_KEY no secrets/env e no app (issue #50, ADR 0003 §3). O banco é do recifrar-banco.sh, ao lado
# deste. A ordem completa está no docs/RUNBOOK.md, "Girar a chave de cifra".
#
# Uso (no servidor, como operador; as variáveis são as da configuração do deploy):
#   set -a; . /etc/complexo42/<ambiente>.conf; set +a
#   chave-campo.sh --conferir              só lê: a versão no arquivo e o estado do banco
#   chave-campo.sh --preparar              gera a chave nova em <ENV_FILE>.chave-nova (600); nada muda no ambiente
#   chave-campo.sh --iniciar --guardada    a chave nova passa a valer e a antiga só lê; recria o app
#   chave-campo.sh --concluir --guardada   com o banco todo na chave nova, retira a antiga; recria o app
#   chave-campo.sh --recriar               só recria o app com o arquivo atual, se um passo parou antes disso
#   chave-campo.sh --voltar                no meio da rotação, a chave antiga volta a valer, como versão nova
#
# - `--guardada` é a palavra de quem conferiu as DUAS chaves no cofre offline: a partir do --iniciar há dado que só a nova
#   abre, e depois do --concluir só o cofre abre o backup antigo.
# - A conferência usa as chaves do container em execução. Se a versão dele não for a do arquivo, recusa: a recriação falhou,
#   e concluir ali retiraria a única chave que lê o banco.
# - Desfazer o arquivo à mão no meio deixaria ilegível o que o app já gravou com a chave nova. Por isso a volta também anda
#   para a frente: a chave antiga vira a versão seguinte, as duas continuam lendo, e o recifrar-banco.sh faz o resto.
# - Nenhuma chave vai para argumento de processo, tela ou log. As três variáveis mudam numa escrita só, atômica.
# - Usa a trava do deploy.sh: não roda junto com um deploy.
# Saídas: 0 ok, 1 recusa ou falha, 2 uso errado, 3 deploy em andamento.
set -euo pipefail
umask 077
{ set +x; } 2> /dev/null

uso() { echo "uso: chave-campo.sh --conferir | --preparar | --iniciar --guardada | --concluir --guardada | --recriar | --voltar" >&2; exit 2; }
erro() { echo "ERRO: $1" >&2; exit "${2:-1}"; }
case "$*" in
  "--conferir"|"--preparar"|"--iniciar --guardada"|"--concluir --guardada"|"--recriar"|"--voltar") ;;
  "--iniciar") erro "guarde antes a chave nova no cofre offline e rode com --guardada" 2 ;;
  "--concluir") erro "confira que a chave antiga também está no cofre offline (o backup anterior depende dela) e rode com --guardada" 2 ;;
  *) uso ;;
esac
for var in PROJECT_DIR ENV_FILE COMPOSE_APP APP_PROJETO SUPABASE_PROJETO; do [ -n "${!var:-}" ] || erro "falta $var (configuração do deploy)" 2; done
[ -f "$ENV_FILE" ] || erro "$ENV_FILE não existe" 2
[ -f "$COMPOSE_APP" ] || erro "$COMPOSE_APP não existe" 2
TRAVA=${TRAVA:-/run/complexo42-$APP_PROJETO.lock}
ESPERA_SAUDE=${ESPERA_SAUDE:-120}
NOVA_EM="$ENV_FILE.chave-nova"
AQUI=$(cd "$(dirname "$0")" && pwd)

command -v flock > /dev/null || erro "flock não está instalado"
exec 9> "$TRAVA"
flock -n 9 || erro "deploy ou outra rotação em andamento; nada mudou" 3

[ -z "$(tail -c1 "$ENV_FILE")" ] || erro "$ENV_FILE não termina em quebra de linha; acrescente uma e rode de novo"
valor() { # valor <variável>: vazio se ausente; recusa repetida
  local n
  n=$(grep -c "^$1=" "$ENV_FILE" || true)
  [ "$n" -le 1 ] || erro "$1 aparece $n vezes em $ENV_FILE"
  sed -n "s/^$1=//p" "$ENV_FILE"
}
chave_ok() { [[ $1 =~ ^[A-Za-z0-9+/]{43}=$ ]]; }
ATUAL=$(valor FIELD_ENCRYPTION_KEY)
VERSAO=$(valor FIELD_ENCRYPTION_KEY_VERSION); VERSAO=${VERSAO:-1}
ANTERIORES=$(valor FIELD_ENCRYPTION_PREVIOUS_KEYS)
CEGA=$(valor BLIND_INDEX_KEY)
chave_ok "$ATUAL" || erro "FIELD_ENCRYPTION_KEY ausente ou fora do formato"
[[ $VERSAO =~ ^[1-9][0-9]{0,2}$ ]] || erro "FIELD_ENCRYPTION_KEY_VERSION fora do formato"

container() { docker ps -q ${3:+"$3"} --filter "label=com.docker.compose.project=$1" --filter "label=com.docker.compose.service=$2" --filter "label=com.docker.compose.oneoff=False" | head -n1; }
banco() { # banco: a conferência do recifrar-banco.sh, no app e no banco deste ambiente
  local app db no_app
  app=$(container "$APP_PROJETO" app); db=$(container "$SUPABASE_PROJETO" db)
  [ -n "$app" ] && [ -n "$db" ] || erro "não achei o container do app ou o do banco"
  no_app=$(docker exec "$app" node -p 'process.env.FIELD_ENCRYPTION_KEY_VERSION || "1"') || erro "não consegui ler a versão da chave no container do app"
  [ "$no_app" = "$VERSAO" ] || erro "o container do app está na v$no_app e o arquivo, na v$VERSAO: ele não foi recriado. Nada mudou; rode --recriar"
  APP_CONTAINER=$app DB_CONTAINER=$db "$AQUI/recifrar-banco.sh" --conferir
}

# Escreve as três variáveis no lugar da FIELD_ENCRYPTION_KEY. Os valores chegam ao awk pelo ambiente, não por argumento.
grava() { # grava <chave> <versão> <anteriores>
  local tmp
  tmp=$(mktemp "$(dirname "$ENV_FILE")/.env.chave.XXXXXX")
  trap 'rm -f "$tmp"' EXIT
  G_CHAVE=$1 G_VERSAO=$2 G_ANTERIORES=$3 awk '
    /^FIELD_ENCRYPTION_KEY=/ { print "FIELD_ENCRYPTION_KEY=" ENVIRON["G_CHAVE"]; print "FIELD_ENCRYPTION_KEY_VERSION=" ENVIRON["G_VERSAO"]; print "FIELD_ENCRYPTION_PREVIOUS_KEYS=" ENVIRON["G_ANTERIORES"]; next }
    /^FIELD_ENCRYPTION_(KEY_VERSION|PREVIOUS_KEYS)=/ { next }
    { print }' "$ENV_FILE" > "$tmp"
  if ! cmp -s <(grep -v '^FIELD_ENCRYPTION_' "$ENV_FILE") <(grep -v '^FIELD_ENCRYPTION_' "$tmp") \
     || [ "$(sed -n 's/^FIELD_ENCRYPTION_KEY=//p' "$tmp")" != "$1" ] \
     || [ "$(sed -n 's/^FIELD_ENCRYPTION_PREVIOUS_KEYS=//p' "$tmp")" != "$3" ]; then
    erro "o arquivo reescrito não confere; nada mudou"
  fi
  # Modo, dono e grupo do original (com sudo -E, o mktemp criaria como root:root).
  chmod "$(stat -c %a "$ENV_FILE" 2> /dev/null || stat -f %Lp "$ENV_FILE")" "$tmp"
  chown "$(stat -c %u:%g "$ENV_FILE" 2> /dev/null || stat -f %u:%g "$ENV_FILE")" "$tmp"
  mv "$tmp" "$ENV_FILE"
  trap - EXIT
}

# Recria só o app, na imagem em que ele já está e com a pasta do projeto do deploy.sh (os volumes são relativos a ela), e espera o healthz responder de dentro do container.
recria() {
  local cid imagem fim
  cid=$(container "$APP_PROJETO" app -a)   # -a: uma recriação que falhou pode ter deixado o container parado
  [ -n "$cid" ] || erro "não achei o container do app para saber a imagem; suba-o pelo deploy, que lê o mesmo arquivo"
  imagem=$(docker inspect -f '{{.Config.Image}}' "$cid")
  APP_IMAGEM=$imagem docker compose -p "$APP_PROJETO" --env-file "$ENV_FILE" -f "$COMPOSE_APP" --project-directory "$PROJECT_DIR" up -d --no-deps --force-recreate app > /dev/null || return 1
  fim=$(( $(date +%s) + ESPERA_SAUDE ))
  while :; do
    cid=$(container "$APP_PROJETO" app)
    [ -n "$cid" ] && docker exec "$cid" node -e 'fetch("http://127.0.0.1:3000/api/healthz").then((r) => process.exit(r.ok ? 0 : 1), () => process.exit(1))' > /dev/null 2>&1 && return 0
    [ "$(date +%s)" -lt "$fim" ] || return 1
    sleep "${ESPERA_PASSO:-3}"
  done
}
sem_saude() { erro "o app não foi recriado ou não ficou saudável em ${ESPERA_SAUDE}s. NÃO desfaça o secrets/env à mão: ele lê as duas chaves. Veja o log do app e rode --recriar; para voltar à chave antiga, --voltar"; }
sem_saude_no_fim() { erro "o app não foi recriado ou não ficou saudável em ${ESPERA_SAUDE}s. O arquivo está certo: o banco já está todo na v$VERSAO, e a chave antiga não é mais necessária. Veja o log do app e rode --recriar"; }

case "$1" in
  --conferir)
    echo "versão no arquivo: v$VERSAO; chaves antigas: $([ -n "$ANTERIORES" ] && echo "sim (rotação aberta)" || echo não); chave nova preparada: $([ -e "$NOVA_EM" ] && echo sim || echo não)"
    banco ;;

  --preparar)
    [ -z "$ANTERIORES" ] || erro "há uma rotação aberta; termine com --concluir"
    [ ! -e "$NOVA_EM" ] || erro "já há uma chave preparada em $NOVA_EM; use-a ou apague-a"
    banco || erro "o banco já tem valor ilegível ou em outra chave; resolva antes, ou a rotação não terá como concluir"
    openssl rand -base64 32 > "$NOVA_EM"
    chave_ok "$(cat "$NOVA_EM")" || { rm -f "$NOVA_EM"; erro "não gerei a chave nova"; }
    echo "ok: chave nova em $NOVA_EM (só o dono lê). Nada mudou no ambiente."
    echo "Agora guarde-a no cofre offline, sem apagar a antiga de lá, e só então rode --iniciar --guardada." ;;

  --iniciar)
    [ -z "$ANTERIORES" ] || erro "há uma rotação aberta; termine com --concluir"
    [ -f "$NOVA_EM" ] || erro "falta a chave nova; rode --preparar"
    NOVA=$(cat "$NOVA_EM")
    chave_ok "$NOVA" || erro "a chave em $NOVA_EM está fora do formato"
    [ "$NOVA" != "$ATUAL" ] && [ "$NOVA" != "$CEGA" ] || erro "a chave nova precisa ser diferente das que já existem"
    [ "$VERSAO" -lt 999 ] || erro "a versão chegou ao limite (999)"
    grava "$NOVA" "$((VERSAO + 1))" "v$VERSAO:$ATUAL"
    rm -f "$NOVA_EM"
    recria || sem_saude
    echo "ok: o app grava com a v$((VERSAO + 1)) e ainda lê a v$VERSAO. Falta recifrar o banco (recifrar-banco.sh --recifrar) e --concluir." ;;

  --concluir)
    [ -n "$ANTERIORES" ] || erro "não há rotação aberta"
    banco || erro "a conferência não passou; a chave antiga fica. Rode recifrar-banco.sh --recifrar"
    grava "$ATUAL" "$VERSAO" ""
    recria || sem_saude_no_fim
    banco || erro "sem a chave antiga, há valor que não se lê: recoloque-a do cofre em FIELD_ENCRYPTION_PREVIOUS_KEYS e recrie o app"
    echo "ok: só a v$VERSAO está no servidor. No cofre, a chave antiga fica enquanto existir backup feito com ela."
    echo "Apague qualquer cópia do secrets/env feita à mão durante a rotação: ela contém as chaves." ;;

  --recriar)
    recria || erro "o app não foi recriado ou não ficou saudável em ${ESPERA_SAUDE}s. O arquivo não mudou; veja o log do app e rode --recriar de novo"
    echo "ok: o app está na v$VERSAO, a do arquivo. Confira com --conferir e siga do passo em que parou." ;;

  --voltar)
    [ -n "$ANTERIORES" ] || erro "não há rotação aberta"
    ULTIMA=${ANTERIORES##*,}; ANTIGA=${ULTIMA#v*:}
    chave_ok "$ANTIGA" || erro "FIELD_ENCRYPTION_PREVIOUS_KEYS fora do formato"
    [ "$VERSAO" -lt 999 ] || erro "a versão chegou ao limite (999)"
    grava "$ANTIGA" "$((VERSAO + 1))" "$ANTERIORES,v$VERSAO:$ATUAL"
    recria || sem_saude
    echo "ok: a chave antiga voltou a valer, como v$((VERSAO + 1)). Falta recifrar o banco (recifrar-banco.sh --recifrar) e --concluir." ;;
esac
