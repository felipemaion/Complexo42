#!/usr/bin/env bash
# Baixa uma imagem repetindo o pull: o ECR público devolve "Rate exceeded" em rajada ou "Data limit exceeded"
# (cota de banda), e o Docker Hub, 401/429. Repete em QUALQUER falha de pull, sem depender do texto do erro.
# Até 4 tentativas, com espera crescente (BAIXA_ESPERAS, padrão 10 30 60 s). Se a imagem é do espelho oficial do
# ECR, cai no mirror.gcr.io: com o MESMO digest quando fixada por digest (o digest garante o conteúdo) e, sem
# digest (o do compose é ARM64 e o runner é amd64), com a mesma tag oficial.
# Imprime no stdout a referência que funcionou; o resto vai para o stderr. Sai com 1 se nenhuma serviu.
# Uso: scripts/baixa-imagem.sh <imagem>
set -uo pipefail
ref=${1:?uso: baixa-imagem.sh <imagem>}
esperas=(0 ${BAIXA_ESPERAS:-10 30 60})

tenta() { # tenta <imagem>: até 4 pulls
  local i
  for i in "${!esperas[@]}"; do
    [ "${esperas[$i]}" = 0 ] || { echo "pull de $1 falhou; nova tentativa em ${esperas[$i]} s" >&2; sleep "${esperas[$i]}"; }
    docker pull --quiet "$1" > /dev/null && return 0
  done
  return 1
}

tenta "$ref" && { echo "$ref"; exit 0; }
if [[ "$ref" =~ ^public\.ecr\.aws/docker/library/([^@]+@sha256:[0-9a-f]{64}|[^@:]+:[^@:]+)$ ]]; then
  espelho="mirror.gcr.io/library/${BASH_REMATCH[1]}"
  if [[ "$ref" == *@sha256:* ]]; then quando="o mesmo digest"; else quando="a mesma tag (sem digest)"; fi
  echo "ECR indisponível; usando o espelho com $quando: $espelho" >&2
  tenta "$espelho" && { echo "$espelho"; exit 0; }
fi
echo "não consegui baixar $ref" >&2
exit 1
