#!/usr/bin/env bash
# Teste do chave-campo.sh (#50) com dublês de docker, flock e recifrar-banco.sh: sem Docker e sem rede. Confere a ordem dos
# passos, o secrets/env reescrito só nas três linhas, a chave fora de argumento e de tela, e a volta sem valor ilegível.
set -uo pipefail
AQUI=$(cd "$(dirname "$0")" && pwd)
acertos=0; falhas=0
verifica() {
  if [ "$2" = 0 ]; then acertos=$((acertos+1)); printf '  ok     %s\n' "$1"
  else falhas=$((falhas+1)); printf '  FALHA  %s\n' "$1"; fi
}

BASE=$(mktemp -d); trap 'rm -rf -- "$BASE"' EXIT
mkdir -p "$BASE/bin" "$BASE/opt"
cp "$AQUI/chave-campo.sh" "$BASE/opt/"; SCRIPT="$BASE/opt/chave-campo.sh"
cat > "$BASE/opt/recifrar-banco.sh" << 'DUBLE'
#!/usr/bin/env bash
echo "$1 app=$APP_CONTAINER db=$DB_CONTAINER" >> "$STUB/recifrar"
exit "$(cat "$STUB/recifrar-rc" 2> /dev/null || echo 0)"
DUBLE
cat > "$BASE/bin/docker" << 'DUBLE'
#!/usr/bin/env bash
printf '%s\n' "$*" >> "$STUB/argv"
case "$1" in
  ps) case "$*" in *service=app*) echo cid-app ;; *service=db*) echo cid-db ;; esac ;;
  inspect) echo "ghcr.io/exemplo/app@sha256:abc" ;;
  # O container só conhece o arquivo com que nasceu: a versão dele é a da última recriação que deu certo.
  exec) case "$*" in
      *FIELD_ENCRYPTION_KEY_VERSION*) v=$(sed -n 's/^FIELD_ENCRYPTION_KEY_VERSION=//p' "$STUB/env-visto" 2> /dev/null); echo "${v:-1}" ;;
      *) [ ! -f "$STUB/sem-saude" ] ;;
    esac ;;
  compose) [ ! -f "$STUB/compose-falha" ] || exit 1; echo "imagem=$APP_IMAGEM $*" >> "$STUB/recriados"; cp "$ENV_FILE" "$STUB/env-visto" ;;
esac
DUBLE
printf '#!/usr/bin/env bash\n[ ! -f "$STUB/travado" ]\n' > "$BASE/bin/flock"
# Todo comando externo que poderia receber a chave registra o argv antes de chamar o de verdade.
for c in awk grep sed mktemp cp mv chmod chown openssl cmp cat; do
  printf '#!/usr/bin/env bash\nprintf "%%s\\n" "$*" >> "$STUB/argv"\nexec "%s" "$@"\n' "$(command -v "$c")" > "$BASE/bin/$c"
done
chmod +x "$BASE/bin/"* "$BASE/opt/"*

K1=$(openssl rand -base64 32); CEGA=$(openssl rand -base64 32)
export STUB="$BASE" ENV_FILE="$BASE/env" COMPOSE_APP="$BASE/app.yml" PROJECT_DIR="$BASE" APP_PROJETO=teste-app SUPABASE_PROJETO=teste TRAVA="$BASE/trava" ESPERA_SAUDE=0 ESPERA_PASSO=0
: > "$COMPOSE_APP"
novo_env() {
  rm -f "$BASE"/{argv,recriados,recifrar,recifrar-rc,sem-saude,compose-falha,travado,env-visto,env.chave-nova}
  : > "$BASE/argv"; : > "$BASE/recriados"
  printf 'SITE_URL=https://exemplo.invalid\nFIELD_ENCRYPTION_KEY=%s\nBLIND_INDEX_KEY=%s\nOUTRA=a b=c\n' "$K1" "$CEGA" > "$ENV_FILE"; chmod 640 "$ENV_FILE"
}
v() { sed -n "s/^$1=//p" "$ENV_FILE"; }
corre() { SAIDA=$(PATH="$BASE/bin:$PATH" bash "$SCRIPT" "$@" 2>&1); RC=$?; TUDO="${TUDO:-}$SAIDA"; }
igual() { [ "$1" = "$2" ]; }
modo() { stat -c %a "$1" 2> /dev/null || stat -f %Lp "$1"; }
outras() { grep -v '^FIELD_ENCRYPTION_' "$ENV_FILE"; }

