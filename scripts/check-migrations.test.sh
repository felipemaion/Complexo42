#!/usr/bin/env bash
# Teste da guarda check-migrations.sh (#393): num PR, migration que já está na base é imutável (só se ACRESCENTA), e a
# migration nova tem timestamp maior que a última da base. Cada caso monta um repositório git de mentira, sem rede.
set -uo pipefail
AQUI=$(cd "$(dirname "$0")" && pwd); GUARDA="$AQUI/check-migrations.sh"
acertos=0; falhas=0
verifica() {
  if [ "$2" = 0 ]; then acertos=$((acertos+1)); printf '  ok     %s\n' "$1"
  else falhas=$((falhas+1)); printf '  FALHA  %s\n' "$1"; fi
}
TMPD=$(mktemp -d); trap 'rm -rf -- "$TMPD"' EXIT
N=0

# Repositório novo, com duas migrations na base (main), e uma branch `pr` a partir dela.
repo() {
  N=$((N+1)); R="$TMPD/r$N"; mkdir -p "$R/supabase/migrations"; cd "$R" || exit 2
  git init -q -b main . && git config user.email t@exemplo.invalid && git config user.name teste
  echo "create table a (id int);" > supabase/migrations/20261201000000_a.sql
  echo "create table b (id int);" > supabase/migrations/20261202000000_b.sql
  echo "x" > README.md
  git add -A && git commit -qm base && git checkout -qb pr
}
# caso <descrição> <passa|reprova> [texto que a saída precisa ter] -- roda a guarda contra `main`.
caso() {
  git add -A && git commit -qm pr --allow-empty
  bash "$GUARDA" main > "$TMPD/saida" 2>&1; rc=$?
  if [ "$2" = passa ]; then [ "$rc" = 0 ]; else [ "$rc" != 0 ]; fi; ok=$?
  if [ "$ok" = 0 ] && [ -n "${3:-}" ]; then grep -qF -- "$3" "$TMPD/saida"; ok=$?; fi
  verifica "$1" "$ok"
  cd "$AQUI" || exit 2
}

repo; echo "create table c (id int);" > supabase/migrations/20261203000000_c.sql
caso "PR que só acrescenta migration nova, depois da última: passa" passa

repo; echo "mudou" > README.md
caso "PR sem migration nenhuma: passa" passa

repo; echo "create table a (id bigint);" > supabase/migrations/20261201000000_a.sql
caso "PR que EDITA migration da base: reprova, citando o arquivo" reprova "20261201000000_a.sql"

repo; git mv supabase/migrations/20261202000000_b.sql supabase/migrations/20261204000000_b.sql
caso "PR que RENOMEIA migration da base: reprova, citando o nome antigo" reprova "20261202000000_b.sql"

repo; git rm -q supabase/migrations/20261201000000_a.sql
caso "PR que APAGA migration da base: reprova, citando o arquivo" reprova "20261201000000_a.sql"

repo; echo "create table c (id int);" > supabase/migrations/20261201120000_c.sql
caso "migration nova com timestamp ANTERIOR à última da base: reprova, dizendo qual é a última" reprova "20261202000000_b.sql"

repo; echo "create table c (id int);" > supabase/migrations/20261202000000_c.sql
caso "migration nova com o MESMO timestamp da última da base: reprova" reprova "20261202000000_c.sql"

repo; echo "create table c (id int);" > supabase/migrations/2026120300_c.sql
caso "migration nova com nome fora do padrão (14 dígitos, _ e .sql): reprova" reprova "2026120300_c.sql"

repo; echo "create table a (id bigint);" > supabase/migrations/20261201000000_a.sql
caso "a mensagem de erro diz o que fazer: criar uma migration nova com a correção" reprova "migration nova"

repo; echo "create table a (id bigint);" > supabase/migrations/20261201000000_a.sql
git add -A && git commit -qm pr
MIGRATION_EDIT_APPROVED=true bash "$GUARDA" main > "$TMPD/saida" 2>&1; rc=$?
{ [ "$rc" = 0 ] && grep -qF "migration-editada-aprovada" "$TMPD/saida" && grep -qF "20261201000000_a.sql" "$TMPD/saida"; }
verifica "com a label de emergência: passa, mas a saída registra o que foi liberado" $?
cd "$AQUI" || exit 2

repo; echo "create table c (id int);" > supabase/migrations/20261203000000_c.sql
git add -A && git commit -qm pr
bash "$GUARDA" base-que-nao-existe > "$TMPD/saida" 2>&1; rc=$?
[ "$rc" != 0 ]; verifica "base inexistente: reprova (não passa calado)" $?
cd "$AQUI" || exit 2

# Branch desatualizada: a main andou (ganhou 20261205...) depois que a branch saiu dela. A migration nova da branch
# (20261203...) vem depois da última do merge-base, mas ANTES da última da main de agora: o staging recusaria.
repo; git checkout -q main && echo "create table d (id int);" > supabase/migrations/20261205000000_d.sql && git add -A && git commit -qm main-andou && git checkout -q pr
echo "create table c (id int);" > supabase/migrations/20261203000000_c.sql
caso "branch desatualizada: a nova vem antes da última da main ATUAL, reprova citando ela" reprova "20261205000000_d.sql"

# Arquivo fora do padrão na base (ex.: um README) não conta como a "última migration".
repo; git checkout -q main && echo "notas" > supabase/migrations/zz_leia-me.txt && git add -A && git commit -qm leia-me && git checkout -q pr
echo "create table c (id int);" > supabase/migrations/20261203000000_c.sql
caso "arquivo fora do padrão na base não vira a última: a nova depois da última de verdade passa" passa

# Nome com espaço não quebra o laço (nem vira dois nomes).
repo; echo "create table c (id int);" > "supabase/migrations/20261203000000_c d.sql"
caso "nome com espaço: reprova como nome inválido, inteiro" reprova "20261203000000_c d.sql"

printf '\n%s acertos, %s falhas\n' "$acertos" "$falhas"
[ "$falhas" = 0 ]
