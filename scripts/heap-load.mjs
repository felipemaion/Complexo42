#!/usr/bin/env node
// Carga do heap-check (#500): `node scripts/heap-load.mjs <url> <conexões> <total>` faz `total` GETs na URL com até
// `conexões` ao mesmo tempo, com o cookie lido de COOKIE_FILE (nunca na linha de comando, que aparece no `ps`). Sem
// dependência: o fetch do Node basta, e nada a instalar sem lockfile. Escreve uma linha com a contagem por status.
import { readFileSync } from "node:fs";

const [url, conexoes = "25", total = "500"] = process.argv.slice(2);
const file = process.env.COOKIE_FILE;
if (!url || !file) {
  console.error("uso: COOKIE_FILE=<arquivo> node scripts/heap-load.mjs <url> [conexões] [total]");
  process.exit(2);
}
const cookie = readFileSync(file, "utf8").trim();
const limit = Number(total);
let started = 0;
const status = new Map();

async function worker() {
  while (started < limit) {
    started++;
    const code = await fetch(url, { headers: { cookie }, redirect: "manual" })
      .then(async (res) => (await res.arrayBuffer(), res.status))
      .catch(() => 0);
    status.set(code, (status.get(code) ?? 0) + 1);
  }
}

await Promise.all(Array.from({ length: Number(conexoes) }, worker));
console.log(JSON.stringify(Object.fromEntries(status)));
