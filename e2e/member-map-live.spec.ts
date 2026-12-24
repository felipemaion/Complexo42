import AxeBuilder from "@axe-core/playwright";
import { expect, test, type Browser, type Page } from "@playwright/test";
import { giveHouse } from "./give-house";
import { uniqueEmail } from "./unique-email";
import { TERM_VERSION } from "./term-version";

// Mapa dos membros (#24), contra um Supabase local: a coordenação vê os dois mapas, só com faixas; o membro sem papel
// recebe 404 e recusa do banco; ninguém lê a tabela da contagem direto; o gestor de MG vê a RMSP inteira como "< 5".
// Como rodar: ver teams-admin-live.spec.ts.
const API = process.env.E2E_LIVE_SUPABASE_URL;
const ANON = process.env.E2E_LIVE_ANON_KEY;
const SERVICE = process.env.E2E_LIVE_SERVICE_ROLE_KEY;
test.skip(!API || !SERVICE, "precisa do Supabase local e da chave service_role");

const SAO_PAULO = 3550308;
const BANDS = ["< 5", "5–9", "10–19", "20–49", "50–99", "100–199", "200+"];
const WCAG_TAGS = ["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa"];

const admin = (path: string, init: RequestInit = {}) =>
  fetch(`${API}${path}`, {
    ...init,
    headers: { apikey: SERVICE!, Authorization: `Bearer ${SERVICE}`, "Content-Type": "application/json", ...init.headers },
  });

async function unitId(path: string): Promise<string> {
  const [unit] = await (await admin(`/rest/v1/units?path=eq.${path}&select=id`)).json();
  return unit.id;
}

type Person = { id: string; email: string; password: string };

async function createPerson(tag: string, inUnit: string): Promise<Person> {
  const email = uniqueEmail(`mapa.${tag}`);
  const password = `Mapa-${tag}-${Date.now()}-teste-longa`;
  const user = await (await admin("/auth/v1/admin/users", { method: "POST", body: JSON.stringify({ email, password, email_confirm: true }) })).json();
  const res = await admin("/rest/v1/profiles", {
    method: "POST",
    headers: { Prefer: "return=minimal" },
    body: JSON.stringify({
      id: user.id,
      display_name_enc: "v1.AAAAAAAAAAAAAAAA.BBBBBBBBBBBBBBBBBBBBBB",
      municipality_code: SAO_PAULO,
      consent_version: "v1",
      access_status: "active",
      status: "active",
    }),
  });
  expect(res.status).toBe(201);
  await giveHouse(admin, user.id);
  await admin("/rest/v1/consent_acceptances", { method: "POST", headers: { Prefer: "return=minimal" }, body: JSON.stringify({ user_id: user.id, version: TERM_VERSION }) });
  await admin(`/rest/v1/unit_members?profile_id=eq.${user.id}&left_at=is.null`, { method: "PATCH", body: JSON.stringify({ left_at: new Date().toISOString() }) });
  const placed = await admin("/rest/v1/unit_members", { method: "POST", headers: { Prefer: "return=minimal" }, body: JSON.stringify({ unit_id: await unitId(inUnit), profile_id: user.id }) });
  expect(placed.status).toBe(201);
  return { id: user.id, email, password };
}

async function makeManager(personId: string, path: string): Promise<void> {
  const res = await admin("/rest/v1/role_assignments", {
    method: "POST",
    headers: { Prefer: "return=minimal" },
    body: JSON.stringify({ profile_id: personId, role: "manager", unit_id: await unitId(path) }),
  });
  expect(res.status).toBe(201);
}

async function tokenOf(person: Person): Promise<string> {
  const login = await fetch(`${API}/auth/v1/token?grant_type=password`, {
    method: "POST",
    headers: { apikey: ANON!, "Content-Type": "application/json" },
    body: JSON.stringify({ email: person.email, password: person.password }),
  });
  return ((await login.json()) as { access_token: string }).access_token;
}

const asPerson = async (person: Person, path: string, init: RequestInit = {}) =>
  fetch(`${API}${path}`, { ...init, headers: { apikey: ANON!, Authorization: `Bearer ${await tokenOf(person)}`, "Content-Type": "application/json" } });

async function session(browser: Browser, person: Person): Promise<Page> {
  const page = await (await browser.newContext()).newPage();
  const link = await (await admin("/auth/v1/admin/generate_link", { method: "POST", body: JSON.stringify({ type: "magiclink", email: person.email }) })).json();
  await page.goto(`/auth/confirmar?token_hash=${link.hashed_token ?? link.properties?.hashed_token}&type=email`);
  await page.getByRole("button", { name: "Entrar" }).click();
  await expect(page).toHaveURL(/\/(inicio|casa)$/);
  return page;
}

