import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { expect, test } from "@playwright/test";

// Os scripts não vão para a imagem do app (`.dockerignore`), e o build da imagem confere os tipos desta pasta: por isso o
// import é dinâmico (caminho em variável) e os tipos abaixo são só os que o spec usa.
type Catalog = { municipalities: { code: number }[]; skillIds: string[]; houseKeys: string[]; teamUnitIds: string[]; districts: Record<number, number[]> };
type Crypto = { encrypt(plain: string, context: unknown): Promise<string>; blindIndex(whatsapp: string): Promise<string> };
type VolumeLib = {
  batchRanges(count: number, size?: number): [number, number][];
  buildBatchSql(people: unknown[], options: { crypto: Crypto; consentVersion: string }): Promise<string>;
  buildVolumePerson(index: number, catalog: Catalog, seed: number): unknown;
  catalogSql: Record<"municipalities" | "skills" | "houses" | "teams" | "districts", string>;
  cleanSql(): string;
};
const volumeScript = "../scripts/volume-seed.mjs";
const loadVolume = () => import(volumeScript) as Promise<VolumeLib>;

// Seeds em volume (#74) contra um Supabase local de verdade: o SQL do lote (COPY, triggers, checks e o vínculo de equipe)
// roda no banco, e se confere o resultado por SQL. O gerador e a trava têm teste em tests/seed-volume.test.ts; aqui se prova
// o que só o banco mostra. Roda no job "E2E com banco" (E2E_LIVE_DB_CONTAINER). Localmente:
//   E2E_LIVE_DB_CONTAINER=$(docker ps --filter name=supabase_db_ --format '{{.Names}}' | head -n1) npm run test:e2e -- seed-volume-live --no-deps
// A cifra aqui é de forma (o formato v1.<iv>.<texto> que o check do banco exige): a cifra de verdade, com o contexto de
// cada linha, é provada no vitest. É o projeto `volume` do playwright.config.ts: nada mais roda enquanto o volume está carregado (#467), e ele é limpo.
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

async function readCatalog(): Promise<Catalog> {
  const { catalogSql } = await loadVolume();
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

async function load(catalog: Catalog) {
  const { batchRanges, buildBatchSql, buildVolumePerson } = await loadVolume();
  const consentVersion = /\bversion:\s*"([A-Za-z0-9._-]{1,32})"/.exec(readFileSync(new URL("../config/consent.ts", import.meta.url), "utf8"))?.[1];
  if (!consentVersion) throw new Error("não achei a versão do termo em config/consent.ts");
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
test.beforeAll(async () => void psql(["-c", (await loadVolume()).cleanSql()]));
test.afterAll(async () => void psql(["-c", (await loadVolume()).cleanSql()]));

test("carrega 2.000 perfis completos, cada um com 1 a 8 habilidades, casa aceita e uma equipe aberta", async () => {
  test.setTimeout(240_000);
  await load(await readCatalog());

  const counts = snapshot();
  expect(counts).toMatchObject({ accounts: String(COUNT), profiles: String(COUNT), contacts: String(COUNT), consents: String(COUNT), houses: String(COUNT) });

  // 1 a 8 habilidades por perfil, e todo perfil tem ao menos uma.
  const [perProfile] = rows(
    `select count(*), min(c), max(c) from (select profile_id, count(*) as c from public.profile_skills where profile_id in ${volumeIds} group by profile_id) as t`,
  );
  expect(perProfile!.map(Number)).toEqual([COUNT, expect.any(Number), expect.any(Number)]);
  expect(Number(perProfile![1])).toBeGreaterThanOrEqual(1);
  expect(Number(perProfile![2])).toBeLessThanOrEqual(8);

  // Uma casa aceita e vigente (a trava de troca, `house_members_lock`, deixou de existir com a janela de transferência).
  expect(query(`select count(*) from public.house_members where profile_id in ${volumeIds} and accepted_at is not null and left_at is null`)).toBe(String(COUNT));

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
  await load(await readCatalog());
  expect(snapshot()).toEqual(before);
});

// A linha de base de desempenho (#411) roda inteira sobre o volume, como authenticated nos quatro papéis, sem erro em nenhuma
// consulta, e desfaz tudo: nem papel, nem fila de espera, nem resultado do questionário ficam no banco.
test("a linha de base de desempenho mede as consultas nos quatro papéis e não deixa rastro", async () => {
  test.setTimeout(300_000);
  const before = snapshot();
  const extra = () => ({
    roles: query(`select count(*) from public.role_assignments where profile_id in ${volumeIds}`),
    waitlisted: query(`select count(*) from public.profiles where id in ${volumeIds} and access_status <> 'active'`),
    results: query(`select count(*) from public.questionnaire_results where profile_id in ${volumeIds}`),
    cases: query(`select count(*) from public.house_analysis_requests where profile_id in ${volumeIds}`),
  });
  const extraBefore = extra();
  const script = readFileSync(new URL("../scripts/perf-baseline.sql", import.meta.url), "utf8");
  const out = psql(["-v", "rodadas=1", "-v", "banco_de_teste=1", "-f", "-"], script);

  const roles = ["membro", "gestor estadual br.sp", "gestor regional br.sp.abc", "gestor nacional"];
  const measured = out.split("\n").map((line) => line.split("\t")).filter((cols) => cols.length === 6 && roles.includes(cols[1]!));
  expect(measured).toHaveLength(18 * roles.length);
  expect(measured.filter((cols) => cols[5]!.startsWith("erro:"))).toEqual([]);
  for (const cols of measured) expect(Number(cols[2])).toBeGreaterThanOrEqual(0);

  expect(snapshot()).toEqual(before);
  expect(extra()).toEqual(extraBefore);
});

test("--clean apaga só o volume e deixa zero", async () => {
  psql(["-c", (await loadVolume()).cleanSql()]);
  expect(snapshot()).toEqual({ accounts: "0", profiles: "0", contacts: "0", consents: "0", skills: "0", houses: "0", members: "0" });
});
