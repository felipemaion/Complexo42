// Tempo da busca de pessoas por nome e por e-mail (#420) no banco LOCAL com os perfis do `db:seed-volume`, pelo mesmo
// código do app (API do Supabase + decifrar e filtrar no servidor). Cria um gestor fictício a cada execução.
//   API_URL=... ANON_KEY=... SERVICE_ROLE_KEY=... DB_URL=... node --conditions=react-server --experimental-strip-types \
//     --import ./scripts/ts-resolve.mjs --env-file=.env.local scripts/people-search-benchmark.mjs
import { spawnSync } from "node:child_process";
import { createClient } from "@supabase/supabase-js";

const { API_URL, ANON_KEY, SERVICE_ROLE_KEY, DB_URL } = process.env;
if (!/^http:\/\/(127\.0\.0\.1|localhost)[:/]/.test(API_URL ?? "") || !/@(127\.0\.0\.1|localhost):/.test(DB_URL ?? "")) throw new Error("só no Supabase local");

const { decryptField } = await import("../src/server/crypto/index.ts");
const { searchPeopleByName, findPersonByEmail } = await import("../src/modules/skills/server/people-lookup.ts");

const sql = (text) => {
  const run = spawnSync("psql", ["-X", "-q", "-v", "ON_ERROR_STOP=1", "-At", DB_URL, "-c", text], { encoding: "utf8" });
  if (run.status !== 0) throw new Error(run.stderr);
  return run.stdout.trim();
};

/** Um gestor fictício de `path`, com o necessário para ser membro ativo. */
async function manager(path) {
  const admin = createClient(API_URL, SERVICE_ROLE_KEY, { auth: { persistSession: false } });
  const email = `bench.${path.replace(".", "-")}.${Date.now()}@exemplo.invalid`;
  const password = `Bench-${crypto.randomUUID()}`;
  const { data, error } = await admin.auth.admin.createUser({ email, password, email_confirm: true });
  if (error) throw error;
  const id = data.user.id;
  sql(`insert into public.profiles (id, display_name_enc, municipality_code, consent_version, access_status, status, profile_completed_at)
         values ('${id}', 'v1.AAAAAAAAAAAAAAAA.BBBBBBBBBBBBBBBBBBBBBB', 3550308, 'v1', 'active', 'active', now());
       insert into public.consent_acceptances (user_id, version) values ('${id}', app.current_consent_version()) on conflict do nothing;
       insert into public.house_members (profile_id, house_key, join_method, accepted_at)
         select '${id}', key, 'self', now() from public.houses where active limit 1;
       insert into public.role_assignments (profile_id, role, unit_id) select '${id}', 'manager', u.id from public.units as u where u.path = '${path}'::extensions.ltree;`);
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
  console.log(`${label}: mediana ${times[2]} ms, pior ${times[4]} ms (5 execuções; encontradas: ${last.total})`);
}

console.log(`perfis ativos no banco: ${sql("select count(*) from public.profiles where status = 'active' and access_status = 'active'")}`);
for (const path of ["br", "br.sp"]) {
  const client = await manager(path);
  await time(`${path} nome comum`, () => searchPeopleByName(client, { term: "an", skillIds: [], mode: "all" }, decryptField));
  await time(`${path} nome sem resultado`, () => searchPeopleByName(client, { term: "zzzzqqq", skillIds: [], mode: "all" }, decryptField));
  await time(`${path} e-mail exato`, () => findPersonByEmail(client, "vol-123@exemplo.invalid", decryptField));
}