async function expectAccessible(page: Page, where: string): Promise<void> {
  await page.emulateMedia({ colorScheme: "dark", reducedMotion: "reduce" });
  for (const width of [390, 1440]) {
    await page.setViewportSize({ width, height: 900 });
    const label = `${where} (${width}px)`;
    const extra = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
    expect(extra, `rolagem horizontal em ${label}`).toBeLessThanOrEqual(0);
    const { violations } = await new AxeBuilder({ page }).withTags(WCAG_TAGS).exclude("iframe").analyze();
    expect(violations.map((v) => `${v.id}: ${v.nodes.map((n) => n.target.join(" ")).join(", ")}`), label).toEqual([]);
  }
}

/** As faixas da lista de um mapa (a mesma informação do desenho, em texto). */
async function bandsOf(page: Page, map: "rmsp" | "sp"): Promise<string[]> {
  const figure = page.getByTestId(`map-${map}`);
  await figure.locator("summary").click();
  return figure.getByTestId("map-row").locator("td:nth-child(2)").allTextContents();
}

test("a coordenação vê os dois mapas só com faixas; o membro e a leitura direta são recusados", async ({ browser }) => {
  test.setTimeout(240_000);
  const root = await createPerson("raiz", "br.sp");
  await makeManager(root.id, "br");
  const mg = await createPerson("mg", "br.mg");
  await makeManager(mg.id, "br.mg");
  const member = await createPerson("membro", "br.sp");

  const manager = await session(browser, root);
  await manager.goto("/coordenacao");
  await manager.getByRole("link", { name: "Mapa dos membros" }).click();
  await expect(manager).toHaveURL(/\/coordenacao\/mapa$/);
  await expect(manager.getByTestId("map-legend").getByRole("listitem")).toHaveText(BANDS);
  await expect(manager.getByTestId("map-rmsp").locator("svg path")).toHaveCount(39);
  await expect(manager.getByTestId("map-sp").locator("svg path")).toHaveCount(96);
  // Contorno visível em toda área, com ou sem gente: traço da cor de borda de campo (3:1 sobre o fundo) e de 1 px na
  // tela, não 1 unidade do desenho encolhida a 0,35 px (relatório de UX 2026-12-16, A11).
  const outline = await manager
    .getByTestId("map-sp")
    .locator("svg path")
    .first()
    .evaluate((path) => {
      const style = getComputedStyle(path);
      const probe = document.createElement("span");
      probe.style.color = "var(--c-field)";
      document.body.append(probe);
      const field = getComputedStyle(probe).color;
      probe.remove();
      return { stroke: style.stroke, field, effect: style.vectorEffect };
    });
  expect(outline.stroke).toBe(outline.field);
  expect(outline.effect).toBe("non-scaling-stroke");
  const rmsp = await bandsOf(manager, "rmsp");
  const sp = await bandsOf(manager, "sp");
  expect(rmsp).toHaveLength(39);
  expect(sp).toHaveLength(96);
  // Só faixas: nenhum número exato chega à tela.
  for (const band of [...rmsp, ...sp]) expect(BANDS).toContain(band);
  await expect(manager.getByText("Fonte dos mapas: IBGE")).toBeVisible();
  await expectAccessible(manager, "mapa dos membros");

  // O gestor de MG vê a RMSP inteira como "< 5": nada dela está no escopo dele.
  const mgPage = await session(browser, mg);
  await mgPage.goto("/coordenacao/mapa");
  expect(new Set(await bandsOf(mgPage, "rmsp"))).toEqual(new Set(["< 5"]));

  // Membro sem papel: 404 na tela e recusa do banco.
  const plain = await session(browser, member);
  expect((await plain.goto("/coordenacao/mapa"))?.status()).toBe(404);
  expect((await asPerson(member, "/rest/v1/rpc/member_map", { method: "POST", body: JSON.stringify({ p_map: "rmsp" }) })).status).toBe(403);

  // A tabela da contagem não se lê direto, nem pela coordenação nacional.
  for (const who of [member, root]) {
    const direct = await asPerson(who, "/rest/v1/member_map_counts?select=*");
    expect(direct.status, "select direto em member_map_counts").not.toBe(200);
  }
  // Só por POST: um GET deixaria a chamada em cache e em log de URL, e a função o recusa.
  expect((await asPerson(root, "/rest/v1/rpc/member_map?p_map=rmsp")).status, "GET no member_map").toBe(403);
  // E a chamada direta da coordenação só traz código e faixa.
  const rows = (await (await asPerson(root, "/rest/v1/rpc/member_map", { method: "POST", body: JSON.stringify({ p_map: "sp" }) })).json()) as Record<string, unknown>[];
  expect(rows).toHaveLength(96);
  for (const row of rows) expect(Object.keys(row).sort()).toEqual(["area_code", "band"]);
});
