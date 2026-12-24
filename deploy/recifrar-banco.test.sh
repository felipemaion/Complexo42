#!/usr/bin/env bash
# Teste do recifrar-banco.sh (#50) com Postgres de verdade e descartável. O `docker exec` do app é trocado pelo node
# desta máquina, com as chaves no ambiente; o do banco vai ao container. Prova o que o teste de unidade não prova: o SQL
# roda, o gatilho que apaga respostas não dispara, parar no meio não estraga, repetir não muda nada e a volta funciona.
# Pula limpo sem Docker ou node; no CI há os dois.
set -uo pipefail
AQUI=$(cd "$(dirname "$0")" && pwd); SCRIPT="$AQUI/recifrar-banco.sh"
acertos=0; falhas=0
verifica() {
  if [ "$2" = 0 ]; then acertos=$((acertos+1)); printf '  ok     %s\n' "$1"
  else falhas=$((falhas+1)); printf '  FALHA  %s\n' "$1"; fi
}
bash "$SCRIPT" > /dev/null 2>&1; [ $? = 2 ]; verifica "sem argumento: uso, sai 2" $?
APP_CONTAINER=a bash "$SCRIPT" --conferir > /dev/null 2>&1; [ $? = 2 ]; verifica "sem DB_CONTAINER: sai 2" $?

if ! docker info > /dev/null 2>&1 || ! command -v node > /dev/null; then
  echo "sem Docker ou node -- integracao PULADA"; [ "$falhas" = 0 ]; exit
fi
DOCKER=$(command -v docker)
IMG=${PG_IMAGEM:-public.ecr.aws/docker/library/postgres:17-alpine}
NOME=recifra-it-$$-$(head -c 4 /dev/urandom | od -An -tx1 | tr -d ' \n')
BASE=$(mktemp -d)
limpar() { "$DOCKER" rm -f "$NOME" > /dev/null 2>&1; rm -rf -- "$BASE"; return 0; }
trap limpar EXIT
IMG=$(bash "$AQUI/../scripts/baixa-imagem.sh" "$IMG") || { echo "ERRO: nao baixei $IMG"; exit 1; }
"$DOCKER" run -d --name "$NOME" -e POSTGRES_PASSWORD=x "$IMG" > /dev/null
# Por TCP e duas vezes seguidas: ver a nota do migra-integracao.test.sh.
pronto=0
for i in $(seq 1 90); do
  if "$DOCKER" exec -e PGPASSWORD=x "$NOME" psql -h 127.0.0.1 -U postgres -c 'select 1' > /dev/null 2>&1; then
    pronto=$((pronto+1)); [ "$pronto" -ge 2 ] && break
  else pronto=0; fi
  [ "$i" = 90 ] && { echo "banco nao ficou pronto em 90s"; exit 1; }
  sleep 1
done

mkdir -p "$BASE/bin"
cat > "$BASE/bin/docker" << DUBLE
#!/usr/bin/env bash
printf '%s\n' "\$*" >> "$BASE/chamadas"
if [ "\$1 \$2 \$3" = "exec -i app-teste" ]; then shift 3; exec "\$@"; fi
if [ -n "\${QUEBRA_NO_LOTE:-}" ] && [[ "\$*" == *recifrar-aplica* ]]; then
  # Conexão caindo no quinto lote (três do questionário, um de mensagens e o segundo de mensagens pela metade).
  awk '/^begin;/{n++} n<5 || c++<8' | "$DOCKER" "\$@"; exit 1
fi
exec "$DOCKER" "\$@"
DUBLE
chmod +x "$BASE/bin/docker"
export PATH="$BASE/bin:$PATH" APP_CONTAINER=app-teste DB_CONTAINER="$NOME" DB_USER=postgres
K1=$(openssl rand -base64 32); K2=$(openssl rand -base64 32)
q() { "$DOCKER" exec -i "$NOME" psql -v ON_ERROR_STOP=1 -U postgres -Atq -f - ; }
chaves() { export FIELD_ENCRYPTION_KEY=$1 FIELD_ENCRYPTION_KEY_VERSION=$2 FIELD_ENCRYPTION_PREVIOUS_KEYS=$3; }
corre() { SAIDA=$(bash "$SCRIPT" "$@" 2>&1); RC=$?; }

# As tabelas saem do catálogo; o gatilho é o da migration, que apaga as respostas quando totem ou notas mudam.
chaves "$K1" 1 ""
CATALOGO=$(node "$AQUI/recifrar.mjs" catalogo)
{
  node -e '
    const t = {}; for (const c of JSON.parse(process.argv[1])) (t[c.tabela] ??= new Set([c.id])).add(c.coluna);
    const extra = { house_analysis_requests: "profile_id uuid", activity_response_links: "profile_id uuid, network text", series_trail_links: "network text", questionnaire_results: "house_key text, source text, totem_state text" };
    for (const [n, cs] of Object.entries(t)) console.log(`create table public.${n} (${[...cs].map((c) => `${c} ${c.endsWith("_enc") ? "text" : "uuid"}`).join(", ")}${extra[n] ? `, ${extra[n]}` : ""});`);
  ' "$CATALOGO"
  echo "create table public.house_members (id uuid, profile_id uuid);"
  echo "create schema app;"
  sed -n '/^create or replace function app.tg_questionnaire_results_answers/,/^\$\$;/p' "$AQUI"/../supabase/migrations/20261128010000_questionnaire_answers.sql
  echo "create trigger respostas before update on public.questionnaire_results for each row execute function app.tg_questionnaire_results_answers();"
} | q || { echo "ERRO: esquema de teste"; exit 1; }

