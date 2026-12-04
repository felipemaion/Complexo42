#!/usr/bin/env bash
# Instala o Chromium do Playwright no CI e só roda o apt (install-deps) quando falta lib.
#
# A imagem ubuntu-latest já traz as libs do Chromium; o --with-deps incondicional baixava
# ~35 MB de fontes CJK/tailandesas e upgrades do mesa, e um espelho lento do apt estourou o
# timeout do passo (#487). Falha fechado: sem binário, ldd com erro ou lib "not found" rodam
# o install-deps, e se depois dele ainda faltar algo o passo falha com ::error::.
set -euo pipefail

navegadores="${PLAYWRIGHT_BROWSERS_PATH:-$HOME/.cache/ms-playwright}"

# Imprime o motivo e sai com 1 se falta algo; sai com 0 se o ldd acha todas as libs.
confere() {
  local nome achou alvo saida
  for nome in chrome chrome-headless-shell; do
    achou=$(find "$navegadores" -type f -name "$nome" 2>/dev/null | head -n 1)
    if [ -z "$achou" ]; then
      echo "binário $nome não encontrado em $navegadores"
      return 1
    fi
  done
  while IFS= read -r alvo; do
    if ! saida=$(ldd "$alvo" 2>&1); then
      echo "ldd falhou em $(basename "$alvo")"
      return 1
    fi
    if grep -q "not found" <<<"$saida"; then
      echo "faltam libs para $(basename "$alvo"): $(grep "not found" <<<"$saida" | awk '{print $1}' | tr '\n' ' ')"
      return 1
    fi
  done < <(find "$navegadores" -type f \( -name chrome -o -name chrome-headless-shell -o -name '*.so' -o -name '*.so.*' \))
}

npx playwright install chromium

if motivo=$(confere); then
  echo "Libs do Chromium presentes na imagem; apt não é necessário."
  exit 0
fi

echo "::notice::Playwright: $motivo; rodando install-deps."
npx playwright install-deps chromium

if ! motivo=$(confere); then
  echo "::error::Playwright: depois do install-deps, $motivo"
  exit 1
fi
