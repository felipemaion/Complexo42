import AxeBuilder from "@axe-core/playwright";
import { expect, test, type Browser, type Page } from "@playwright/test";
import { giveHouse } from "./give-house";
import { uniqueEmail } from "./unique-email";
import { TERM_VERSION } from "./term-version";

// Acessibilidade e espaço da tela (#324): WCAG 2.2 AA pelo axe, no tema escuro (o único, #540), no
// celular (390 px) e no computador (1440 px), e sem rolagem horizontal. As páginas públicas rodam sempre
// (o CI também); as logadas, com o Supabase local (ver o topo de e2e/navigation-live.spec.ts).
const WCAG_TAGS = ["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa"];
const WIDTHS = [390, 1440];

async function expectAccessible(page: Page, where: string, scope?: string): Promise<void> {
  await page.emulateMedia({ colorScheme: "dark", reducedMotion: "reduce" });
  for (const width of WIDTHS) {
    await page.setViewportSize({ width, height: 900 });
    const label = `${where} (${width}px)`;
    const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
    expect(overflow, `rolagem horizontal em ${label}`).toBeLessThanOrEqual(0);
    // O widget anti-robô (Turnstile, #116) é da Cloudflare, num iframe: fora do nosso alcance.
    const builder = new AxeBuilder({ page }).withTags(WCAG_TAGS).exclude("iframe");
    const { violations } = await (scope ? builder.include(scope) : builder).analyze();
    expect(violations.map((v) => `${v.id}: ${v.nodes.map((n) => n.target.join(" ")).join(", ")}`), label).toEqual([]);
  }
}

for (const path of ["/", "/entrar", "/privacidade", "/conta-excluida", "/espera", "/auth/confirmar"]) {
  test(`${path} passa no axe, sem rolagem horizontal`, async ({ page }) => {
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
      await admin("/rest/v1/consent_acceptances", { method: "POST", headers: { Prefer: "return=minimal" }, body: JSON.stringify({ user_id: user.id, version: TERM_VERSION }) });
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

  test("o cabeçalho das páginas logadas passa no axe, sem rolagem horizontal", async ({ browser }) => {
    test.setTimeout(120_000);
    const page = await signedInManager(browser, { hasAcceptedTerm: true });
    await page.goto("/coordenacao");
    // Só o cabeçalho, que é o que a base da #324 muda; as páginas entram nos PRs de cada grupo.
    await expectAccessible(page, "cabeçalho", "header");
  });

  // Sem sessão o middleware leva ao login (nega por padrão); logado, o endereço que não existe dá o 404 do app.
  test("endereço que não existe: 404 em português, no tema, e passa no axe (#540)", async ({ browser }) => {
    test.setTimeout(120_000);
    const page = await signedInManager(browser, { hasAcceptedTerm: true });
    const response = await page.goto("/pagina-que-nao-existe");
    expect(response?.status()).toBe(404);
    await expect(page.getByRole("heading", { level: 1 })).toHaveText("Página não encontrada");
    await expect(page.getByText("Esta página não existe.", { exact: true })).toBeVisible();
    // Sem o cabeçalho logado, o logo diz em que site a pessoa está (revisão do #579).
    await expect(page.getByTestId("app-logo")).toBeVisible();
    await expectAccessible(page, "404");
  });

  test("o termo passa no axe, sem rolagem horizontal", async ({ browser, baseURL }) => {
    test.setTimeout(120_000);
    const page = await signedInManager(browser, { hasAcceptedTerm: false });
    await page.goto("/termo");
    await expect(page).toHaveURL(`${baseURL}/termo`);
    await expectAccessible(page, "/termo");
  });

  test("início, casa, medalhas, participação e troca de equipe passam no axe, sem rolagem horizontal", async ({ browser }) => {
    test.setTimeout(240_000);
    const page = await signedInManager(browser, { hasAcceptedTerm: true });
    for (const path of ["/inicio", "/casa", "/medalhas", "/pontos", "/participacao", "/tarefas/troca-de-equipe"]) {
      await page.goto(path);
      await expectAccessible(page, path);
    }
  });

  test("o questionário (termo e pergunta respondida) passa no axe, sem rolagem horizontal", async ({ browser }) => {
    test.setTimeout(180_000);
    const page = await signedInManager(browser, { hasAcceptedTerm: true, hasHouse: false });
    await page.goto("/casa");
    await expectAccessible(page, "/casa (termo do questionário)");
    await page.getByRole("button", { name: "Aceito e quero responder" }).click();
    await page.getByTestId("scale--3").click();
    await expect(page.getByTestId("scale--3")).toHaveAttribute("aria-checked", "true");
    await expectAccessible(page, "/casa (pergunta)");
  });

  test("conta, dados, contato, habilidades, senha, termo e excluir conta passam no axe, sem rolagem horizontal", async ({ browser }) => {
    test.setTimeout(240_000);
    const page = await signedInManager(browser, { hasAcceptedTerm: true });
    for (const path of ["/conta", "/conta/dados", "/conta/contato", "/conta/habilidades", "/conta/senha", "/conta/termo", "/conta/excluir"]) {
      await page.goto(path);
      await expectAccessible(page, path);
    }
  });

  test("tela nacional da coordenação, autorizados, bloqueio, espera e habilidades passam no axe, sem rolagem horizontal", async ({ browser }) => {
    test.setTimeout(240_000);
    const page = await signedInManager(browser, { hasAcceptedTerm: true });
    // Uma sugestão com uma palavra longa, sem espaço: não pode alargar o cartão (e a página) no celular.
    await page.goto("/conta/habilidades");
    const longName = `Administraçãopúblicamunicipal${Date.now()}`;
    await page.getByLabel("Nome da habilidade").fill(longName);
    await page.getByRole("button", { name: "Sugerir habilidade" }).click();
    await expect(page.getByTestId("my-suggestion").first()).toBeVisible();
    try {
      // A mesma palavra também aparece em "Minhas habilidades", na lista das próprias sugestões.
      await expectAccessible(page, "/conta/habilidades");
      for (const path of ["/coordenacao/nacional", "/coordenacao/autorizados", "/coordenacao/bloqueio", "/coordenacao/espera", "/coordenacao/habilidades", "/coordenacao/pessoas", "/coordenacao/equipes"]) {
        await page.goto(path);
        await expect(page).toHaveURL(new RegExp(`${path}$`));
        await expectAccessible(page, path);
      }
    } finally {
      // Rejeita a sugestão criada aqui, para a fila não acumular a cada execução.
      await page.goto("/coordenacao/habilidades");
      const mine = page.getByTestId("suggestion-row").filter({ hasText: longName });
      await mine.getByRole("button", { name: "Rejeitar" }).click();
      await expect(mine).toHaveCount(0);
    }
  });

  test("telas das casas na coordenação passam no axe, sem rolagem horizontal", async ({ browser }) => {
    test.setTimeout(240_000);
    const page = await signedInManager(browser, { hasAcceptedTerm: true });
    for (const path of ["/coordenacao/casas/resultados", "/coordenacao/casas/analise", "/coordenacao/casas/delegacoes", "/coordenacao/ciclos"]) {
      await page.goto(path);
      await expect(page).toHaveURL(new RegExp(`${path}$`));
      await expectAccessible(page, path);
    }
  });
});