# Semeia com a v1: 1200 mensagens (3 lotes), um resultado de questionário completo e uma trilha de série, cujo AAD leva
# o id da pessoa, não o do vínculo.
semeia() {
  node -e '
    const { createCipheriv, randomBytes, randomUUID } = require("node:crypto");
    const enc = (txt, aad) => { const iv = randomBytes(12); const c = createCipheriv("aes-256-gcm", Buffer.from(process.env.FIELD_ENCRYPTION_KEY, "base64"), iv); c.setAAD(Buffer.from(aad)); const b = Buffer.concat([c.update(txt), c.final(), c.getAuthTag()]); return `v1.${iv.toString("base64url")}.${b.toString("base64url")}`; };
    for (let i = 0; i < 1200; i++) { const id = randomUUID(); console.log(`insert into public.messages (id, body_enc) values (\x27${id}\x27, \x27${enc("m" + i, `messages.body_enc.${id}`)}\x27);`); }
    const p = randomUUID(), v = ["totem_enc", "scores_enc", "answers_enc"].map((c) => `\x27${enc(c, `questionnaire_results.${c}.${p}`)}\x27`);
    console.log(`insert into public.questionnaire_results (profile_id, totem_enc, scores_enc, answers_enc) values (\x27${p}\x27, ${v.join(", ")});`);
    const m = randomUUID();
    console.log(`insert into public.house_members values (\x27${m}\x27, \x27${p}\x27);`);
    console.log(`insert into public.series_trail_items (house_member_id, analysis_enc) values (\x27${m}\x27, \x27${enc("analise", `series_trail_items.analysis_enc.${p}`)}\x27);`);
    console.log(`insert into public.series_trail_links (house_member_id, url_enc, network) values (\x27${m}\x27, \x27${enc("link", `series_trail_links.url_enc.${p}_instagram`)}\x27, \x27instagram\x27);`);
  ' | q
}
semeia
versoes() { echo "select string_agg(v || '=' || n, ' ' order by v) from (select split_part(body_enc, '.', 1) v, count(*) n from public.messages group by 1) x" | q; }

echo "== antes de trocar a chave"
corre --conferir; [ "$RC" = 0 ]; verifica "tudo na v1: conferir sai 0" $?

echo "== v1 para v2"
chaves "$K2" 2 "v1:$K1"
corre --conferir; [ "$RC" = 3 ]; verifica "com a chave trocada, conferir sai 3 (falta recifrar)" $?
[ "$(versoes)" = "v1=1200" ]; verifica "conferir não grava nada" $?
QUEBRA_NO_LOTE=1 corre --recifrar; [ "$RC" = 1 ]; verifica "conexão que cai no meio: sai 1" $?
[ "$(versoes)" = "v1=700 v2=500" ]; verifica "só o lote completo ficou gravado" $?
corre --recifrar; [ "$RC" = 0 ]; verifica "rodar de novo termina o que faltava" $?
[ "$(versoes)" = "v2=1200" ]; verifica "todas as mensagens na v2" $?
[ "$(echo "select count(*) from public.questionnaire_results where totem_enc like 'v2.%' and scores_enc like 'v2.%' and answers_enc like 'v2.%'" | q)" = 1 ]; verifica "as respostas do questionário sobrevivem (gatilho não dispara)" $?
[ "$(echo "select count(*) from public.series_trail_items i join public.series_trail_links l using (house_member_id) where i.analysis_enc like 'v2.%' and l.url_enc like 'v2.%'" | q)" = 1 ]; verifica "a análise e os links da trilha também" $?
ANTES=$(echo "select md5(string_agg(body_enc, '' order by id)) from public.messages" | q)
corre --recifrar; [ "$RC" = 0 ] && [ "$ANTES" = "$(echo "select md5(string_agg(body_enc, '' order by id)) from public.messages" | q)" ]; verifica "repetir não muda nenhum valor" $?
chaves "$K2" 2 ""
corre --conferir; [ "$RC" = 0 ]; verifica "sem a chave antiga, tudo continua legível" $?

echo "== volta: a chave antiga como v3"
chaves "$K1" 3 "v1:$K1,v2:$K2"
corre --recifrar; [ "$RC" = 0 ] && [ "$(versoes)" = "v3=1200" ]; verifica "tudo volta para a chave antiga, na v3" $?

echo "== recusas"
echo "update public.messages set body_enc = 'v1.AAAAAAAAAAAAAAAA.BBBBBBBBBBBBBBBBBBBBBB' where id = (select id from public.messages limit 1)" | q
corre --recifrar; [ "$RC" = 3 ]; verifica "valor ilegível: sai 3" $?
[ "$(versoes)" = "v1=1 v3=1199" ]; verifica "e o valor ilegível não é apagado nem trocado" $?
echo "create table public.nova (id uuid, segredo_enc text)" | q
corre --recifrar; [ "$RC" = 1 ] && printf '%s' "$SAIDA" | grep -q 'nova.segredo_enc'; verifica "coluna cifrada fora do catálogo: recusa e diz qual" $?
corre --conferir; [ "$RC" = 1 ]; verifica "e a conferência também recusa" $?
grep -qF -e "$K1" -e "$K2" "$BASE/chamadas"; [ $? = 1 ]; verifica "nenhuma chave em argumento de processo" $?

echo; echo "$acertos ok, $falhas falha(s)"
[ "$falhas" = 0 ]
