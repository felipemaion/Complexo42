import AxeBuilder from "@axe-core/playwright";
import { expect, test, type Browser, type Page } from "@playwright/test";
import { giveHouse } from "./give-house";
import { uniqueEmail } from "./unique-email";

// Acessibilidade e espaço da tela (#324): WCAG 2.2 AA pelo axe, nos temas claro e escuro do sistema, no
// celular (390 px) e no computador (1440 px), e sem rolagem horizontal. As páginas públicas rodam sempre
// (o CI também); as logadas, com o Supabase local (ver o topo de e2e/navigation-live.spec.ts).
const WCAG_TAGS = ["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa"];
const SCHEMES = ["light", "dark"] as const;
const WIDTHS = [390, 1440];

async function expectAccessible(page: Page, where: string, scope?: string): Promise<void> {
  for (const colorScheme of SCHEMES) {
    await page.emulateMedia({ colorScheme, reducedMotion: "reduce" });
    for (const width of WIDTHS) {
      await page.setViewportSize({ width, height: 900 });
      const label = `${where} (${colorScheme}, ${width}px)`;
      const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
      expect(overflow, `rolagem horizontal em ${label}`).toBeLessThanOrEqual(0);
      // O widget anti-robô (Turnstile, #116) é da Cloudflare, num iframe: fora do nosso alcance.
      const builder = new AxeBuilder({ page }).withTags(WCAG_TAGS).exclude("iframe");
      const { violations } = await (scope ? builder.include(scope) : builder).analyze();
      expect(violations.map((v) => `${v.id}: ${v.nodes.map((n) => n.target.join(" ")).join(", ")}`), label).toEqual([]);
    }
  }
}

for (const path of ["/", "/entrar", "/conta-excluida", "/espera", "/auth/confirmar"]) {
  test(`${path} passa no axe nos dois temas, sem rolagem horizontal`, async ({ page }) => {
    await page.goto(path);
    await expectAccessible(page, path);
  });
}

