#!/usr/bin/env node
// `npm run db:seed-volume -- --count 2000|50000|500000 --sim-local` (issue #74): carrega perfis 100% fictícios no banco
// LOCAL do Supabase para medir desempenho (busca por habilidade, #23; `scripts/skill-search-benchmark.sql`).
// `npm run db:seed-volume -- --clean --sim-local` apaga só as contas deste seed (`vol-N@exemplo.invalid`).
//
// Nunca em servidor: recusa NODE_ENV=production, endereço que não seja 127.0.0.1/localhost, porta que não seja a do
// banco do Supabase local (a de `supabase/config.toml`), falta de `--sim-local` e banco que já tenha conta que não seja
// fictícia (a demo e os bancos com gente de verdade ficam de fora). Nome e WhatsApp saem cifrados pelo mesmo código do
// app (src/server/crypto, R13) com a chave de TESTE do `.env.local`. Pré-requisitos: `npm run setup`, o Supabase local
// de pé com as migrations (`npm run db:start`); sem `psql` no host, usa o do contêiner do banco. Rode via npm, que passa as opções do Node.
// Pode rodar de novo à vontade: as inserções ignoram o que já existe.
import { spawnSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { pathToFileURL } from "node:url";
import { readConsentVersion } from "./seed-fake-profiles.mjs";
import {
  activitiesSql,
  assertLocalTarget,
  batchRanges,
  buildBatchSql,
  buildVolumePerson,
  catalogSql,
  cleanSql,
  nonFictionalAccountsSql,
  parseVolumeArgs,
  psqlInContainer,
  readCohortYears,
  readDbPort,
  teamWorkSql,
} from "./volume-seed.mjs";

const config = readFileSync(new URL("../supabase/config.toml", import.meta.url), "utf8");

// Sem `psql` no host, roda o do contêiner do banco.
function psql(db, { sql, input }) {
  const flags = ["-X", "-q", "-v", "ON_ERROR_STOP=1", "-At", "-F", "\t"];
  if (sql !== undefined) flags.push("-c", sql);
  const options = { encoding: "utf8", input, maxBuffer: 256 * 1024 * 1024 };
  let run = spawnSync("psql", [...flags, db], options);
  if (run.error?.code === "ENOENT") run = spawnSync("docker", [...psqlInContainer(config, db), ...flags], options);
  if (run.error) throw new Error("não consegui rodar o `psql`, nem no host nem no contêiner do banco (o Docker está de pé?).");
  if (run.status !== 0) throw new Error(`psql falhou: ${(run.stderr || "").split("\n").find(Boolean) ?? "sem mensagem"}`);
  return run.stdout.split("\n").filter(Boolean);
}

const rows = (db, sql) => psql(db, { sql }).map((line) => line.split("\t"));

function readCatalog(db) {
  // Os fictícios ficam na Região Metropolitana de São Paulo (a base tem o Brasil inteiro); a equipe é de SP.
  const municipalities = rows(db, catalogSql.municipalities).map(([code]) => ({ code: Number(code) }));
  const skillIds = rows(db, catalogSql.skills).map(([id]) => id);
  const houseKeys = rows(db, catalogSql.houses).map(([key]) => key);
  const teamUnitIds = rows(db, catalogSql.teams).map(([id]) => id);
  const districts = {};
  for (const [municipality, code] of rows(db, catalogSql.districts)) (districts[Number(municipality)] ??= []).push(Number(code));
  if (municipalities.length === 0) throw new Error("não há municípios da RMSP no banco; rode `npm run db:reset`.");
  if (skillIds.length < 8) throw new Error("o catálogo de habilidades está vazio ou pequeno; rode `npm run db:reset`.");
  const academyYears = readCohortYears(readFileSync(new URL("../config/instance.ts", import.meta.url), "utf8"));
  return { municipalities, skillIds, houseKeys, teamUnitIds, districts, academyYears };
}

async function main() {
  const args = parseVolumeArgs(process.argv.slice(2));
  assertLocalTarget({ dbUrl: args.db, localPort: readDbPort(config), simLocal: args.simLocal, nodeEnv: process.env.NODE_ENV });

  const strangers = Number(rows(args.db, nonFictionalAccountsSql())[0]?.[0]);
  if (strangers !== 0) {
    throw new Error(`recusado: o banco tem contas que não são fictícias (demo ou dados de verdade; contagem: ${strangers}). Use um banco só de teste.`);
  }

  if (args.clean) {
    psql(args.db, { sql: cleanSql() });
    console.log("seed-volume: contas vol-*@exemplo.invalid apagadas.");
    return;
  }

  // Importado aqui (e não no topo) para o erro de chave faltando sair com a mensagem do app.
  const { encryptField, whatsappBlindIndex, academyYearBlindIndex } = await import("../src/server/crypto/index.ts");
  const crypto = { encrypt: encryptField, blindIndex: whatsappBlindIndex, academyYearIndex: academyYearBlindIndex };
  const consentVersion = readConsentVersion(readFileSync(new URL("../config/consent.ts", import.meta.url), "utf8"));
  const catalog = readCatalog(args.db);

  const started = Date.now();
  for (const [from, to] of batchRanges(args.count)) {
    const people = Array.from({ length: to - from + 1 }, (_, k) => buildVolumePerson(from + k, catalog, args.seed));
    psql(args.db, { input: await buildBatchSql(people, { crypto, consentVersion }) });
    console.log(`seed-volume: ${to}/${args.count} (${Math.round((Date.now() - started) / 1000)} s)`);
  }
  psql(args.db, { input: teamWorkSql() });
  psql(args.db, { input: activitiesSql() });
  console.log(`seed-volume: missões e tarefas das equipes (${Math.round((Date.now() - started) / 1000)} s)`);
  psql(args.db, {
    sql: "analyze public.profiles; analyze public.profile_skills; analyze public.profile_contacts; analyze public.profile_academy_years; analyze public.team_missions; analyze public.team_tasks; analyze public.activities; analyze public.activity_responses; analyze public.team_task_events;",
  });
  console.log(`seed-volume: ${args.count} perfis fictícios prontos (vol-1 ... vol-${args.count}@exemplo.invalid).`);
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? "").href) {
  main().catch((error) => {
    console.error(`seed-volume: ${error.message}`);
    process.exit(1);
  });
}
