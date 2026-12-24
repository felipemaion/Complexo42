import { expect, test } from "@playwright/test";
import { coordinationScopes } from "../src/modules/navigation/domain/coordination-scopes";
import { assignmentsSelect, grantsSelect, parseScopeRows } from "../src/modules/navigation/server/scope-query";
import { giveHouse } from "./give-house";
import { uniqueEmail } from "./unique-email";
import { TERM_VERSION } from "./term-version";

// Escopos da coordenação (#540) contra o PostgREST real: as mesmas consultas do servidor (embed de
// `units` e `unit_types`), com o JWT da própria pessoa, passam pelo mesmo formato e viram as telas
// esperadas. Sem Supabase (o CI sem banco) o teste pula. Para rodar (stack local de pé):
//   E2E_LIVE_SUPABASE_URL=<API_URL> E2E_LIVE_ANON_KEY=<ANON_KEY> \
//   E2E_LIVE_SERVICE_KEY=<SERVICE_ROLE_KEY do `supabase status`> npm run test:e2e -- e2e/coordination-scopes-live.spec.ts
// A chave de serviço do stack LOCAL fica só neste processo de teste (R6).
const API = process.env.E2E_LIVE_SUPABASE_URL;
const ANON_KEY = process.env.E2E_LIVE_ANON_KEY;
const SERVICE_KEY = process.env.E2E_LIVE_SERVICE_KEY ?? process.env.E2E_LIVE_SERVICE_ROLE_KEY;
const LIVE = Boolean(API && ANON_KEY && SERVICE_KEY);
const SAO_PAULO = 3550308;

const admin = (path: string, init: RequestInit = {}) =>
  fetch(`${API}${path}`, {
    ...init,
    headers: { apikey: SERVICE_KEY!, Authorization: `Bearer ${SERVICE_KEY}`, "Content-Type": "application/json", ...init.headers },
  });

async function insert<T>(table: string, row: Record<string, unknown>): Promise<T> {
  const res = await admin(`/rest/v1/${table}`, { method: "POST", headers: { Prefer: "return=representation" }, body: JSON.stringify(row) });
  expect(res.status, `${table}: ${await res.clone().text()}`).toBe(201);
  const [created] = (await res.json()) as T[];
  return created!;
}

async function unitAt(path: string): Promise<string> {
  const [unit] = (await (await admin(`/rest/v1/units?path=eq.${path}&select=id`)).json()) as { id: string }[];
  return unit!.id;
}

/** Pessoa ativa, com casa e termo, e a senha para entrar como ela. */
async function activePerson(): Promise<{ id: string; email: string; password: string }> {
  const email = uniqueEmail("escopos");
  const password = `Escopos-${Date.now()}-teste-longa`;
  const user = (await (await admin("/auth/v1/admin/users", { method: "POST", body: JSON.stringify({ email, password, email_confirm: true }) })).json()) as { id: string };
  await insert("profiles", {
    id: user.id,
    display_name_enc: "v1.AAAAAAAAAAAAAAAA.BBBBBBBBBBBBBBBBBBBBBB",
    municipality_code: SAO_PAULO,
    consent_version: "v1",
    access_status: "active",
    status: "active",
  });
  await giveHouse(admin, user.id);
  await insert("consent_acceptances", { user_id: user.id, version: TERM_VERSION });
  return { id: user.id, email, password };
}

async function userToken(person: { email: string; password: string }): Promise<string> {
  const login = await fetch(`${API}/auth/v1/token?grant_type=password`, {
    method: "POST",
    headers: { apikey: ANON_KEY!, "Content-Type": "application/json" },
    body: JSON.stringify({ email: person.email, password: person.password }),
  });
  expect(login.ok).toBe(true);
  return ((await login.json()) as { access_token: string }).access_token;
}

/** O que o teste cria e o afterAll apaga, para o banco local compartilhado não acumular regiões de teste. */
const created: { personIds: string[]; unitIds: string[] } = { personIds: [], unitIds: [] };

