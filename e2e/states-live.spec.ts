import { expect, test, type Browser, type Page } from "@playwright/test";
import { giveHouse } from "./give-house";
import { uniqueEmail } from "./unique-email";
import { TERM_VERSION } from "./term-version";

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
      // S5: a limpeza que falha não passa em silêncio (deixaria a nacional de teste ativa na raiz).
      const response = await admin(`/rest/v1/role_assignments?profile_id=eq.${profile}&revoked_at=is.null`, {
        method: "PATCH",
        body: JSON.stringify({ revoked_at: new Date().toISOString() }),
      });
      expect(response.ok).toBe(true);
    }
  });

  /** Capturas para o PR e o relatório (desktop e celular), como no e2e/skills-ux-live.spec.ts. */
  async function capture(page: Page, name: string): Promise<void> {
    const path = test.info().outputPath(`${name}.png`);
    await page.screenshot({ path, fullPage: true });
    await test.info().attach(name, { path, contentType: "image/png" });
  }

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
      body: JSON.stringify({ user_id: user.id, version: TERM_VERSION }),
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
    // S2: o painel vem antes da lista no DOM; escolher pela lista leva o foco a ele e anuncia a escolha.
    await expect(page.getByRole("heading", { name: "Acre", level: 2 })).toBeFocused();
    await expect(page.locator("[aria-live='polite']").filter({ hasText: "Estado escolhido: Acre" })).toHaveCount(1);

    // O próprio e-mail: a explicação, sem chamar o banco.
    const email = page.getByLabel("Nomear pelo e-mail da pessoa");
    const button = page.getByRole("button", { name: "Nomear", exact: true });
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
    // Escolher pela lista o estado que já está aberto também devolve o foco ao painel.
    await email.focus();
    await acre.click();
    await expect(page.getByRole("heading", { name: "Acre", level: 2 })).toBeFocused();
    // S4: quem mora em SP e coordena o Acre aparece com a etiqueta (a UF vem da linha do perfil que a RLS já mostra).
    await expect(page.getByText("Mora em outro estado (SP)")).toBeVisible();

    // S1: Retirar só pergunta, na própria linha, quem perde o papel e em qual estado; Cancelar não retira nada.
    const remove = page.getByRole("button", { name: /^Retirar .+ da coordenação de Acre$/ });
    await expect(remove).toBeVisible();
    await remove.click();
    const question = page.getByRole("alert").filter({ hasText: "deixa de coordenar Acre" });
    await expect(question).toBeVisible();
    // Abrir a confirmação limpa o "Pedido concluído" do nomear: os dois avisos não aparecem juntos.
    await expect(page.getByRole("status").filter({ hasText: "Pedido concluído" })).toHaveCount(0);
    await capture(page, "estados-confirmar-desktop");
    await page.setViewportSize({ width: 390, height: 844 });
    const widths = await page.evaluate(() => ({ scroll: document.documentElement.scrollWidth, client: document.documentElement.clientWidth }));
    expect(widths.scroll).toBeLessThanOrEqual(widths.client);
    await expect(page.getByText("Toque no mapa ou escolha na lista.")).toBeVisible();
    await capture(page, "estados-confirmar-celular");
    await page.getByRole("button", { name: "Cancelar" }).click();
    await expect(question).toHaveCount(0);
    await expect(remove).toBeFocused();
    await remove.click();
    await page.getByRole("button", { name: "Confirmar retirada" }).click();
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
    // A coordenação de quem tem um papel só leva direto à tela dele (#540, PR 5).
    await expect(page).toHaveURL(/\/coordenacao\/estadual\/sp$/);
  });
});
