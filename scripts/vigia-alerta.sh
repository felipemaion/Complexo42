#!/usr/bin/env bash
# Alerta do vigia externo (#85) por issue, para TODOS os mantenedores: o e-mail de workflow agendado só vai a quem
# mexeu por último no cron. Uso: VIGIA_FALHOU=0|1 vigia-alerta.sh <arquivo de resumo>
#  - falhou e a execução anterior também falhou (ou não dá para saber): abre a issue `alerta-vigia`, ou reabre a
#    última fechada; se já está aberta, fica quieto (sem comentário a cada 15 min);
#  - 1ª falha: só um aviso no log (oscilação de rede do runner não vira alerta);
#  - voltou: comenta e fecha a aberta.
# Atribuída a quem o CODEOWNERS põe na linha `*`. O corpo NÃO leva host (repositório público): cada host de
# VIGIA_URLS é trocado por *** antes de sair. Env: GH_REPO, GH_TOKEN, RUN_URL, VIGIA_URLS.
set -euo pipefail

falhou=${VIGIA_FALHOU:?VIGIA_FALHOU 0|1}
resumo=${1:?arquivo de resumo}
: "${GH_REPO:?}" "${RUN_URL:?}"
LABEL=alerta-vigia
TITULO="ALERTA: vigia externo falhou duas vezes seguidas"

sem_host() {
  local texto origem host
  texto=$(cat)
  for origem in ${VIGIA_URLS:-}; do
    host=${origem%/}; host=${host#https://}; host=${host#http://}
    [ -n "$host" ] && texto=${texto//"$host"/***}
  done
  printf '%s\n' "$texto"
}

aberta=$(gh issue list --label "$LABEL" --state open --limit 1 --json number --jq '.[0].number // empty')

if [ "$falhou" = 0 ]; then
  if [ -n "$aberta" ]; then
    gh issue comment "$aberta" --body "Voltou: a execução $RUN_URL passou em todos os ambientes."
    gh issue close "$aberta"
    echo "alerta #$aberta fechado: voltou"
  fi
  exit 0
fi

# A execução atual ainda não terminou, então a última concluída da main é a anterior (o concurrency do workflow
# impede duas ao mesmo tempo). Cancelada ou pulada não é failure: zera a contagem. Sem saber, alerta (falha fechado).
if anterior=$(gh run list --workflow vigia-externo.yml --branch main --status completed --limit 1 --json conclusion --jq '.[0].conclusion // ""'); then
  if [ "$anterior" != failure ]; then
    echo "::warning::vigia externo: 1ª falha; o alerta sai se a próxima execução também falhar"
    exit 0
  fi
else
  echo "::warning::não li a execução anterior; alerto já"
fi

if [ -n "$aberta" ]; then
  echo "alerta #$aberta já aberto"
  exit 0
fi

corpo=$(mktemp)
{
  echo "O vigia externo falhou duas vezes seguidas (cerca de 30 min)."
  echo
  echo '```'
  sem_host < "$resumo"
  echo '```'
  echo
  echo "Execução: $RUN_URL"
  echo
  echo "O que fazer: docs/OPERACAO.md, seção do vigia. A issue fecha sozinha quando o vigia voltar a passar."
} > "$corpo"

gh label create "$LABEL" --color B60205 --description "Alerta automático do vigia externo (#85)" --force > /dev/null

fechada=$(gh issue list --label "$LABEL" --state closed --limit 1 --json number --jq '.[0].number // empty')
if [ -n "$fechada" ]; then
  gh issue reopen "$fechada"
  gh issue comment "$fechada" --body-file "$corpo"
  echo "alerta #$fechada reaberto"
  exit 0
fi

donos=$(gh api -H "Accept: application/vnd.github.raw" "repos/$GH_REPO/contents/.github/CODEOWNERS" 2> /dev/null \
  | awk '$1 == "*" { for (i = 2; i <= NF; i++) if ($i ~ /^@[^\/]+$/) print substr($i, 2) }' | paste -sd, - || true)
if [ -n "$donos" ]; then
  if ! gh issue create --title "$TITULO" --label "$LABEL" --assignee "$donos" --body-file "$corpo"; then
    echo "::warning::não consegui atribuir a $donos; abro sem atribuir"
    gh issue create --title "$TITULO" --label "$LABEL" --body-file "$corpo"
  fi
else
  echo "::warning::CODEOWNERS sem pessoa na linha *; abro sem atribuir"
  gh issue create --title "$TITULO" --label "$LABEL" --body-file "$corpo"
fi
