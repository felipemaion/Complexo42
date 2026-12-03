#!/usr/bin/env bash
# Quem ocupa as portas do Supabase local no runner (#435). Uso: portas-supabase.sh <antes|falha>
# Mostra todo socket (TCP e UDP, qualquer estado, com o processo) que use uma porta de 54320 a 54329, e, na
# falha, os containers. Só diagnóstico: não mata nada e sai com 0, para não mascarar o erro do passo.
set -u
momento=${1:?uso: portas-supabase.sh <antes|falha>}
echo "== portas 54320-54329 ($momento)"
sockets=$(sudo ss -Htanup 2>&1); codigo=$?
ocupadas=$(printf '%s\n' "$sockets" | grep -E '[:.]5432[0-9][[:space:]]' || true)
if [ "$codigo" != 0 ]; then
  echo "ss falhou (código $codigo): $sockets"
elif [ -n "$ocupadas" ]; then
  printf '%s\n' "$ocupadas"
else
  echo "nenhum socket nas portas 54320-54329"
fi
if [ "$momento" = falha ]; then
  echo "== docker ps -a"
  docker ps -a --format 'table {{.Names}}\t{{.Status}}\t{{.Ports}}' || true
fi
exit 0
