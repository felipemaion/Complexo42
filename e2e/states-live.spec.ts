import { expect, test, type Browser, type Page } from "@playwright/test";
import { giveHouse } from "./give-house";
import { uniqueEmail } from "./unique-email";

// Coordenação estadual pelo mapa do Brasil (#541), contra o Supabase local: a nacional escolhe um estado, nomeia quem
// o coordena e retira; quem não é nacional volta à coordenação. Sem Supabase (o CI sem banco): só a proteção da rota.
// Para rodar com o banco, ver o topo de e2e/coordination-live.spec.ts. O afterAll revoga os papéis criados aqui.
const API = process.env.E2E_LIVE_SUPABASE_URL;
const SERVICE_KEY = process.env.E2E_LIVE_SERVICE_KEY ?? process.env.E2E_LIVE_SERVICE_ROLE_KEY;
const LIVE = Boolean(API && process.env.E2E_LIVE_ANON_KEY && SERVICE_KEY);
const STATES = "/coordenacao/estados";

test("sem sessão, a tela dos estados manda para o login", async ({ page }) => {
  await page.goto(STATES);
  await expect(page).toHaveURL(new RegExp(`/entrar\\?next=${encodeURIComponent(STATES)}$`));
});

test.describe("coordenação estadual com o Supabase local", () => {
  test.skip(!LIVE, "precisa do Supabase local e das chaves locais (ver e2e/coordination-live.spec.ts)");
  test.describe.configure({ mode: "serial" });

  const created: string[] = [];

  const admin = (path: string, init: RequestInit = {}) =>
    fetch(`${API}${path}`, {
      ...init,
      headers: { apikey: SERVICE_KEY!, Authorization: `Bearer ${SERVICE_KEY}`, "Content-Type": "application/json", ...init.headers },
    });

  test.afterAll(async () => {
    // Os papéis dados pelo teste (pela tela ou pelo admin) saem revogados: o mapa não acumula coordenações de teste.
    for (const profile of created) {
      await admin(`/rest/v1/role_assignments?profile_id=eq.${profile}&revoked_at=is.null`, {
        method: "PATCH",
        body: JSON.stringify({ revoked_at: new Date().toISOString() }),
      });
    }
  });

  async function openSession(browser: Browser, email: string): Promise<Page> {
    const link = await (await admin("/auth/v1/admin/generate_link", { method: "POST", body: JSON.stringify({ type: "magiclink", email }) })).json();
    const page = await (await browser.newContext()).newPage();
    await page.goto(`/auth/confirmar?token_hash=${link.hashed_token}&type=${link.verification_type}`);
    await page.getByRole("button", { name: "Entrar" }).click();
    await page.waitForURL((url) => !url.pathname.startsWith("/auth/"));
    return page;
  }

  /** Pessoa ativa em São Paulo, já com o aceite do termo v1; com `managerOf`, gestora dessa unidade. */
  async function activeMember(tag: string, managerOf?: string): Promise<{ email: string; id: string }> {
    const email = uniqueEmail(`estados.${tag}`);
    const user = await (await admin("/auth/v1/admin/users", { method: "POST", body: JSON.stringify({ email, email_confirm: true }) })).json();
    created.push(user.id);
    const profile = await admin("/rest/v1/profiles", {
      method: "POST",
      headers: { Prefer: "return=minimal" },
      body: JSON.stringify({
        id: user.id,
        display_name_enc: "v1.AAAAAAAAAAAAAAAA.BBBBBBBBBBBBBBBBBBBBBB",
        municipality_code: 3550308,
        consent_version: "v1",
        access_status: "active",
        status: "active",
      }),
    });
    expect(profile.status).toBe(201);
    await giveHouse(admin, user.id);
    const consent = await admin("/rest/v1/consent_acceptances", {
      method: "POST",
      headers: { Prefer: "return=minimal" },
      body: JSON.stringify({ user_id: user.id, version: "v1" }),
    });
    expect(consent.status).toBe(201);
    if (managerOf) {
      const [unit] = await (await admin(`/rest/v1/units?path=eq.${managerOf}&select=id`)).json();
      const granted = await admin("/rest/v1/role_assignments", {
        method: "POST",
        headers: { Prefer: "return=minimal" },
        body: JSON.stringify({ profile_id: user.id, role: "manager", unit_id: unit.id }),
      });
      expect(granted.status).toBe(201);
    }
    return { email, id: user.id };
  }

  test("a nacional nomeia a coordenação do Acre pelo mapa e retira", async ({ browser }) => {
    const national = await activeMember("nacional", "br");
    const target = await activeMember("acre");
    const page = await openSession(browser, national.email);
    await page.goto(STATES);
    await expect(page.getByRole("heading", { name: "Escolha um estado" })).toBeVisible();
    // O mapa vem pronto do servidor: os 27 estados, cada um com a sigla.
    await expect(page.locator("svg[data-map='brazil'] path[data-code]")).toHaveCount(27);

    const acre = page.getByRole("button", { name: /^Acre/ });
    await acre.click();
    await expect(acre).toHaveAttribute("aria-pressed", "true");
    await expect(page.getByRole("heading", { name: "Acre", level: 2 })).toBeVisible();

    // O próprio e-mail: a explicação, sem chamar o banco.
    const email = page.getByLabel("Nomear pelo e-mail da pessoa");
    const button = page.getByRole("button", { name: "Nomear coordenação estadual" });
    await email.fill(national.email);
    await button.click();
    await expect(page.getByRole("alert").filter({ hasText: "Você não pode nomear a si mesmo" })).toBeVisible();

    await email.fill(target.email);
    await button.click();
    await expect(page.getByRole("status").filter({ hasText: "Pedido concluído" })).toBeVisible();
    const [assignment] = await (
      await admin(`/rest/v1/role_assignments?profile_id=eq.${target.id}&revoked_at=is.null&select=id,role`)
    ).json();
    expect(assignment.role).toBe("manager");

    // O clique no mapa escolhe o mesmo estado que a lista.
    await page.locator("svg[data-map='brazil'] path[data-code='AC']").click({ force: true });
    const remove = page.locator(`form:has(input[value="${assignment.id}"]) button`);
    await expect(remove).toBeVisible();
    await remove.click();
    await expect(page).toHaveURL(`${STATES}?uf=AC&retirado=1`);
    await expect(page.getByRole("status").filter({ hasText: "Coordenação retirada." })).toBeVisible();
    await expect(page.getByRole("heading", { name: "Acre", level: 2 })).toBeVisible();
    await expect(remove).toHaveCount(0);
    const active = await (await admin(`/rest/v1/role_assignments?profile_id=eq.${target.id}&revoked_at=is.null&select=id`)).json();
    expect(active).toEqual([]);
  });

  test("quem não é da coordenação nacional volta à coordenação", async ({ browser }) => {
    const state = await activeMember("estadual", "br.sp");
    const page = await openSession(browser, state.email);
    await page.goto(STATES);
    await expect(page).toHaveURL(/\/coordenacao$/);
  });
});
