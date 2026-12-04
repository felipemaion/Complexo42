#!/usr/bin/env bash
# Decide o resultado do ZAP baseline no staging (#157). Uso: zap-avalia.sh <relatório zap.json> <exceções.tsv>
# Falha (1) com instância de alerta médio ou alto que nenhuma exceção cubra; erro (2) com relatório ilegível ou
# exceção malformada. Exceção: "<pluginid ou alertRef><TAB><padrão><TAB><justificativa>", # comenta.
# - O pluginid cobre todos os sub-alertas da regra; o alertRef (10055-6), só aquele.
# - O padrão é uma expressão regular (jq/Oniguruma) que tem de casar com a evidência ou com a URL de CADA
#   instância; "*" cobre qualquer instância. Instância que não case reprova: um script novo sem SRI não passa pela
#   exceção do Turnstile. Instância que o relatório contou mas não listou também reprova, se o padrão não for "*".
#   Padrão que case com a string vazia ou com uma das sentinelas (texto qualquer, URL qualquer, <script> qualquer)
#   é recusado (código 2): "aceitar tudo" só com "*".
# - As linhas se somam: uma instância passa se QUALQUER linha aplicável a cobrir. Uma linha "*" pelo pluginid
#   (10055) cobre também o sub-alerta que outra linha restringe pelo alertRef (10055-6), anulando a restrição.
# A saída (log público e $GITHUB_STEP_SUMMARY) leva só id, risco, nome e contagem: nunca URL nem evidência.
set -euo pipefail
relatorio=${1:?uso: zap-avalia.sh <zap.json> <excecoes.tsv>}
arquivo=${2:?uso: zap-avalia.sh <zap.json> <excecoes.tsv>}

excecoes='[]'
# Sentinelas: um texto sem sentido, uma URL e um <script> quaisquer. Padrão que case com alguma delas
# cobriria uma instância nova de qualquer lugar (:, /, https?, script, \.js).
SENTINELAS='["zq7Vsentinela0kX2pW", "https://exemplo.invalid/qualquer", "<script src=\"https://exemplo.invalid/x.js\">"]'
while IFS= read -r linha || [ -n "$linha" ]; do
  case "$linha" in ''|'#'*) continue ;; esac
  id=${linha%%$'\t'*}
  [[ $linha == *$'\t'*$'\t'* ]] || { echo "ERRO: exceção $id sem padrão ou sem justificativa (id<TAB>padrão<TAB>justificativa)"; exit 2; }
  resto=${linha#*$'\t'}; padrao=${resto%%$'\t'*}; justificativa=${resto#*$'\t'}
  [ -n "$padrao" ] || { echo "ERRO: exceção $id sem padrão (use * para qualquer instância)"; exit 2; }
  [ -n "${justificativa// /}" ] || { echo "ERRO: exceção $id sem justificativa"; exit 2; }
  if [ "$padrao" != "*" ]; then
    # Regex inválida dá erro do jq (código 5); padrão que casa com "" ou com a sentinela aceitaria qualquer
    # instância (.*, turnstile|, x?, .+) e vira "aceita tudo" sem ninguém notar. Para aceitar tudo, use "*".
    amplo=$(jq -rn --arg p "$padrao" --argjson s "$SENTINELAS" 'any(([""] + $s)[]; test($p))' 2>/dev/null) \
      || { echo "ERRO: exceção $id com padrão inválido"; exit 2; }
    [ "$amplo" = false ] || { echo "ERRO: exceção $id com padrão amplo demais (casa com vazio ou com qualquer texto); use * se for de propósito"; exit 2; }
  fi
  excecoes=$(jq -c --arg id "$id" --arg p "$padrao" '. + [{id: $id, p: $p}]' <<< "$excecoes")
done < "$arquivo"

jq -e '.site | type == "array"' "$relatorio" > /dev/null 2>&1 || { echo "ERRO: relatório do ZAP ilegível ou sem site"; exit 2; }

# Uma linha por alerta médio ou alto: id, risco, nome, contagem, instâncias fora das exceções.
avaliados=$(jq -r --argjson ex "$excecoes" '
  .site[].alerts[]? | select((.riskcode | tonumber) >= 2)
  | (.alertRef // .pluginid) as $ref | .pluginid as $plugin
  | [$ex[] | select(.id == $ref or .id == $plugin)] as $aplicaveis
  | (.instances // []) as $inst
  | ((.count // ($inst | length | tostring)) | tonumber) as $total
  | (if ($aplicaveis | length) == 0 then $total
    elif any($aplicaveis[]; .p == "*") then 0
    else ([$inst[] | select(. as $i | any($aplicaveis[]; .p as $p
             | ((($i.evidence // "") | test($p)) or (($i.uri // "") | test($p)))) | not)] | length)
         + ([$total - ($inst | length), 0] | max)
    end) as $fora
  | [$ref, (.riskdesc | split(" ")[0]), .alert, $total, $fora, ($aplicaveis | length)] | @tsv' "$relatorio")
total=$(jq '[.site[].alerts[]?] | length' "$relatorio")

resumo=${GITHUB_STEP_SUMMARY:-/dev/null}
{ echo "### ZAP baseline no staging"; echo; echo "| id | risco | alerta | instâncias | resultado |"; echo "|---|---|---|---|---|"; } >> "$resumo"
reprova=0
while IFS=$'\t' read -r ref nivel nome contagem fora aplicaveis; do
  [ -n "$ref" ] || continue
  if [ "$fora" -gt 0 ]; then
    reprova=1
    if [ "$aplicaveis" -gt 0 ]; then echo "REPROVA: $ref $nivel $nome ($fora de $contagem fora da exceção)"; else echo "REPROVA: $ref $nivel $nome ($contagem)"; fi
    echo "| $ref | $nivel | $nome | $contagem | reprova ($fora sem exceção) |" >> "$resumo"
  else
    echo "exceção: $ref $nivel $nome ($contagem)"
    echo "| $ref | $nivel | $nome | $contagem | exceção |" >> "$resumo"
  fi
done <<< "$avaliados"

echo "ZAP baseline: $total alertas; médios e altos acima"
echo "$total alertas no total; baixos e informativos não reprovam." >> "$resumo"
[ "$reprova" = 0 ] || { echo "ERRO: alerta médio ou alto sem exceção justificada (security/zap-excecoes.tsv)"; exit 1; }
