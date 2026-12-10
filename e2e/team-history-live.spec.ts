import { createCipheriv, randomBytes } from "node:crypto";
import AxeBuilder from "@axe-core/playwright";
import { expect, test, type Browser, type Page } from "@playwright/test";
import { giveHouse } from "./give-house";
import { uniqueEmail } from "./unique-email";

// Histórico de equipes (#69), contra um Supabase local: a pessoa passa da equipe A (SP) para a equipe M (MG). A nacional vê
// as duas, o motivo e o porta-voz; quem coordena a equipe ANTIGA vê a dela e a atual como "Outra equipe"; quem coordena a
// ATUAL vê o contrário. Membro e porta-voz: 404 na tela e recusa do banco. Como rodar: ver teams-admin-live.spec.ts.
const API = process.env.E2E_LIVE_SUPABASE_URL;
const ANON = process.env.E2E_LIVE_ANON_KEY;
const SERVICE = process.env.E2E_LIVE_SERVICE_ROLE_KEY;
test.skip(!API || !SERVICE, "precisa do Supabase local e da chave service_role");

const SAO_PAULO = 3550308;
const PARENT_PATH = "br.sp.abc";
const WCAG_TAGS = ["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa"];

/** O formato do ADR 0003 §3, com a mesma chave de teste do app (playwright.config.ts). */
function encryptName(name: string, rowId: string): string {
  const iv = randomBytes(12);
  const cipher = createCipheriv("aes-256-gcm", Buffer.from(process.env.E2E_FIELD_ENCRYPTION_KEY!, "base64"), iv);
  cipher.setAAD(Buffer.from(`profiles.display_name_enc.${rowId}`));
  const body = Buffer.concat([cipher.update(name, "utf8"), cipher.final(), cipher.getAuthTag()]);
  return `v1.${iv.toString("base64url")}.${body.toString("base64url")}`;
}

const admin = (path: string, init: RequestInit = {}) =>
  fetch(`${API}${path}`, {
    ...init,
    headers: { apikey: SERVICE!, Authorization: `Bearer ${SERVICE}`, "Content-Type": "application/json", ...init.headers },
  });

async function unitId(path: string): Promise<string> {
  const [unit] = await (await admin(`/rest/v1/units?path=eq.${path}&select=id`)).json();
  return unit.id;
}