test.describe("páginas logadas com o Supabase local", () => {
  const API = process.env.E2E_LIVE_SUPABASE_URL;
  const SERVICE_KEY = process.env.E2E_LIVE_SERVICE_KEY ?? process.env.E2E_LIVE_SERVICE_ROLE_KEY;
  test.skip(!API || !process.env.E2E_LIVE_ANON_KEY || !SERVICE_KEY, "precisa do Supabase local e das chaves locais");

  const admin = (path: string, init: RequestInit = {}) =>
    fetch(`${API}${path}`, {
      ...init,
      headers: { apikey: SERVICE_KEY!, Authorization: `Bearer ${SERVICE_KEY}`, "Content-Type": "application/json", ...init.headers },
    });

  /** Gestora da raiz, ativa e com casa (mesmo preparo de e2e/navigation-live.spec.ts); com ou sem o termo aceito. */
  async function signedInManager(browser: Browser, { hasAcceptedTerm, hasHouse = true }: { hasAcceptedTerm: boolean; hasHouse?: boolean }): Promise<Page> {
    const email = uniqueEmail("a11y");
    const user = await (await admin("/auth/v1/admin/users", { method: "POST", body: JSON.stringify({ email, email_confirm: true }) })).json();
    const created = await admin("/rest/v1/profiles", {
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
    expect(created.status).toBe(201);
    if (hasHouse) await giveHouse(admin, user.id);
    if (hasAcceptedTerm) {
      await admin("/rest/v1/consent_acceptances", { method: "POST", headers: { Prefer: "return=minimal" }, body: JSON.stringify({ user_id: user.id, version: "v1" }) });
    }
    const [unit] = await (await admin("/rest/v1/units?parent_id=is.null&select=id")).json();
    await admin("/rest/v1/role_assignments", { method: "POST", headers: { Prefer: "return=minimal" }, body: JSON.stringify({ profile_id: user.id, role: "manager", unit_id: unit.id }) });
    const link = await (await admin("/auth/v1/admin/generate_link", { method: "POST", body: JSON.stringify({ type: "magiclink", email }) })).json();
    const page = await (await browser.newContext()).newPage();
    await page.goto(`/auth/confirmar?token_hash=${link.hashed_token}&type=${link.verification_type}`);
    await page.getByRole("button", { name: "Entrar" }).click();
    await page.waitForURL((url) => !url.pathname.startsWith("/auth/"));
    return page;
  }

  test("o cabeçalho das páginas logadas passa no axe nos dois temas, sem rolagem horizontal", async ({ browser }) => {
    test.setTimeout(120_000);
    const page = await signedInManager(browser, { hasAcceptedTerm: true });
    await page.goto("/coordenacao");
    // Só o cabeçalho, que é o que a base da #324 muda; as páginas entram nos PRs de cada grupo.
    await expectAccessible(page, "cabeçalho", "header");
  });

  test("o termo passa no axe nos dois temas, sem rolagem horizontal", async ({ browser, baseURL }) => {
    test.setTimeout(120_000);
    const page = await signedInManager(browser, { hasAcceptedTerm: false });
    await page.goto("/termo");
    await expect(page).toHaveURL(`${baseURL}/termo`);
    await expectAccessible(page, "/termo");
  });

  test("início e casa passam no axe nos dois temas, sem rolagem horizontal", async ({ browser }) => {
    test.setTimeout(180_000);
    const page = await signedInManager(browser, { hasAcceptedTerm: true });
    for (const path of ["/inicio", "/casa"]) {
      await page.goto(path);
      await expectAccessible(page, path);
    }
  });

  test("o questionário (termo e pergunta respondida) passa no axe nos dois temas, sem rolagem horizontal", async ({ browser }) => {
    test.setTimeout(180_000);
    const page = await signedInManager(browser, { hasAcceptedTerm: true, hasHouse: false });
    await page.goto("/casa");
    await expectAccessible(page, "/casa (termo do questionário)");
    await page.getByRole("button", { name: "Aceito e quero responder" }).click();
    await page.getByTestId("scale--3").click();
    await expect(page.getByTestId("scale--3")).toHaveAttribute("aria-checked", "true");
    await expectAccessible(page, "/casa (pergunta)");
  });

  test("perfil, contato, habilidades, senha e excluir conta passam no axe nos dois temas, sem rolagem horizontal", async ({ browser }) => {
    test.setTimeout(240_000);
    const page = await signedInManager(browser, { hasAcceptedTerm: true });
    for (const path of ["/perfil", "/perfil/contato", "/perfil/habilidades", "/senha", "/excluir-conta"]) {
      await page.goto(path);
      await expectAccessible(page, path);
    }
  });

  test("painel da coordenação, autorizados, bloqueio, espera e habilidades passam no axe nos dois temas, sem rolagem horizontal", async ({ browser }) => {
    test.setTimeout(240_000);
    const page = await signedInManager(browser, { hasAcceptedTerm: true });
    for (const path of ["/coordenacao", "/coordenacao/autorizados", "/coordenacao/bloqueio", "/coordenacao/espera", "/coordenacao/habilidades", "/coordenacao/pessoas", "/coordenacao/equipes"]) {
      await page.goto(path);
      await expect(page).toHaveURL(new RegExp(`${path}$`));
      await expectAccessible(page, path);
    }
  });

  test("telas das casas na coordenação passam no axe nos dois temas, sem rolagem horizontal", async ({ browser }) => {
    test.setTimeout(240_000);
    const page = await signedInManager(browser, { hasAcceptedTerm: true });
    for (const path of ["/coordenacao/casas/resultados", "/coordenacao/casas/analise", "/coordenacao/casas/delegacoes", "/coordenacao/casas/janela"]) {
      await page.goto(path);
      await expect(page).toHaveURL(new RegExp(`${path}$`));
      await expectAccessible(page, path);
    }
  });
});
