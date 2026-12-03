#!/usr/bin/env bash
# Quem ocupa as portas do Supabase local no runner (#435). Uso: portas-supabase.sh <antes|falha>
# Mostra todo socket (TCP e UDP, qualquer estado, com o processo) que use uma porta de 54320 a 54329, e, na
# falha, os containers. Só diagnóstico: não mata nada e sai com 0, para não mascarar o erro do passo.
set -u
momento=${1:?uso: portas-supabase.sh <antes|falha>}
echo "== portas 54320-54329 ($momento)"
ocupadas=$(sudo ss -Htanup 2>/dev/null | grep -E '[:.]5432[0-9][[:space:]]' || true)
if [ -n "$ocupadas" ]; then
  printf '%s\n' "$ocupadas"
else
  echo "nenhum socket nas portas 54320-54329"
fi
if [ "$momento" = falha ]; then
  echo "== docker ps -a"
  docker ps -a --format 'table {{.Names}}\t{{.Status}}\t{{.Ports}}' || true
fi
exit 0
