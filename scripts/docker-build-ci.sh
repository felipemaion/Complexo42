#!/usr/bin/env bash
# `docker build` do app no CI, com as bases do Dockerfile baixadas por scripts/baixa-imagem.sh (retry e espelho).
# As bases têm o mesmo digest em qualquer registro, então a imagem é a mesma. Só o CI usa: o build de produção
# (.github/workflows/build.yml) não passa por aqui.
# Uso: scripts/docker-build-ci.sh <tag> [argumentos do docker build...]   (GIT_SHA vem do ambiente)
set -euo pipefail
cd "$(dirname "$0")/.."
tag=${1:?uso: docker-build-ci.sh <tag>}; shift
args=()
for nome in NODE_IMAGE ALPINE_IMAGE; do
  ref=$(sed -n "s/^ARG $nome=//p" Dockerfile)
  [ -n "$ref" ] || { echo "ERRO: sem ARG $nome no Dockerfile"; exit 1; }
  args+=(--build-arg "$nome=$(bash scripts/baixa-imagem.sh "$ref")")
done
exec docker build --build-arg GIT_SHA="${GITHUB_SHA:-}" "${args[@]}" "$@" -t "$tag" .
