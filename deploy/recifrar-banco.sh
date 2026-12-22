#!/usr/bin/env bash
# Recifra os dados do banco com a FIELD_ENCRYPTION_KEY atual do app (issue #50, ADR 0003 §3). É o passo do meio da
# rotação: antes dele, o app já roda com a chave nova e a antiga em FIELD_ENCRYPTION_PREVIOUS_KEYS (docs/RUNBOOK.md).
#
# Uso (no servidor, como operador):
#   APP_CONTAINER=<container do app> DB_CONTAINER=<container do banco> deploy/recifrar-banco.sh --conferir | --recifrar
#
#   --conferir   só lê: decifra cada valor e conta, por coluna, os que já estão na chave atual, os que faltam e os ilegíveis
#   --recifrar   grava em lotes de até 500 valores, uma transação por lote, e no fim confere
#
# - Pode parar e repetir: o app lê as duas chaves, e só o que falta é refeito. O app segue no ar.
# - A conta é feita no container do APP (`recifrar.mjs`, ao lado deste, via `node -e`): chave e texto claro não saem dele.
#   Por este shell e pelo banco passam só valores cifrados, em pipe: nada em argumento, em arquivo ou na tela.
# - O psql roda DENTRO do container do banco como supabase_admin (como no deploy/migra.sh). Precisa ser superusuário:
#   os lotes gravam sem disparar gatilhos.
# Saídas: 0 tudo na chave atual e legível; 1 falha (os lotes já gravados valem; rode de novo); 2 uso errado;
#         3 ainda há valor em chave antiga ou ilegível: NÃO retire a chave antiga.
set -euo pipefail
umask 077

APP_CONTAINER=${APP_CONTAINER:-}
DB_CONTAINER=${DB_CONTAINER:-}
DB_USER=${DB_USER:-supabase_admin}
DB_NOME=${DB_NOME:-postgres}

# Checagem explícita, e NÃO `: "${VAR:?}"` (ver a nota do deploy/migra.sh sobre `set -e` e `trap`).
[ -n "$APP_CONTAINER" ] || { echo "falta APP_CONTAINER (container do app)" >&2; exit 2; }
[ -n "$DB_CONTAINER" ] || { echo "falta DB_CONTAINER (container do banco)" >&2; exit 2; }
[ $# -eq 1 ] || { echo "uso: recifrar-banco.sh --conferir | --recifrar" >&2; exit 2; }
case "$1" in
  --conferir|--recifrar) MODO=${1#--} ;;
  *) echo "uso: recifrar-banco.sh --conferir | --recifrar" >&2; exit 2 ;;
esac

CODIGO=$(cat "$(cd "$(dirname "$0")" && pwd)/recifrar.mjs")
no_app() { docker exec -i "$APP_CONTAINER" node --input-type=module -e "$CODIGO" "$1"; }
no_banco() { docker exec -i -e PGAPPNAME="$1" "$DB_CONTAINER" psql -v ON_ERROR_STOP=1 -v VERBOSITY=terse -X -q -U "$DB_USER" -d "$DB_NOME" -f -; }

# Leitura | cálculo (| gravação). Devolve 0, 3 (falta ou ilegível) ou 1; cada etapa conta, não só a última.
passa() {
  local modo=$1 sql estados
  sql=$(no_app "consulta-$modo") || return 1
  set +e
  if [ "$modo" = recifrar ]; then
    printf '%s\n' "$sql" | no_banco recifrar-le | no_app recifrar | no_banco recifrar-aplica > /dev/null
    estados=("${PIPESTATUS[@]}")
  else
    printf '%s\n' "$sql" | no_banco recifrar-le | no_app conferir
    estados=("${PIPESTATUS[@]}" 0)
  fi
  set -e
  [ "${estados[1]}" = 0 ] && [ "${estados[3]}" = 0 ] || return 1
  case "${estados[2]}" in 0|3) return "${estados[2]}" ;; *) return 1 ;; esac
}

if [ "$MODO" = recifrar ]; then
  RC=0; passa recifrar || RC=$?
  [ "$RC" != 1 ] || { echo "FALHA no meio: os lotes já gravados valem, e o app lê as duas chaves. Corrija e rode de novo." >&2; exit 1; }
fi
RC=0; passa conferir || RC=$?
case "$RC" in
  0) echo "OK: tudo na chave atual e legível." ;;
  3) echo "FALTA: há valor em chave antiga ou ilegível. NÃO retire a chave antiga." >&2; exit 3 ;;
  *) echo "FALHA na conferência: nada se conclui dela." >&2; exit 1 ;;
esac
