#!/usr/bin/env bash
# Só para o staging de mentira: reescreve, na CÓPIA do compose, o registro das imagens para fora do Docker Hub
# (pull anônimo com 401/429). Tag e digest ficam iguais, então o conteúdo é o mesmo. O compose do repositório,
# que vai para o servidor, não muda: trocar o nome da imagem lá recriaria os containers no deploy.
# Uso: scripts/staging-ci/espelho.sh <cópia do docker-compose.supabase.yml>
set -euo pipefail
arq=${1:?uso: espelho.sh <compose>}
sed -e 's#^\( *image: \)supabase/#\1public.ecr.aws/supabase/#' \
  -e 's#^\( *image: \)kong:#\1public.ecr.aws/docker/library/kong:#' \
  -e 's#^\( *image: \)postgrest/#\1ghcr.io/postgrest/#' "$arq" > "$arq.tmp"
mv "$arq.tmp" "$arq"
