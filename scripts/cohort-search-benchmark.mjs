// Tempo da busca por turma (#519) no banco LOCAL com os perfis do `db:seed-volume`, pelo mesmo código do app (API do
// Supabase + índice cego no servidor). Marca TODOS os fictícios com um ano confirmado (um em cada cinco com dois) e cria
// um gestor nacional fictício.
//   API_URL=... ANON_KEY=... SERVICE_ROLE_KEY=... DB_URL=... node --conditions=react-server --experimental-transform-types \
//     --import ./scripts/ts-resolve.mjs --env-file=.env.local scripts/cohort-search-benchmark.mjs
import { spawnSync } from "node:child_process";
import { createClient } from "@supabase/supabase-js";

const { API_URL, ANON_KEY, SERVICE_ROLE_KEY, DB_URL } = process.env;
if (!/^http:\/\/(127\.0\.0\.1|localhost)[:/]/.test(API_URL ?? "") || !/@(127\.0\.0\.1|localhost):/.test(DB_URL ?? "")) throw new Error("só no Supabase local");

const { academyYearBlindIndex, academyYearIndexer, decryptField } = await import("../src/server/crypto/index.ts");
const { academyCohortMembers } = await import("../src/modules/academy/server/academy.ts");
const { searchPeople } = await import("../src/modules/skills/server/search.ts");
const { searchPeopleByName } = await import("../src/modules/skills/server/people-lookup.ts");

const sql = (input) => {
  const run = spawnSync("psql", ["-X", "-q", "-v", "ON_ERROR_STOP=1", "-At", DB_URL], { input, encoding: "utf8", maxBuffer: 1 << 28 });
  if (run.status !== 0) throw new Error(run.stderr);
  return run.stdout.trim();
};

const years = [2020, 2021, 2022, 2023, 2024, 2025, 2026, 2027];
const people = sql("select p.id from public.profiles as p join auth.users as u on u.id = p.id where u.email like 'vol-%@exemplo.invalid' order by p.id").split("\n").filter(Boolean);
const lines = [];
for (const [n, id] of people.entries()) {
  const mine = n % 5 === 0 ? [years[n % 8], years[(n + 3) % 8]] : [years[n % 8]];
  for (const year of mine) lines.push(`${id}\t${await academyYearBlindIndex(id, year)}\tv1.AAAAAAAAAAAAAAAA.BBBBBBBBBBBBBBBBBBBBBB\tapproved\t2026-01-01T00:00:00Z`);
}
sql(`delete from public.profile_academy_years;
copy public.profile_academy_years (profile_id, year_hmac, year_enc, state, decided_at) from stdin;
${lines.join("\n")}
\\.
analyze public.profile_academy_years;
`);
console.log(`pessoas: ${people.length}; anos confirmados: ${lines.length}`);

/** Um gestor nacional fictício, com o necessário para ser membro ativo. */
async function manager() {
  const admin = createClient(API_URL, SERVICE_ROLE_KEY, { auth: { persistSession: false } });
  const email = `bench.turma.${Date.now()}@exemplo.invalid`;
  const password = `Bench-${crypto.randomUUID()}`;
  const { data, error } = await admin.auth.admin.createUser({ email, password, email_confirm: true });
  if (error) throw error;
  const id = data.user.id;
  sql(`insert into public.profiles (id, display_name_enc, municipality_code, consent_version, access_status, status, profile_completed_at)
         values ('${id}', 'v1.AAAAAAAAAAAAAAAA.BBBBBBBBBBBBBBBBBBBBBB', 3550308, 'v1', 'active', 'active', now());
       insert into public.consent_acceptances (user_id, version) values ('${id}', app.current_consent_version()) on conflict do nothing;
       insert into public.house_members (profile_id, house_key, join_method, accepted_at)
         select '${id}', key, 'self', now() from public.houses where active limit 1;
       insert into public.role_assignments (profile_id, role, unit_id) select '${id}', 'manager', u.id from public.units as u where u.path = 'br'::extensions.ltree;`);
  const client = createClient(API_URL, ANON_KEY, { auth: { persistSession: false } });
  const signed = await client.auth.signInWithPassword({ email, password });
  if (signed.error) throw signed.error;
  return client;
}

async function time(label, run) {
  const times = [];
  let last;
  for (let i = 0; i < 5; i++) {
    const start = performance.now();
    last = await run();
    times.push(Math.round(performance.now() - start));
    if (!last.ok) throw new Error(`${label}: ${last.error}`);
  }
  times.sort((a, b) => a - b);
  console.log(`${label}: mediana ${times[2]} ms, pior ${times[4]} ms (${last.total ?? last.ids?.length ?? last.people?.length})`);
}

const client = await manager();
const deps = { yearIndexer: academyYearIndexer };
for (const [label, wanted] of [["todas as turmas", "all"], ["7 de 8 turmas", years.slice(0, 7)], ["uma turma", [2021]]]) {
  const narrow = async (kind = "skills") => academyCohortMembers(client, kind, wanted, deps);
  await time(`${label}: só achar quem é`, narrow);
  await time(`${label}: busca só pela turma`, async () => {
    const members = await narrow();
    return members.ok ? searchPeople(client, { skillIds: [], mode: "all", cohortIds: members.ids }, decryptField) : members;
  });
  await time(`${label}: busca por nome + turma`, async () => {
    const members = await narrow("name");
    return members.ok ? searchPeopleByName(client, { term: "an", skillIds: [], mode: "all", cohortIds: members.ids }, decryptField) : members;
  });
}
await time("referência: busca por nome sem turma", () => searchPeopleByName(client, { term: "an", skillIds: [], mode: "all" }, decryptField));
