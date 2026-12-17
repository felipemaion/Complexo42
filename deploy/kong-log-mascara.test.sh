#!/usr/bin/env bash
# Mede a mascara do log de acesso do Kong (#451) com o Kong de verdade (mesma imagem do compose):
# manda linhas de exemplo, le o log do container e confere que nenhum valor de credencial (a lista
# CREDENTIAL_PARAMS do app) sobrevive, e que o resto da linha (inclusive filtros do /rest/v1)
# continua igual.
#
# A config testada e a do PROPRIO compose (configs.kong-log-mascara.content, com `$$` -> `$`),
# montada no mesmo caminho e ligada pelas mesmas variaveis: teste de copia nao provaria nada.
set -euo pipefail
cd "$(dirname "$0")/.."
compose=deploy/docker-compose.supabase.yml
imagem=$(grep -oE 'image: kong:[^[:space:]]+' "$compose" | head -n1 | cut -d' ' -f2)
# O digest do compose e da imagem ARM64 (servidor); o runner do CI e amd64. Mesma versao, sem digest.
imagem=${imagem%%@*}
imagem=public.ecr.aws/docker/library/$imagem   # mesma tag, fora do Docker Hub
valor() { grep -oE "^[[:space:]]*$1:[[:space:]]*.*" "$compose" | head -n1 | sed "s/.*$1:[[:space:]]*//" | tr -d '"'"'"''; }
plugins=$(valor KONG_PLUGINS)
incluir=$(valor KONG_NGINX_HTTP_INCLUDE)
access_log=$(valor KONG_PROXY_ACCESS_LOG)
[ -n "$plugins" ] && [ -n "$incluir" ] && [ -n "$access_log" ] \
  || { echo "ERRO: faltou KONG_PLUGINS, KONG_NGINX_HTTP_INCLUDE ou KONG_PROXY_ACCESS_LOG no compose"; exit 1; }

dir=$(mktemp -d); nome="kong-mascara-$$"; porta=${KONG_MASCARA_PORTA:-18081}
trap 'docker rm -f "$nome" >/dev/null 2>&1 || true; rm -rf "$dir"' EXIT
# O bloco `content: |` de configs.kong-log-mascara: as linhas indentadas que vem depois dele.
awk '
  /^configs:/ { em_configs = 1; next }
  em_configs && /^  kong-log-mascara:/ { no_bloco = 1; next }
  no_bloco && /^    content: \|/ { lendo = 1; next }
  lendo { if ($0 ~ /^      / || $0 ~ /^[[:space:]]*$/) { sub(/^      /, ""); print; next } exit }
' "$compose" | sed 's/\$\$/$/g' > "$dir/log-mascara.conf"
grep -c 'log_format c42_mascarado' "$dir/log-mascara.conf" >/dev/null \
  || { echo "ERRO: nao achei o log_format c42_mascarado em configs.kong-log-mascara"; cat "$dir/log-mascara.conf"; exit 1; }
cp deploy/kong.yml "$dir/kong.yml"
chmod 755 "$dir"; chmod 644 "$dir/kong.yml" "$dir/log-mascara.conf"

bash "$(dirname "$0")/../scripts/baixa-imagem.sh" "$imagem" > /dev/null || { echo "ERRO: nao baixei $imagem"; exit 1; }
docker run -d --name "$nome" -p "$porta:8000" -e KONG_DATABASE=off -e KONG_DECLARATIVE_CONFIG=/k/kong.yml \
  -e KONG_PLUGINS="$plugins" -e KONG_PROXY_LISTEN=0.0.0.0:8000 \
  -e KONG_NGINX_HTTP_INCLUDE="$incluir" -e KONG_PROXY_ACCESS_LOG="$access_log" \
  -v "$dir:/k:ro" -v "$dir/log-mascara.conf:$incluir:ro" "$imagem" >/dev/null
pronto=0
for _ in $(seq 1 45); do
  [ "$(curl -s -o /dev/null -w '%{http_code}' "localhost:$porta/auth/v1/health" || true)" != 000 ] && { pronto=1; break; }
  sleep 2
done
[ "$pronto" = 1 ] || { echo "ERRO: o Kong nao subiu"; docker logs "$nome" 2>&1 | tail -15; exit 1; }