async function createPerson(tag: string, inUnit?: string, name?: string): Promise<{ id: string; email: string; password: string }> {
  const email = uniqueEmail(`historico.${tag}`);
  const password = `Historico-${tag}-${Date.now()}-teste-longa`;
  const user = await (await admin("/auth/v1/admin/users", { method: "POST", body: JSON.stringify({ email, password, email_confirm: true }) })).json();
  const res = await admin("/rest/v1/profiles", {
    method: "POST",
    headers: { Prefer: "return=minimal" },
    body: JSON.stringify({
      id: user.id,
      // Sem `name`, um valor que não decifra (a tela mostra "Nome indisponível").
      display_name_enc: name ? encryptName(name, user.id) : "v1.AAAAAAAAAAAAAAAA.BBBBBBBBBBBBBBBBBBBBBB",
      municipality_code: SAO_PAULO,
      consent_version: "v1",
      access_status: "active",
      status: "active",
    }),
  });
  expect(res.status).toBe(201);
  await giveHouse(admin, user.id);
  await admin("/rest/v1/consent_acceptances", { method: "POST", headers: { Prefer: "return=minimal" }, body: JSON.stringify({ user_id: user.id, version: "v1" }) });
  if (inUnit) {
    await admin(`/rest/v1/unit_members?profile_id=eq.${user.id}&left_at=is.null`, { method: "PATCH", body: JSON.stringify({ left_at: new Date().toISOString() }) });
    const placed = await admin("/rest/v1/unit_members", { method: "POST", headers: { Prefer: "return=minimal" }, body: JSON.stringify({ unit_id: await unitId(inUnit), profile_id: user.id }) });
    expect(placed.status).toBe(201);
  }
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

async function signIn(page: Page, email: string): Promise<void> {
  const link = await (await admin("/auth/v1/admin/generate_link", { method: "POST", body: JSON.stringify({ type: "magiclink", email }) })).json();
  await page.goto(`/auth/confirmar?token_hash=${link.hashed_token ?? link.properties?.hashed_token}&type=email`);
  await page.getByRole("button", { name: "Entrar" }).click();
  await expect(page).toHaveURL(/\/(inicio|casa)$/);
}

async function expectAccessible(page: Page, where: string): Promise<void> {
  for (const colorScheme of ["light", "dark"] as const) {
    await page.emulateMedia({ colorScheme, reducedMotion: "reduce" });
    for (const width of [390, 1440]) {
      await page.setViewportSize({ width, height: 900 });
      const label = `${where} (${colorScheme}, ${width}px)`;
      const overflow = await page.evaluate(() => {
        const width = document.documentElement.clientWidth;
        const wide = [...document.body.querySelectorAll("*")]
          .filter((el) => el.getBoundingClientRect().right > width + 0.5)
          .slice(0, 5)
          .map((el) => `${el.tagName.toLowerCase()}.${String(el.className).slice(0, 60)} (${Math.round(el.getBoundingClientRect().right)})`);
        return { extra: document.documentElement.scrollWidth - width, wide };
      });
      expect(overflow.extra, `rolagem horizontal em ${label}: ${overflow.wide.join(" | ")}`).toBeLessThanOrEqual(0);
      const { violations } = await new AxeBuilder({ page }).withTags(WCAG_TAGS).exclude("iframe").analyze();
      expect(violations.map((v) => `${v.id}: ${v.nodes.map((n) => n.target.join(" ")).join(", ")}`), label).toEqual([]);
    }
  }
}


type Person = { id: string; email: string; password: string };

/** Chama uma função do banco com a sessão da própria pessoa (sem service_role). */
async function rpcAs(person: Person, name: string, args: Record<string, unknown>): Promise<Response> {
  const login = await fetch(`${API}/auth/v1/token?grant_type=password`, {
    method: "POST",
    headers: { apikey: ANON!, "Content-Type": "application/json" },
    body: JSON.stringify({ email: person.email, password: person.password }),
  });
  const { access_token } = (await login.json()) as { access_token: string };
  return fetch(`${API}/rest/v1/rpc/${name}`, { method: "POST", headers: { apikey: ANON!, Authorization: `Bearer ${access_token}`, "Content-Type": "application/json" }, body: JSON.stringify(args) });
}

async function session(browser: Browser, person: Person): Promise<Page> {
  const page = await (await browser.newContext()).newPage();
  await signIn(page, person.email);
  return page;
}


async function grant(personId: string, role: string, unitIdValue: string): Promise<void> {
  const res = await admin("/rest/v1/role_assignments", { method: "POST", headers: { Prefer: "return=minimal" }, body: JSON.stringify({ profile_id: personId, role, unit_id: unitIdValue }) });
  expect(res.status).toBe(201);
}

const periods = (page: Page) => page.getByTestId("history-period");

test("histórico: cada coordenação vê o próprio recorte; fora do escopo é \"Outra equipe\"; membro e porta-voz são recusados", async ({ browser }) => {
  test.setTimeout(240_000);
  const stamp = Date.now();
  const root = await createPerson("raiz");
  await makeManager(root.id, "br");
  const created = async (parent: string, name: string): Promise<string> => {
    const res = await rpcAs(root, "create_team", { p_parent: await unitId(parent), p_name: `${name} ${stamp}` });
    expect(res.ok).toBe(true);
    return (await res.json()) as string;
  };
  const teamA = await created(PARENT_PATH, "Equipe Antiga");
  const teamM = await created("br.sp.zona_leste", "Equipe Atual");
  const monA = await createPerson("mon-a", PARENT_PATH);
  await grant(monA.id, "monitor", teamA);
  const zlMgr = await createPerson("zl-mgr", "br.sp.zona_leste");
  await makeManager(zlMgr.id, "br.sp.zona_leste");
  const spk = await createPerson("porta-voz", PARENT_PATH, "Porta Voz Teste");
  await grant(spk.id, "spokesperson", teamA);
  const member = await createPerson("membro", PARENT_PATH);
  const p = await createPerson("pessoa", PARENT_PATH, "Pessoa Historico");
  expect((await rpcAs(root, "add_team_members", { p_team: teamA, p_profiles: [p.id, member.id] })).ok).toBe(true);
  expect((await rpcAs(root, "add_team_members", { p_team: teamM, p_profiles: [p.id] })).ok).toBe(true);
  const url = `/coordenacao/pessoas/${p.id}/historico`;

  // A nacional: o histórico inteiro (unidade do estado, região, equipe A, equipe M), com motivo e porta-voz.
  const nat = await session(browser, root);
  await nat.goto(url);
  const natOld = periods(nat).filter({ hasText: `Equipe Antiga ${stamp}` });
  await expect(natOld).toContainText("foi para outra unidade");
  await expect(natOld).toContainText("Porta Voz Teste");
  await expect(periods(nat).filter({ hasText: `Equipe Atual ${stamp}` })).toHaveCount(1);
  await expect(periods(nat).and(nat.locator('[data-in-scope="false"]'))).toHaveCount(0);
  await expectAccessible(nat, "histórico de equipes");
  const total = await periods(nat).count();

  // Quem coordena a equipe ANTIGA vê só a dela; o resto, inclusive para onde a pessoa foi, é "Outra equipe".
  const old = await session(browser, monA);
  await old.goto(url);
  await expect(periods(old)).toHaveCount(total);
  await expect(periods(old).and(old.locator('[data-in-scope="true"]'))).toHaveCount(1);
  await expect(periods(old).and(old.locator('[data-in-scope="true"]'))).toContainText(`Equipe Antiga ${stamp}`);
  await expect(periods(old).and(old.locator('[data-in-scope="false"]')).first()).toContainText("Outra equipe");
  // Fora do escopo, só o dia (sem hora): o instante exato ligaria pessoas movidas juntas.
  await expect(periods(old).and(old.locator('[data-in-scope="false"]')).first()).toContainText(/De \d{2}\/\d{2}\/\d{4} a /);
  expect(await periods(old).and(old.locator('[data-in-scope="false"]')).first().textContent()).not.toMatch(/\d{2}:\d{2}/);
  expect(await old.content()).not.toContain(`Equipe Atual ${stamp}`);

  // Quem coordena a ATUAL vê só a dela: nem de onde a pessoa veio, nem o porta-voz de lá.
  const current = await session(browser, zlMgr);
  await current.goto(url);
  await expect(periods(current)).toHaveCount(total);
  await expect(periods(current).and(current.locator('[data-in-scope="true"]'))).toHaveCount(1);
  await expect(periods(current).and(current.locator('[data-in-scope="true"]'))).toContainText(`Equipe Atual ${stamp}`);
  const html = await current.content();
  expect(html).not.toContain(`Equipe Antiga ${stamp}`);
  expect(html).not.toContain("Porta Voz Teste");

  // Recusas: membro e porta-voz (404 na tela e 403 no banco); id que não é uuid, 404 sem ir ao banco.
  for (const who of [member, spk]) {
    const page = await session(browser, who);
    expect((await page.goto(url))?.status()).toBe(404);
    expect((await rpcAs(who, "person_history", { p_person: p.id })).status).toBe(403);
  }
  expect((await nat.goto("/coordenacao/pessoas/nao-e-uuid/historico"))?.status()).toBe(404);
});
