#!/usr/bin/env bash
# Heap estável sob carga (#500): roda a imagem do app com a sonda (scripts/heap-probe.mjs), faz RODADAS de N requisições a
# uma página logada e, depois de cada rodada, lê o heap que sobra após o GC. Reprova se o heap ainda cresce entre a 2ª e a
# última rodada (vazamento) ou se o container morre (falta de heap). Só no Supabase LOCAL, com o volume do
# `npm run db:seed-volume`: o problema só aparece com dados (o "Staging de mentira" tem 2 pessoas).
#
# Uso: IMAGEM=<imagem> ENV_FILE=<env do app> COOKIE_FILE=<cookie da sessão de teste> scripts/heap-check.sh
#   Opcionais: PAGINA (/inicio), N (500 por rodada), RODADAS (4), CONEXOES (25), CPUS (0.5), MEMORIA (384m),
#   FOLGA_MB (10: quanto a última rodada pode passar o maior heap das anteriores), TETO_MB (120: heap máximo depois do GC), PORTA (3945).
# Medido no #500, com 500 mil perfis: antes da correção, o heap depois do GC parava em ~142 MB (respostas e chaves da
# deduplicação de fetch do Next presas); depois, em ~89 MB.
# O ENV_FILE é o de um app de teste (chaves de teste; SUPABASE_URL apontando para o Supabase local, visto de dentro do
# container). O COOKIE_FILE tem a linha `sb-app-auth-token=...` de uma SESSÃO DESCARTÁVEL de uma conta FICTÍCIA, criada só
# para isto no banco local: o cookie é a sessão inteira (quem o tem entra como aquela conta). Ele só é lido de arquivo,
# nunca vai na linha de comando (que aparece no `ps`); apague o arquivo e a conta depois. Precisa de docker, curl e node.
# A carga é do scripts/heap-load.mjs (fetch do Node, sem dependência a instalar).
set -euo pipefail

: "${IMAGEM:?defina IMAGEM}" "${ENV_FILE:?defina ENV_FILE}" "${COOKIE_FILE:?defina COOKIE_FILE}"
PAGINA=${PAGINA:-/inicio}; N=${N:-500}; RODADAS=${RODADAS:-4}; CONEXOES=${CONEXOES:-25}
CPUS=${CPUS:-0.5}; MEMORIA=${MEMORIA:-384m}; FOLGA_MB=${FOLGA_MB:-10}; TETO_MB=${TETO_MB:-120}; PORTA=${PORTA:-3945}
RAIZ=$(cd "$(dirname "$0")/.." && pwd)
NOME=c42-heap-check-$$
trap 'docker rm -f "$NOME" > /dev/null 2>&1 || true' EXIT

docker run -d --name "$NOME" --restart no --cpus "$CPUS" --memory "$MEMORIA" -p "127.0.0.1:$PORTA:3000" \
  -v "$RAIZ/scripts/heap-probe.mjs:/sonda/heap-probe.mjs:ro" \
  -v "$RAIZ/config/questionnaire.example.json:/q/questionnaire.json:ro" -e QUESTIONNAIRE_PATH=/q/questionnaire.json \
  --env-file "$ENV_FILE" -e "SITE_URL=http://localhost:$PORTA" \
  "$IMAGEM" node --import /sonda/heap-probe.mjs --expose-gc server.js > /dev/null
for _ in $(seq 1 30); do curl -fsS -o /dev/null "http://127.0.0.1:$PORTA/api/healthz" 2> /dev/null && break; sleep 1; done

echo "aviso: use só uma sessão DESCARTÁVEL de conta fictícia (o cookie é a sessão inteira)."
CABECALHO=$(mktemp); chmod 600 "$CABECALHO"
trap 'docker rm -f "$NOME" > /dev/null 2>&1 || true; rm -f "$CABECALHO"' EXIT
printf 'Cookie: %s\n' "$(cat "$COOKIE_FILE")" > "$CABECALHO"
status=$(curl -s -o /dev/null -w '%{http_code}' -H @"$CABECALHO" "http://127.0.0.1:$PORTA$PAGINA")
[ "$status" = 200 ] || { echo "ERRO: $PAGINA respondeu $status com o cookie dado (sessão vencida?)"; exit 2; }

gcs() { docker logs "$NOME" 2>&1 | grep -c '"gc":true' || true; }
heap_apos_gc() { # espera uma linha de GC nova (depois de $1 linhas) e devolve o heap em MB
  local antes=$1
  for _ in $(seq 1 60); do
    if [ "$(gcs)" -gt "$antes" ]; then
      docker logs "$NOME" 2>&1 | grep '"gc":true' | tail -n1 | sed -E 's/.*"heapMB":([0-9]+).*/\1/'; return
    fi
    sleep 1
  done
  echo "?"
}

declare -a heaps=()
for r in $(seq 1 "$RODADAS"); do
  sleep 3; antes=$(gcs)
  COOKIE_FILE=$COOKIE_FILE node "$RAIZ/scripts/heap-load.mjs" "http://127.0.0.1:$PORTA$PAGINA" "$CONEXOES" "$N" > /dev/null || true
  if [ "$(docker inspect -f '{{.State.Status}}' "$NOME")" != running ]; then
    echo "ERRO: o app morreu na rodada $r ($(docker logs "$NOME" 2>&1 | grep -m1 -E 'heap|FATAL' || echo 'sem mensagem'))"; exit 1
  fi
  heaps+=("$(heap_apos_gc "$antes")")
  echo "rodada $r: $((r * N)) requisições, heap depois do GC ${heaps[$((r - 1))]} MB"
done

ultimo=${heaps[$((RODADAS - 1))]}
[ "$RODADAS" -ge 3 ] || { echo "ERRO: use RODADAS de 3 para cima (a 1ª é aquecimento)"; exit 2; }
for h in "${heaps[@]}"; do [ "$h" != "?" ] || { echo "ERRO: a sonda não registrou o GC"; exit 1; }; done
# Vazamento: a última rodada passa do MAIOR heap das anteriores (o GC oscila uns MB entre rodadas; vazamento sobe sempre).
anterior=0
for i in $(seq 0 $((RODADAS - 2))); do [ "${heaps[$i]}" -gt "$anterior" ] && anterior=${heaps[$i]}; done
subida=$(( ultimo - anterior ))
if [ "$subida" -gt "$FOLGA_MB" ]; then
  echo "ERRO: o heap da última rodada passou o maior das anteriores em ${subida} MB (folga ${FOLGA_MB} MB): vazamento"; exit 1
fi
if [ "$ultimo" -gt "$TETO_MB" ]; then
  echo "ERRO: depois do GC sobram ${ultimo} MB de heap (teto ${TETO_MB} MB): algo prende dados das requisições"; exit 1
fi
echo "ok: heap estável (${heaps[*]} MB depois do GC, por rodada; $((RODADAS * N)) requisições, $CONEXOES conexões)"