test.describe("escopos da coordenação com o Supabase local", () => {
  test.skip(!LIVE, "precisa do Supabase local e das chaves locais (ver o topo do arquivo)");

  // A delegação e os papéis primeiro: as unidades têm FK `on delete restrict` a partir deles.
  test.afterAll(async () => {
    if (!LIVE) return;
    const people = created.personIds.join(",");
    const units = created.unitIds.join(",");
    if (people) {
      expect((await admin(`/rest/v1/questionnaire_data_grants?grantee_id=in.(${people})`, { method: "DELETE" })).ok).toBe(true);
      expect((await admin(`/rest/v1/role_assignments?profile_id=in.(${people})`, { method: "DELETE" })).ok).toBe(true);
    }
    if (units) expect((await admin(`/rest/v1/units?id=in.(${units})`, { method: "DELETE" })).ok).toBe(true);
  });

  test("as consultas do servidor, com o JWT da pessoa, viram as telas esperadas; região arquivada fica fora", async () => {
    const person = await activePerson();
    created.personIds.push(person.id);
    const [regionType] = (await (await admin("/rest/v1/unit_types?key=eq.region&select=id")).json()) as { id: string }[];
    const sp = await unitAt("br.sp");
    const suffix = Date.now().toString(36);
    const region = await insert<{ id: string }>("units", { type_id: regionType!.id, parent_id: sp, slug: `escopos_${suffix}`, name: `Região Escopos ${suffix}`, path: "x" });
    const archived = await insert<{ id: string }>("units", { type_id: regionType!.id, parent_id: sp, slug: `arquivada_${suffix}`, name: `Região Arquivada ${suffix}`, path: "x" });
    created.unitIds.push(region.id, archived.id);
    const stateRole = await insert<{ id: string }>("role_assignments", { profile_id: person.id, role: "manager", unit_id: sp });
    await insert("role_assignments", { profile_id: person.id, role: "monitor", unit_id: region.id });
    await insert("role_assignments", { profile_id: person.id, role: "manager", unit_id: archived.id });
    await insert("role_assignments", { profile_id: person.id, role: "house_coordinator", unit_id: await unitAt("br"), house_key: "esparta" });
    await insert("questionnaire_data_grants", { grantee_id: person.id, unit_id: sp, role_assignment_id: stateRole.id });
    const archive = await admin(`/rest/v1/units?id=eq.${archived.id}`, { method: "PATCH", body: JSON.stringify({ status: "archived" }) });
    expect(archive.ok).toBe(true);

    const token = await userToken(person);
    const asPerson = (path: string) => fetch(`${API}/rest/v1/${path}`, { headers: { apikey: ANON_KEY!, Authorization: `Bearer ${token}` } });
    const assignments = await asPerson(`role_assignments?select=${encodeURIComponent(assignmentsSelect)}&profile_id=eq.${person.id}&revoked_at=is.null`);
    const grants = await asPerson(`questionnaire_data_grants?select=${encodeURIComponent(grantsSelect)}&grantee_id=eq.${person.id}&revoked_at=is.null`);
    expect(assignments.ok, await assignments.clone().text()).toBe(true);
    expect(grants.ok, await grants.clone().text()).toBe(true);

    const rows = parseScopeRows(await assignments.json(), await grants.json());
    expect(rows).not.toBeNull();
    // Os rótulos da config não importam aqui (o config puxa código do servidor): o alvo é o embed.
    const labels = { national: "n", state: "e {unit}", region: "r {unit}", monitoring: "m {unit}", house: "c {house}", houseInUnit: "c {house} {unit}" };
    const scopes = coordinationScopes({ ...rows!, labels, houseName: (key) => key });
    expect(scopes.map((scope) => [scope.kind, scope.unitId, scope.hasQuestionnaireDelegation])).toEqual([
      ["state", sp, true],
      ["monitoring", region.id, false],
      ["house", await unitAt("br"), false],
    ]);
    expect(scopes[0]!.href).toBe("/coordenacao/estadual/sp");
  });

  test("coordenador de casa da região: monitoria da região pelo banco; equipe só na região (#582)", async () => {
    const person = await activePerson();
    created.personIds.push(person.id);
    const [regionType] = (await (await admin("/rest/v1/unit_types?key=eq.region&select=id")).json()) as { id: string }[];
    const sp = await unitAt("br.sp");
    const suffix = Date.now().toString(36);
    const region = await insert<{ id: string }>("units", { type_id: regionType!.id, parent_id: sp, slug: `casa_${suffix}`, name: `Região Casa ${suffix}`, path: "x" });
    const other = await insert<{ id: string }>("units", { type_id: regionType!.id, parent_id: sp, slug: `outra_${suffix}`, name: `Região Outra ${suffix}`, path: "x" });
    created.unitIds.push(region.id, other.id);
    await insert("role_assignments", { profile_id: person.id, role: "house_coordinator", unit_id: region.id, house_key: "esparta" });

    const token = await userToken(person);
    const headers = { apikey: ANON_KEY!, Authorization: `Bearer ${token}`, "Content-Type": "application/json" };
    const assignments = await fetch(`${API}/rest/v1/role_assignments?select=${encodeURIComponent(assignmentsSelect)}&profile_id=eq.${person.id}&revoked_at=is.null`, { headers });
    const rows = parseScopeRows(await assignments.json(), []);
    const labels = { national: "n", state: "e {unit}", region: "r {unit}", monitoring: "m {unit}", house: "c {house}", houseInUnit: "c {house} {unit}" };
    expect(coordinationScopes({ ...rows!, labels, houseName: (key) => key }).map((scope) => [scope.kind, scope.unitId])).toEqual([
      ["monitoring", region.id],
      ["house", region.id],
    ]);

    const createTeam = (parent: string, name: string) =>
      fetch(`${API}/rest/v1/rpc/create_team`, { method: "POST", headers, body: JSON.stringify({ p_parent: parent, p_name: name }) });
    const inside = await createTeam(region.id, `Equipe ${suffix}`);
    expect(inside.ok, await inside.clone().text()).toBe(true);
    const team = (await inside.json()) as string;
    expect((await createTeam(other.id, `Fora ${suffix}`)).ok).toBe(false);
    expect((await createTeam(sp, `Estadual ${suffix}`)).ok).toBe(false);
    const map = await fetch(`${API}/rest/v1/rpc/member_map`, { method: "POST", headers, body: JSON.stringify({ p_map: "rmsp" }) });
    expect(map.ok, await map.clone().text()).toBe(true);
    // A equipe antes da região (FK do pai).
    expect((await admin(`/rest/v1/units?id=eq.${team}`, { method: "DELETE" })).ok).toBe(true);
  });
});
