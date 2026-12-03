#!/usr/bin/env bash
# Decide o resultado do ZAP baseline no staging (#157). Uso: zap-avalia.sh <relatório zap.json> <exceções.tsv>
# Falha (1) com alerta médio ou alto que não esteja nas exceções; erro (2) com relatório ilegível ou exceção sem
# justificativa. Exceção: "<pluginid ou alertRef><TAB><justificativa>", # comenta; o pluginid cobre todos os
# sub-alertas da regra, o alertRef (10055-6) só aquele. A saída vai para o log público: só id, risco, nome e
# contagem, nunca a URL das instâncias nem o alvo.
set -euo pipefail
relatorio=${1:?uso: zap-avalia.sh <zap.json> <excecoes.tsv>}
excecoes=${2:?uso: zap-avalia.sh <zap.json> <excecoes.tsv>}

ids=()
while IFS=$'\t' read -r id justificativa || [ -n "$id" ]; do
  case "$id" in ''|'#'*) continue ;; esac
  [ -n "${justificativa// /}" ] || { echo "ERRO: exceção $id sem justificativa em $(basename "$excecoes")"; exit 2; }
  ids+=("$id")
done < "$excecoes"

jq -e '.site | type == "array"' "$relatorio" > /dev/null 2>&1 || { echo "ERRO: relatório do ZAP ilegível ou sem site"; exit 2; }

# Uma linha por alerta: id (alertRef, ou pluginid), pluginid, risco, nome, contagem.
alertas=$(jq -r '.site[].alerts[]? | [(.alertRef // .pluginid), .pluginid, .riskcode, (.riskdesc | split(" ")[0]), .alert, (.count // "1")] | @tsv' "$relatorio")

reprova=0; aceitos=0
while IFS=$'\t' read -r ref plugin risco nivel nome contagem; do
  [ -n "$ref" ] || continue
  [ "$risco" -ge 2 ] || continue
  excecao=
  for id in "${ids[@]+"${ids[@]}"}"; do
    if [ "$id" = "$ref" ] || [ "$id" = "$plugin" ]; then excecao=$id; break; fi
  done
  if [ -n "$excecao" ]; then
    echo "exceção ($excecao): $ref $nivel $nome ($contagem)"; aceitos=$((aceitos + 1))
  else
    echo "REPROVA: $ref $nivel $nome ($contagem)"; reprova=1
  fi
done <<< "$alertas"

total=$(printf '%s\n' "$alertas" | grep -c . || true)
echo "ZAP baseline: $total alertas, $aceitos médios/altos aceitos por exceção"
[ "$reprova" = 0 ] || { echo "ERRO: alerta médio ou alto sem exceção justificada (security/zap-excecoes.tsv)"; exit 1; }
