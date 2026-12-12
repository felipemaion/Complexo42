#!/usr/bin/env bash
# Só no CI (#435): troca as portas 5432x do Supabase por 2432x no config.toml da cópia do job, antes do
# `supabase start`. As 5432x caem na faixa efêmera do Linux (32768-60999) e o próprio agente do runner já
# segurava a 54324 como porta de origem. Reservar a faixa (ip_local_reserved_ports) não solta socket já aberto.
# No desenvolvimento as portas continuam as de sempre. Uso: ci-portas-supabase.sh [config.toml]
set -euo pipefail
config=${1:-supabase/config.toml}
sed -E 's/^(([a-z]+_)?port[[:space:]]*=[[:space:]]*)5432([0-9])/\12432\3/' "$config" > "$config.ci"
mv "$config.ci" "$config"
grep -nE '^([a-z]+_)?port[[:space:]]*=' "$config"
