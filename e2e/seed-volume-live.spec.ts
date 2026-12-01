import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { expect, test } from "@playwright/test";
import { readConsentVersion } from "../scripts/seed-fake-profiles.mjs";
import { batchRanges, buildBatchSql, buildVolumePerson, catalogSql, cleanSql, type VolumeCatalog } from "../scripts/volume-seed.mjs";

// Seeds em volume (#74) contra um Supabase local de verdade: o SQL do lote (COPY, triggers, checks e o vínculo de equipe)
// roda no banco, e se confere o resultado por SQL. O gerador e a trava têm teste em tests/seed-volume.test.ts; aqui se prova
// o que só o banco mostra. Roda no job "E2E com banco" (E2E_LIVE_DB_CONTAINER). Localmente:
//   E2E_LIVE_DB_CONTAINER=$(docker ps --filter name=supabase_db_ --format '{{.Names}}' | head -n1) npm run test:e2e -- seed-volume-live
// A cifra aqui é de forma (o formato v1.<iv>.<texto> que o check do banco exige): a cifra de verdade, com o contexto de
// cada linha, é provada no vitest. Com `workers: 1` no CI, nada mais roda enquanto o volume está carregado, e ele é limpo.
const DB = process.env.E2E_LIVE_DB_CONTAINER;
test.skip(!DB, "precisa de E2E_LIVE_DB_CONTAINER (o contêiner do banco do Supabase local)");

const COUNT = 2000;
const psql = (args: string[], input?: string) =>
  execFileSync("docker", ["exec", "-i", DB!, "psql", "-X", "-qAt", "-F", "\t", "-U", "postgres", "-d", "postgres", "-v", "ON_ERROR_STOP=1", ...args], {
    encoding: "utf8",
    input,
    maxBuffer: 128 * 1024 * 1024,
  });
const query = (sql: string) => psql(["-c", sql]).trim();
const rows = (sql: string) => query(sql).split("\n").filter(Boolean).map((line) => line.split("\t"));
const volumeAccounts = "select count(*) from auth.users where email like 'vol-%@exemplo.invalid'";

const shapeOnly = (plain: string) => `v1.AAAAAAAAAAAAAAAA.${Buffer.from(plain).toString("base64url").padEnd(22, "A")}`;
const crypto = {
  encrypt: async (plain: string) => shapeOnly(plain),
  blindIndex: async (whatsapp: string) => createHash("sha256").update(`wa:${whatsapp}`).digest("hex"),
};

function readCatalog(): VolumeCatalog {
  const districts: Record<number, number[]> = {};
  for (const [municipality, code] of rows(catalogSql.districts)) (districts[Number(municipality)] ??= []).push(Number(code));
  return {
    municipalities: rows(catalogSql.municipalities).map(([code]) => ({ code: Number(code) })),
    skillIds: rows(catalogSql.skills).map(([id]) => id!),
    houseKeys: rows(catalogSql.houses).map(([key]) => key!),
    teamUnitIds: rows(catalogSql.teams).map(([id]) => id!),
    districts,
  };
}

async function load(catalog: VolumeCatalog) {
  const consentVersion = readConsentVersion(readFileSync(new URL("../config/consent.ts", import.meta.url), "utf8"));
  for (const [from, to] of batchRanges(COUNT, 1000)) {
    const people = Array.from({ length: to - from + 1 }, (_, k) => buildVolumePerson(from + k, catalog, 1));
    psql([], await buildBatchSql(people, { crypto, consentVersion }));
  }
}

const volumeIds = "(select id from auth.users where email like 'vol-%@exemplo.invalid')";
function snapshot() {
  return {
    accounts: query(volumeAccounts),
    profiles: query(`select count(*) from public.profiles where id in ${volumeIds}`),
    contacts: query(`select count(*) from public.profile_contacts where profile_id in ${volumeIds}`),
    consents: query(`select count(*) from public.consent_acceptances where user_id in ${volumeIds}`),
    skills: query(`select count(*) from public.profile_skills where profile_id in ${volumeIds}`),
    houses: query(`select count(*) from public.house_members where profile_id in ${volumeIds}`),
    members: query(`select count(*) from public.unit_members where profile_id in ${volumeIds}`),
  };
}

test.describe.configure({ mode: "serial" });
test.beforeAll(() => void psql(["-c", cleanSql()]));
test.afterAll(() => void psql(["-c", cleanSql()]));

test("carrega 2.000 perfis completos, cada um com 1 a 8 habilidades, casa aceita e uma equipe aberta", async () => {
  test.setTimeout(240_000);
  await load(readCatalog());

  const counts = snapshot();
  expect(counts).toMatchObject({ accounts: String(COUNT), profiles: String(COUNT), contacts: String(COUNT), consents: String(COUNT), houses: String(COUNT) });

  // 1 a 8 habilidades por perfil, e todo perfil tem ao menos uma.
  const [perProfile] = rows(
    `select count(*), min(c), max(c) from (select profile_id, count(*) as c from public.profile_skills where profile_id in ${volumeIds} group by profile_id) as t`,
  );
  expect(perProfile!.map(Number)).toEqual([COUNT, expect.any(Number), expect.any(Number)]);
  expect(Number(perProfile![1])).toBeGreaterThanOrEqual(1);
  expect(Number(perProfile![2])).toBeLessThanOrEqual(8);

  // Uma casa aceita, vigente e com a trava que o gatilho preenche.
  expect(query(`select count(*) from public.house_members where profile_id in ${volumeIds} and accepted_at is not null and left_at is null and locked_until is not null`)).toBe(String(COUNT));

  // O vínculo de estado que a ativação abre foi fechado e o de equipe ficou: um só vínculo aberto por perfil, e é de equipe.
  expect(
    query(`select count(*) from public.unit_members as m join public.units as u on u.id = m.unit_id join public.unit_types as t on t.id = u.type_id where m.left_at is null and t.key = 'team' and m.profile_id in ${volumeIds}`),
  ).toBe(String(COUNT));
  expect(query(`select count(*) from public.unit_members where left_at is null and profile_id in ${volumeIds}`)).toBe(String(COUNT));

  // Município da RMSP e distrito na capital, que tem mais de um.
  expect(query(`select count(*) from public.profiles where id in ${volumeIds} and state_code = 'SP'`)).toBe(String(COUNT));
  expect(Number(query(`select count(*) from public.profiles where id in ${volumeIds} and municipality_code = 3550308 and district_code is not null`))).toBeGreaterThan(0);
  expect(query(`select count(*) from public.profiles where id in ${volumeIds} and municipality_code = 3550308 and district_code is null`)).toBe("0");
});

test("rodar de novo não duplica nada", async () => {
  test.setTimeout(240_000);
  const before = snapshot();
  await load(readCatalog());
  expect(snapshot()).toEqual(before);
});

test("--clean apaga só o volume e deixa zero", async () => {
  psql(["-c", cleanSql()]);
  expect(snapshot()).toEqual({ accounts: "0", profiles: "0", contacts: "0", consents: "0", skills: "0", houses: "0", members: "0" });
});