base="localhost:$porta"
pede() { curl -s -o /dev/null "$@" || true; }
# Linhas de exemplo. SEGREDO* sao os valores que NAO podem aparecer no log.
pede "$base/auth/v1/verify?token=SEGREDO1abc&type=magiclink&redirect_to=https%3A%2F%2Fexemplo.test%2Fauth%2Fcallback"
pede "$base/auth/v1/verify?type=email&token_hash=SEGREDO2abc&code=SEGREDO3abc"
pede "$base/auth/v1/callback?code=SEGREDO4abc"
pede "$base/rest/v1/profiles?select=id&state_code=eq.SP&municipality_code=eq.3550308"
pede "$base/auth/v1/verify?token=&type=signup"
# Tres sensiveis na mesma linha (terceiro map), maiusculas (~*), `&amp;` (link escapado em HTML)
# e os de provedor, da mesma lista do app (CREDENTIAL_PARAMS).
pede "$base/auth/v1/callback?access_token=SEGREDO6abc&refresh_token=SEGREDO7abc&id_token=SEGREDO8abc&expires_in=3600"
pede "$base/auth/v1/verify?TOKEN=SEGREDO9abc&Type=magiclink"
pede "$base/auth/v1/verify?type=email&amp;token=SEGREDO10abc"
pede "$base/auth/v1/callback?provider_token=SEGREDO11abc&provider_refresh_token=SEGREDO12abc"
pede -H "Referer: https://exemplo.test/auth/confirmar?token_hash=SEGREDO5abc&type=email" "$base/auth/v1/user"
pede -H "Referer: https://exemplo.test/entrar" "$base/auth/v1/settings"
sleep 1
# So as linhas do LOG DE ACESSO (as que terminam em kong_request_id). O log de ERRO do nginx
# (`[error] ... request: "GET ...?token=..."`) tem formato fixo e nao passa pela mascara: aqui ele
# aparece porque nao ha GoTrue atras do Kong; no servidor, so quando o upstream falha. Limite
# conhecido, documentado no OPERACAO.md (#451).
log=$(docker logs "$nome" 2>&1 | grep -F 'kong_request_id: "' || true)

# grep -c em vez de grep -q: com pipefail, -q e corrida (SERVER.md, armadilha 73).
falhou=0
tem() { if [ "$(grep -cF -- "$2" <<<"$log" || true)" -gt 0 ]; then echo "ok: $1"; else echo "ERRO: $1 -- faltou: $2"; falhou=1; fi; }
tem "token mascarado e o resto da query igual" 'GET /auth/v1/verify?token=***&type=magiclink&redirect_to=https%3A%2F%2Fexemplo.test%2Fauth%2Fcallback HTTP/1.1'
tem "dois parametros sensiveis na mesma linha" 'GET /auth/v1/verify?type=email&token_hash=***&code=*** HTTP/1.1'
tem "code sozinho" 'GET /auth/v1/callback?code=*** HTTP/1.1'
tem "state_code e municipality_code intactos" 'GET /rest/v1/profiles?select=id&state_code=eq.SP&municipality_code=eq.3550308 HTTP/1.1'
tem "parametro vazio fica como esta" 'GET /auth/v1/verify?token=&type=signup HTTP/1.1'
tem "tres sensiveis na mesma linha" 'GET /auth/v1/callback?access_token=***&refresh_token=***&id_token=***&expires_in=3600 HTTP/1.1'
tem "nome em maiusculas" 'GET /auth/v1/verify?TOKEN=***&Type=magiclink HTTP/1.1'
tem "&amp; antes do nome" 'GET /auth/v1/verify?type=email&amp;token=*** HTTP/1.1'
tem "tokens de provedor" 'GET /auth/v1/callback?provider_token=***&provider_refresh_token=*** HTTP/1.1'
tem "Referer sem a query" '"https://exemplo.test/auth/confirmar?***"'
tem "Referer sem query fica igual" '"https://exemplo.test/entrar"'
tem "kong_request_id continua no fim" 'kong_request_id: "'
if [ "$(grep -c SEGREDO <<<"$log" || true)" -gt 0 ]; then
  echo "ERRO: valor sensivel no log:"; grep SEGREDO <<<"$log" | sed -E 's/SEGREDO[0-9]+abc/SEGREDO?/g'; falhou=1
else
  echo "ok: nenhum SEGREDO no log"
fi
[ "$falhou" = 0 ] || { echo "--- log do Kong ---"; tail -20 <<<"$log"; exit 1; }
