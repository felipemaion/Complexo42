import { expect, test, type Browser, type Page } from "@playwright/test";
import { giveHouse } from "./give-house";
import { uniqueEmail } from "./unique-email";

// Regiões do estado (#528), contra o Supabase local: a coordenação estadual cria uma região e nomeia quem a coordena; o
// próprio e-mail recebe a explicação de que a nacional nomeia; monitor e coordenador regional não abrem a tela. Sem
// Supabase (o CI sem banco): só a proteção da rota. Para rodar com o banco, ver o topo de e2e/coordination-live.spec.ts.
const API = process.env.E2E_LIVE_SUPABASE_URL;
const SERVICE_KEY = process.env.E2E_LIVE_SERVICE_KEY ?? process.env.E2E_LIVE_SERVICE_ROLE_KEY;
const LIVE = Boolean(API && process.env.E2E_LIVE_ANON_KEY && SERVICE_KEY);
const REGIONS = "/coordenacao/regioes";

test("sem sessão, a tela de regiões manda para o login", async ({ page }) => {
  await page.goto(REGIONS);
  await expect(page).toHaveURL(new RegExp(`/entrar\\?next=${encodeURIComponent(REGIONS)}$`));
});

test.describe("regiões com o Supabase local", () => {
  test.skip(!LIVE, "precisa do Supabase local e das chaves locais (ver e2e/coordination-live.spec.ts)");
  test.describe.configure({ mode: "serial" });

  const SAO_PAULO = 3550308;

  const admin = (path: string, init: RequestInit = {}) =>
    fetch(`${API}${path}`, {
      ...init,
      headers: { apikey: SERVICE_KEY!, Authorization: `Bearer ${SERVICE_KEY}`, "Content-Type": "application/json", ...init.headers },
    });

  async function unitId(path: string): Promise<string> {
    const [unit] = await (await admin(`/rest/v1/units?path=eq.${path}&select=id`)).json();
    return unit.id;
  }

  async function openSession(browser: Browser, email: string): Promise<Page> {
    const link = await (await admin("/auth/v1/admin/generate_link", { method: "POST", body: JSON.stringify({ type: "magiclink", email }) })).json();
    const page = await (await browser.newContext()).newPage();
    await page.goto(`/auth/confirmar?token_hash=${link.hashed_token}&type=${link.verification_type}`);
    await page.getByRole("button", { name: "Entrar" }).click();
    await page.waitForURL((url) => !url.pathname.startsWith("/auth/"));
    return page;
  }

  /** Pessoa ativa em São Paulo (entra na unidade do estado), já com o aceite do termo v1. */
  async function activeMember(tag: string, role?: { role: "manager" | "monitor"; unit: string }): Promise<{ email: string; id: string }> {
    const email = uniqueEmail(`regioes.${tag}`);
    const user = await (await admin("/auth/v1/admin/users", { method: "POST", body: JSON.stringify({ email, email_confirm: true }) })).json();
    const profile = await admin("/rest/v1/profiles", {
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
    expect(profile.status).toBe(201);
    await giveHouse(admin, user.id);
    const consent = await admin("/rest/v1/consent_acceptances", {
      method: "POST",
      headers: { Prefer: "return=minimal" },
      body: JSON.stringify({ user_id: user.id, version: "v1" }),
    });
    expect(consent.status).toBe(201);
    if (role) {
      const granted = await admin("/rest/v1/role_assignments", {
        method: "POST",
        headers: { Prefer: "return=minimal" },
        body: JSON.stringify({ profile_id: user.id, role: role.role, unit_id: await unitId(role.unit) }),
      });
      expect(granted.status).toBe(201);
    }
    return { email, id: user.id };
  }

  test("a coordenação estadual cria a região e não nomeia a si mesma", async ({ browser }) => {
    const manager = await activeMember("estadual", { role: "manager", unit: "br.sp" });
    const page = await openSession(browser, manager.email);
    await page.goto(REGIONS);
    const name = `Região de teste ${Date.now()}`;
    await page.getByLabel("Nome da região").fill(name);
    await page.getByRole("button", { name: "Criar região" }).click();
    await expect(page.getByRole("status").filter({ hasText: "Região criada." })).toBeVisible();
    await expect(page.getByRole("heading", { name })).toBeVisible();
    expect(new URL(page.url()).search).not.toContain("%40");

    await page.getByLabel("E-mail de login de quem vai coordenar").fill(manager.email);
    await page.getByRole("button", { name: "Nomear coordenador" }).click();
    await expect(page.getByRole("alert").filter({ hasText: "Você não pode nomear a si mesmo." })).toBeVisible();

    const other = await activeMember("regional-novo");
    await page.getByLabel("E-mail de login de quem vai coordenar").fill(other.email);
    await page.getByRole("button", { name: "Nomear coordenador" }).click();
    await expect(page.getByRole("status").filter({ hasText: "Pedido concluído." })).toBeVisible();
    const region = new URL(page.url()).searchParams.get("regiao");
    const roles = await (await admin(`/rest/v1/role_assignments?profile_id=eq.${other.id}&unit_id=eq.${region}&role=eq.manager&revoked_at=is.null&select=id`)).json();
    expect(roles).toHaveLength(1);
  });

  // O monitor não tem a coordenação (vai ao início); o regional tem, mas sem o atalho de regiões.
  for (const [tag, role, landing] of [
    ["monitor", { role: "monitor", unit: "br.sp" }, /\/inicio$/],
    ["regional", { role: "manager", unit: "br.sp.abc" }, /\/coordenacao$/],
  ] as const) {
    test(`o ${tag} não abre a tela de regiões`, async ({ browser }) => {
      const person = await activeMember(tag, role);
      const page = await openSession(browser, person.email);
      await page.goto(REGIONS);
      await expect(page).toHaveURL(landing);
      if (tag === "regional") await expect(page.getByRole("link", { name: "Regiões do estado" })).toHaveCount(0);
    });
  }
});
