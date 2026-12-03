#!/usr/bin/env bash
# Guarda de migrations num PR (#393). Uso: check-migrations.sh <ref da base>   (no CI: origin/<branch base do PR>)
#
# 1. Migration que já está na base é IMUTÁVEL: o PR só pode acrescentar. O `deploy/migra.sh` aplica as pendentes pelo
#    NOME, sem olhar o conteúdo; uma migration editada passa no CI (que recria o banco do zero) e é ignorada em silêncio
#    no staging e na produção, que já têm aquele nome aplicado. Editar, renomear ou apagar reprova.
# 2. Migration nova vem DEPOIS da última da base ATUAL (timestamp maior), mesmo com a branch desatualizada. Fora de
#    ordem, o staging recusa a aplicação no merge; aqui o erro aparece já no PR.
#
# Saída de emergência (só a primeira regra): a label `migration-editada-aprovada` no PR, aplicada SÓ pelo Felipe (nunca
# por agente) e tirada depois do merge, chega aqui como MIGRATION_EDIT_APPROVED=true. A guarda passa, mas lista o que
# foi liberado (docs/OPERACAO.md).
set -euo pipefail

BASE_REF=${1:?uso: check-migrations.sh <ref da base>}
DIR=supabase/migrations
NOME_VALIDO='^[0-9]{14}_[a-z0-9_]+\.sql$'

if ! git rev-parse --verify --quiet "$BASE_REF^{commit}" > /dev/null; then
  echo "ERRO: a base '$BASE_REF' não existe neste checkout (o CI precisa de fetch-depth: 0)." >&2
  exit 2
fi
PONTO=$(git merge-base "$BASE_REF" HEAD)

# Tudo o que o PR mudou nas migrations, com renomeação detectada (R).
MUDANCAS=$(git diff --name-status -M "$PONTO" HEAD -- "$DIR")

ALTERADAS=$(printf '%s\n' "$MUDANCAS" | awk -F'\t' 'NF && $1 != "A" { print $1 "\t" $2 }')
NOVAS=$(printf '%s\n' "$MUDANCAS" | awk -F'\t' '$1 == "A" { print $2 }')

falhou=0

if [ -n "$ALTERADAS" ]; then
  if [ "${MIGRATION_EDIT_APPROVED:-false}" = true ]; then
    echo "AVISO: migration da base alterada, liberada pela label migration-editada-aprovada:"
    printf '%s\n' "$ALTERADAS" | while IFS=$'\t' read -r st f; do echo "  [$st] $(basename "$f")"; done
    echo "  Confira que o staging e a produção receberam a mesma mudança à mão (docs/OPERACAO.md)."
  else
    echo "ERRO: este PR altera migration que já está na base (só acrescentar é permitido):" >&2
    printf '%s\n' "$ALTERADAS" | while IFS=$'\t' read -r st f; do
      case "$st" in M*) o=editada ;; R*) o=renomeada ;; D*) o=apagada ;; *) o="mudou ($st)" ;; esac
      echo "  $(basename "$f"): $o" >&2
    done
    echo "  O staging e a produção já aplicaram esse nome e ignorariam a mudança em silêncio." >&2
    echo "  Desfaça a mudança e crie uma migration nova com a correção (timestamp depois da última)." >&2
    falhou=1
  fi
fi

if [ -n "$NOVAS" ]; then
  # A última é a da base de AGORA (não a do merge-base): numa branch desatualizada, a main pode ter ganho migrations
  # depois que a branch saiu, e é contra elas que o staging vai aplicar. Só contam nomes no padrão de migration.
  ULTIMA=$(git ls-tree --name-only "$BASE_REF" "$DIR/" | sed 's#.*/##' | grep -E "$NOME_VALIDO" | sort | tail -n1 || true)
  ULTIMA_V=${ULTIMA%%_*}
  while IFS= read -r f; do
    [ -n "$f" ] || continue
    nome=${f##*/}
    if ! [[ $nome =~ $NOME_VALIDO ]]; then
      echo "ERRO: $nome: o nome precisa ser <14 dígitos>_<nome>.sql (ex.: 20261204120000_minha_mudanca.sql)." >&2
      falhou=1; continue
    fi
    v=${nome%%_*}
    if [ -n "$ULTIMA_V" ] && [[ ! $v > $ULTIMA_V ]]; then
      echo "ERRO: $nome vem antes (ou junto) da última migration da base, $ULTIMA." >&2
      echo "  O staging recusa migration fora de ordem: renomeie para um timestamp depois de $ULTIMA_V." >&2
      falhou=1
    fi
  done <<< "$NOVAS"
fi

[ "$falhou" = 0 ] && echo "migrations ok: $(printf '%s\n' "$NOVAS" | grep -c . || true) nova(s), nenhuma da base alterada."
exit "$falhou"
