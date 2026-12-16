import { execFileSync, spawnSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { expect, test } from "@playwright/test";

// `npm run db:seed-profiles` (#8) de ponta a ponta contra o Supabase local: o comando do package.json roda de verdade, com a
// chave `service_role` de `supabase status`. Sem isto, uma migration que tire um privilégio dela só aparece na máquina de
// alguém. Roda no job "E2E com banco", no projeto `volume` (depois do resto da suíte), e apaga as contas no fim. Localmente:
//   E2E_LIVE_DB_CONTAINER=$(docker ps --filter name=supabase_db_ --format '{{.Names}}' | head -n1) npm run test:e2e -- seed-profiles-live --no-deps
const DB = process.env.E2E_LIVE_DB_CONTAINER;
test.skip(!DB, "precisa de E2E_LIVE_DB_CONTAINER (o contêiner do banco do Supabase local)");

const query = (sql: string) =>
  execFileSync("docker", ["exec", "-i", DB!, "psql", "-X", "-qAt", "-U", "postgres", "-d", "postgres", "-v", "ON_ERROR_STOP=1", "-c", sql], { encoding: "utf8" }).trim();
const accounts = "(select id from auth.users where email like 'perfil-ficticio-%@example.com')";

function seed() {
  const scripts = (JSON.parse(readFileSync("package.json", "utf8")) as { scripts: Record<string, string> }).scripts;
  // O mesmo comando do npm, sem o `--env-file`: no CI não há .env.local, e as chaves de teste vêm do ambiente.
  const [command, ...args] = scripts["db:seed-profiles"]!.split(" ").filter((part) => !part.startsWith("--env-file"));
  expect(command).toBe("node");
  return spawnSync(process.execPath, args, {
    encoding: "utf8",
    env: {
      ...process.env,
      NODE_ENV: "development",
      FIELD_ENCRYPTION_KEY: process.env.E2E_FIELD_ENCRYPTION_KEY,
      BLIND_INDEX_KEY: process.env.E2E_BLIND_INDEX_KEY,
    },
  });
}

// As contas caem em cascata nos perfis: o resto da suíte não vê os fictícios deste spec.
const clean = () => void query("delete from auth.users where email like 'perfil-ficticio-%@example.com'");
test.beforeAll(clean);
test.afterAll(clean);

test("o seed cria os 50 perfis completos e rodar de novo não duplica", () => {
  test.setTimeout(240_000);
  for (let round = 0; round < 2; round++) {
    const run = seed();
    expect(run.stderr).not.toMatch(/^seed-profiles:/m);
    expect(run.status).toBe(0);
    expect(query(`select count(*) from public.profiles where id in ${accounts}`)).toBe("50");
    expect(query(`select count(*) from public.profile_contacts where profile_id in ${accounts}`)).toBe("50");
    expect(query(`select count(distinct profile_id) from public.profile_skills where profile_id in ${accounts}`)).toBe("50");
  }
});