echo "== preparar"
novo_env; ANTES=$(cat "$ENV_FILE")
corre --preparar; igual "$RC" 0; verifica "sai 0" $?
igual "$ANTES" "$(cat "$ENV_FILE")"; verifica "não toca no secrets/env" $?
igual "$(modo "$ENV_FILE.chave-nova")" 600; verifica "a chave nova fica num arquivo 600" $?
K2=$(cat "$ENV_FILE.chave-nova"); [[ $K2 =~ ^[A-Za-z0-9+/]{43}=$ ]]; verifica "no formato que o app aceita" $?
corre --preparar; igual "$RC$(cat "$ENV_FILE.chave-nova")" "1$K2"; verifica "não troca uma chave já preparada" $?

echo "== iniciar"
corre --iniciar; igual "$RC$ANTES" "2$(cat "$ENV_FILE")"; verifica "sem --guardada: recusa e nada muda" $?
: > "$BASE/travado"; corre --iniciar --guardada; igual "$RC$ANTES" "3$(cat "$ENV_FILE")"; verifica "com deploy em andamento: recusa e nada muda" $?
rm "$BASE/travado"; O=$(outras)
corre --iniciar --guardada; igual "$RC" 0; verifica "sai 0" $?
igual "$(v FIELD_ENCRYPTION_KEY)|$(v FIELD_ENCRYPTION_KEY_VERSION)|$(v FIELD_ENCRYPTION_PREVIOUS_KEYS)" "$K2|2|v1:$K1"; verifica "as três variáveis trocadas juntas" $?
igual "$O" "$(outras)"; verifica "as outras linhas intactas" $?
igual "$(modo "$ENV_FILE")" 640; verifica "modo do arquivo preservado" $?
igual "$(cat "$BASE/env-visto")" "$(cat "$ENV_FILE")"; verifica "o app foi recriado já com o arquivo novo" $?
grep -q 'imagem=ghcr.io/exemplo/app@sha256:abc .*-p teste-app .*up -d --no-deps --force-recreate app$' "$BASE/recriados"; verifica "recria só o app, na mesma imagem" $?
grep -qF -- "--project-directory $BASE " "$BASE/recriados"; verifica "na pasta do projeto, como o deploy.sh (./questionario e ./data/logs)" $?
[ ! -e "$ENV_FILE.chave-nova" ]; verifica "o arquivo da chave nova sai" $?
corre --iniciar --guardada; igual "$RC" 1; verifica "de novo, com rotação aberta: recusa" $?
corre --preparar; igual "$RC" 1; verifica "preparar com rotação aberta: recusa" $?

echo "== concluir"
echo 3 > "$BASE/recifrar-rc"; corre --concluir --guardada
igual "$RC|$(v FIELD_ENCRYPTION_PREVIOUS_KEYS)" "1|v1:$K1"; verifica "com valor antigo ou ilegível: recusa e mantém a chave antiga" $?
echo 0 > "$BASE/recifrar-rc"; corre --concluir --guardada
igual "$RC|$(v FIELD_ENCRYPTION_KEY)|$(v FIELD_ENCRYPTION_KEY_VERSION)|$(v FIELD_ENCRYPTION_PREVIOUS_KEYS)" "0|$K2|2|"; verifica "conferido: só a chave antiga sai" $?
igual "$(grep -c . "$BASE/recriados")" 2; verifica "e o app é recriado" $?
corre --concluir --guardada; igual "$RC" 1; verifica "sem rotação aberta: recusa" $?

echo "== recriação que falha no iniciar: o container segue na chave antiga"
novo_env; corre --preparar; K2=$(cat "$ENV_FILE.chave-nova"); : > "$BASE/compose-falha"
corre --iniciar --guardada
[ "$RC" = 1 ] && [[ $SAIDA == *"--recriar"* ]]; verifica "iniciar sai 1 e aponta o --recriar" $?
for m in "--conferir" "--concluir --guardada"; do
  # shellcheck disable=SC2086
  corre $m; [ "$RC" = 1 ] && [[ $SAIDA == *"v1"*"v2"* ]]; verifica "$m: recusa, dizendo as duas versões" $?
