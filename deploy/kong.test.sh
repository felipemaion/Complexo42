#!/usr/bin/env bash
# Mede o deploy/kong.yml com o Kong de verdade (mesma imagem do compose), sem Auth atras: 404 e a
# regra do Kong; 502/503 e "passou" (o upstream nao existe aqui). ADR 0018 §3.
set -euo pipefail
cd "$(dirname "$0")/.."
imagem=$(grep -oE 'image: kong:[^[:space:]]+' deploy/docker-compose.supabase.yml | head -n1 | cut -d' ' -f2)
# O digest do compose e da imagem ARM64 (servidor); o runner do CI e amd64. Mesma versao, sem digest.
imagem=${imagem%%@*}
imagem=public.ecr.aws/docker/library/$imagem   # mesma tag, fora do Docker Hub
# E a MESMA lista restrita do compose, nao o padrao do Kong. Sem isto o teste
# roda com `bundled` (dezenas de plugins) e um plugin ausente da lista de
# producao passa despercebido -- foi exatamente o que deixou o #247 derrubar o
# Kong do staging em 2026-11-27.
plugins=$(grep -oE '^[[:space:]]*KONG_PLUGINS:[[:space:]]*.*' deploy/docker-compose.supabase.yml \
  | head -n1 | sed 's/.*KONG_PLUGINS:[[:space:]]*//' | tr -d '"'"'"'' )
[ -n "$plugins" ] || { echo "ERRO: nao achei KONG_PLUGINS no compose"; exit 1; }
echo "KONG_PLUGINS do compose: $plugins"
dir=$(mktemp -d); nome="kong-teste-$$"; porta=${KONG_TESTE_PORTA:-18080}
trap 'docker rm -f "$nome" >/dev/null 2>&1 || true; rm -rf "$dir"' EXIT
cp deploy/kong.yml "$dir/kong.yml"
# O Kong roda como usuario sem privilegio: o diretorio do mktemp (0700) precisa ser legivel.
chmod 755 "$dir"; chmod 644 "$dir/kong.yml"
bash "$(dirname "$0")/../scripts/baixa-imagem.sh" "$imagem" > /dev/null || { echo "ERRO: nao baixei $imagem"; exit 1; }
docker run -d --name "$nome" -p "$porta:8000" -e KONG_DATABASE=off -e KONG_DECLARATIVE_CONFIG=/k/kong.yml \
  -e KONG_PLUGINS="$plugins" \
  -e KONG_PROXY_LISTEN=0.0.0.0:8000 -v "$dir:/k:ro" "$imagem" >/dev/null
pronto=0
for _ in $(seq 1 45); do
  [ "$(curl -s -o /dev/null -w '%{http_code}' "localhost:$porta/auth/v1/verify" || true)" != 000 ] && { pronto=1; break; }
  sleep 2
done
[ "$pronto" = 1 ] || { echo "ERRO: o Kong nao subiu"; docker logs "$nome" 2>&1 | tail -15; exit 1; }

falhou=0
codigo() { curl -s -o /dev/null -w '%{http_code}' -X POST "$@"; }
espera() { # descricao esperado codigo-real
  if [ "$3" = "$2" ] || { [ "$2" = passa ] && [ "$3" != 404 ] && [ "$3" != 000 ]; }; then echo "ok: $1 -> $3"; else echo "ERRO: $1 -> $3 (esperado $2)"; falhou=1; fi
}
base="localhost:$porta"
for caminho in "/auth/v1/token?grant_type=password" /auth/v1/recover /auth/v1/otp /auth/v1/user \
               /auth/v1/admin /auth/v1/admin/users /auth/v1/admin/generate_link \
               "//auth/v1/token" "/auth/v1/%74oken" "//auth/v1/admin/users"; do
  espera "de fora $caminho" 404 "$(codigo -H 'X-Forwarded-For: 203.0.113.9' "$base$caminho")"
  espera "interno $caminho" passa "$(codigo "$base$caminho")"
done
# O que o NAVEGADOR faz de fora (so segue redirecionamentos): Google (authorize e callback) e
# link do e-mail (verify). Nao pode dar 404. Metodo GET, como o navegador.
for caminho in /auth/v1/verify "/auth/v1/authorize?provider=google" /auth/v1/callback; do
  espera "navegador (GET de fora) $caminho" passa "$(curl -s -o /dev/null -w '%{http_code}' -H 'X-Forwarded-For: 203.0.113.9' "$base$caminho")"
done
# Sem CORS (#86): um site qualquer não recebe Access-Control-Allow-Origin, nem no preflight
# nem na resposta. Com o plugin `cors` padrão, o Kong devolvia `*`. Aqui não há upstream: o que o
# GoTrue põe (e o kong.yml tira) é medido no staging de mentira, por scripts/check-headers.sh.
for caminho in /auth/v1/verify /auth/v1/settings /rest/v1/profiles; do
  for metodo in OPTIONS GET; do
    acao=$(curl -s -o /dev/null -D - -X "$metodo" -H 'Origin: https://site-qualquer.example' \
      -H 'Access-Control-Request-Method: POST' -H 'X-Forwarded-For: 203.0.113.9' "$base$caminho" \
      | tr -d '\r' | grep -i '^access-control-allow-origin:' || true)
    if [ -z "$acao" ]; then echo "ok: sem CORS em $metodo $caminho"; else echo "ERRO: $metodo $caminho devolveu '$acao'"; falhou=1; fi
  done
done
espera "signup (qualquer origem)" 404 "$(codigo "$base/auth/v1/signup")"
espera "signup de fora" 404 "$(codigo -H 'X-Forwarded-For: 203.0.113.9' "$base/auth/v1/signup")"
exit $falhou