done
igual "$(v FIELD_ENCRYPTION_PREVIOUS_KEYS)" "v1:$K1"; verifica "a chave antiga continua no arquivo" $?
ANTES=$(cat "$ENV_FILE"); corre --recriar; igual "$RC" 1; verifica "recriar que falha de novo: sai 1" $?
rm "$BASE/compose-falha"; corre --recriar
igual "$RC$ANTES" "0$(cat "$ENV_FILE")"; verifica "recriar: sobe o app sem mexer no arquivo" $?
corre --concluir --guardada; igual "$RC|$(v FIELD_ENCRYPTION_KEY)|$(v FIELD_ENCRYPTION_PREVIOUS_KEYS)" "0|$K2|"; verifica "e a rotação conclui" $?

echo "== app sem saúde depois do concluir"
novo_env; corre --preparar; corre --iniciar --guardada; : > "$BASE/sem-saude"; corre --concluir --guardada
[ "$RC" = 1 ] && [[ $SAIDA == *"--recriar"* && $SAIDA != *"--voltar"* ]]; verifica "aponta o --recriar, e não o --voltar" $?

echo "== voltar"
novo_env; corre --preparar; K2=$(cat "$ENV_FILE.chave-nova"); corre --iniciar --guardada; corre --voltar
igual "$RC|$(v FIELD_ENCRYPTION_KEY)|$(v FIELD_ENCRYPTION_KEY_VERSION)|$(v FIELD_ENCRYPTION_PREVIOUS_KEYS)" "0|$K1|3|v1:$K1,v2:$K2"; verifica "a chave antiga vira v3 e as duas versões seguem legíveis" $?
corre --concluir --guardada; igual "$RC|$(v FIELD_ENCRYPTION_KEY)|$(v FIELD_ENCRYPTION_KEY_VERSION)|$(v FIELD_ENCRYPTION_PREVIOUS_KEYS)" "0|$K1|3|"; verifica "e conclui como qualquer rotação" $?
corre --voltar; igual "$RC" 1; verifica "sem rotação aberta: recusa" $?

echo "== recusas"
novo_env; echo 3 > "$BASE/recifrar-rc"; corre --preparar
[ "$RC" = 1 ] && [ ! -e "$ENV_FILE.chave-nova" ]; verifica "valor já ilegível antes de começar: não prepara" $?
novo_env; corre --preparar; : > "$BASE/sem-saude"; corre --iniciar --guardada
[ "$RC" = 1 ] && [[ $SAIDA == *"NÃO desfaça"* ]]; verifica "app sem saúde: sai 1 e avisa para não desfazer à mão" $?
igual "$(v FIELD_ENCRYPTION_PREVIOUS_KEYS)" "v1:$K1"; verifica "e o arquivo continua lendo as duas chaves" $?
novo_env; printf 'FIELD_ENCRYPTION_KEY=%s\n' "$K1" >> "$ENV_FILE"; corre --preparar; igual "$RC" 1; verifica "variável repetida no arquivo: recusa" $?
novo_env; printf 'X=1' >> "$ENV_FILE"; corre --preparar; igual "$RC" 1; verifica "arquivo sem quebra de linha no fim: recusa" $?
novo_env; corre --preparar; corre --concluir; igual "$RC" 2; verifica "concluir sem --guardada: recusa" $?
corre --conferir; igual "$RC" 0; verifica "conferir só lê, sai com o estado do banco" $?
corre; igual "$RC" 2; verifica "sem argumento: uso" $?
PROJECT_DIR='' corre --conferir; igual "$RC" 2; verifica "sem PROJECT_DIR: sai 2" $?

SEGREDOS=0
for k in "$K1" "$K2" "$CEGA"; do [[ $TUDO == *"$k"* || $(cat "$BASE/argv") == *"$k"* ]] && SEGREDOS=1; done
igual "$SEGREDOS" 0; verifica "nenhuma chave na tela nem em argumento de processo" $?
echo; echo "$acertos ok, $falhas falha(s)"
[ "$falhas" = 0 ]
