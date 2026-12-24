import { expect, test, type Page } from "@playwright/test";
import { giveHouse } from "./give-house";
import { uniqueEmail } from "./unique-email";
import { TAB_BADGE_CLASS } from "../src/modules/navigation/domain/tab-style";
import { TERM_VERSION } from "./term-version";

// Abas e trilha das páginas logadas (#540, antes o "Voltar" do #205). Sem Supabase (o CI sem banco) não
// há o que abrir: todas exigem sessão. Com o Supabase local, participante e gestora da raiz abrem as
// páginas por link direto (sem histórico) e andam só com as abas e a trilha do cabeçalho. Para rodar (stack local
// de pé, `site_url` do supabase/config.toml apontando para a porta do E2E):
//   E2E_LIVE_SUPABASE_URL=<API_URL> E2E_LIVE_ANON_KEY=<ANON_KEY> \
//   E2E_LIVE_SERVICE_KEY=<SERVICE_ROLE_KEY do `supabase status`> npm run test:e2e -- e2e/navigation-live.spec.ts
// A chave de serviço do stack LOCAL fica só neste processo de teste; o app e o navegador nunca a recebem (R6).
const API = process.env.E2E_LIVE_SUPABASE_URL;
const SERVICE_KEY = process.env.E2E_LIVE_SERVICE_KEY ?? process.env.E2E_LIVE_SERVICE_ROLE_KEY;
const LIVE = Boolean(API && process.env.E2E_LIVE_ANON_KEY && SERVICE_KEY);
// Os textos de config/instance.ts (o Playwright não carrega a config, que puxa módulo só do servidor).
const text = {
  navLabel: "Áreas",
  navTrail: "Você está em",
  navTabs: { home: "Início", tasks: "Tarefas", messages: "Mensagens", house: "Minha casa", coordination: "Coordenação", account: "Conta" },
};
const ACCOUNT_TITLE = "Sua conta";
const COORDINATION_TITLE = "Coordenação";

test("sem sessão, as páginas logadas mandam para o login", async ({ page }) => {
  for (const path of ["/casa", "/conta/dados", "/coordenacao/casas/resultados"]) {
    await page.goto(path);
    await expect(page).toHaveURL(new RegExp(`/entrar\\?next=${encodeURIComponent(path)}$`));
  }
});

test.describe("navegação com o Supabase local", () => {
  test.skip(!LIVE, "precisa do Supabase local e das chaves locais (ver o topo do arquivo)");

  const SAO_PAULO = 3550308;

  const admin = (path: string, init: RequestInit = {}) =>
    fetch(`${API}${path}`, {
      ...init,
      headers: { apikey: SERVICE_KEY!, Authorization: `Bearer ${SERVICE_KEY}`, "Content-Type": "application/json", ...init.headers },
    });

  /** Pessoa ativa, com casa e o termo aceito (gestora da raiz se `isManager`); entra pelo link mágico num navegador novo. */
  async function signedIn(browser: import("@playwright/test").Browser, { isManager }: { isManager: boolean }) {
    const email = uniqueEmail("nav");
    const user = await (await admin("/auth/v1/admin/users", { method: "POST", body: JSON.stringify({ email, email_confirm: true }) })).json();
    const created = await admin("/rest/v1/profiles", {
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
    expect(created.status).toBe(201);
    await giveHouse(admin, user.id);
    const consent = await admin("/rest/v1/consent_acceptances", { method: "POST", headers: { Prefer: "return=minimal" }, body: JSON.stringify({ user_id: user.id, version: TERM_VERSION }) });
    expect(consent.status).toBe(201);
    if (isManager) {
      const [unit] = await (await admin("/rest/v1/units?parent_id=is.null&select=id")).json();
      const role = await admin("/rest/v1/role_assignments", { method: "POST", headers: { Prefer: "return=minimal" }, body: JSON.stringify({ profile_id: user.id, role: "manager", unit_id: unit.id }) });
      expect(role.status).toBe(201);
    }
    const link = await (await admin("/auth/v1/admin/generate_link", { method: "POST", body: JSON.stringify({ type: "magiclink", email }) })).json();
    const page = await (await browser.newContext()).newPage();
    await page.goto(`/auth/confirmar?token_hash=${link.hashed_token}&type=${link.verification_type}`);
    await page.getByRole("button", { name: "Entrar" }).click();
    await page.waitForURL((url) => !url.pathname.startsWith("/auth/"));
    return page;
  }

  const tabNames = (page: Page) => page.getByRole("navigation", { name: text.navLabel }).getByRole("link");
  /** No celular as abas ficam numa linha só (relatório de UX 2026-12-16, A14), sem rolagem lateral da página. */
  async function expectOneTabRow(page: Page) {
    await page.setViewportSize({ width: 390, height: 844 });
    const tops = await tabNames(page).evaluateAll((links) => links.map((link) => Math.round(link.getBoundingClientRect().top)));
    expect(new Set(tops).size).toBe(1);
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(390);
    // A linha que rola (e a faixa dourada dela) não passa da borda de baixo do cabeçalho (revisão do #709).
    const row = await page.getByRole("navigation", { name: text.navLabel }).locator("ul").boundingBox();
    const header = await page.locator("header").first().boundingBox();
    expect(row && header && row.y + row.height <= header.y + header.height).toBe(true);
  }

  test("participante sem papel: as abas fixas sem a Coordenação, e a aba atual marcada", async ({ browser, baseURL }) => {
    const page = await signedIn(browser, { isManager: false });
    await expect(page).toHaveURL(`${baseURL}/inicio`);
    const { home, tasks, messages, house, account } = text.navTabs;
    await expect(tabNames(page)).toHaveText([home, tasks, messages, house, account]);
    await expect(tabNames(page).filter({ hasText: home })).toHaveAttribute("aria-current", "page");

    await tabNames(page).filter({ hasText: house }).click();
    await expect(page).toHaveURL(`${baseURL}/casa`);
    await expect(tabNames(page).filter({ hasText: house })).toHaveAttribute("aria-current", "page");
    await expect(tabNames(page).filter({ hasText: home })).not.toHaveAttribute("aria-current");
    // Página de primeiro nível não tem trilha; a de dentro da Conta tem, e leva de volta por link real.
    await expect(page.getByTestId("trail")).toHaveCount(0);
    // As cinco abas cabem inteiras em 390.
    await expectOneTabRow(page);
    for (const link of await tabNames(page).all()) await expect(link).toBeInViewport({ ratio: 1 });
    // Pior caso (revisão do #709, e com os contadores do #715): contador de dois dígitos nas Mensagens e na Conta (pedidos
    // de contato) e fonte 10% maior (a do CI, no Linux, já sai ~6% mais larga), em 390 e em 360. Abaixo de 400 px
    // "Minha casa" aparece "Casa" e a Conta, só ícone; o nome acessível continua o rótulo inteiro.
    await page.evaluate((badge) => {
      document.documentElement.style.fontSize = "110%";
      for (const tab of ["messages", "account"]) {
        const span = Object.assign(document.createElement("span"), { className: badge, textContent: "99" });
        document.querySelector(`[data-testid="tab-${tab}"]`)!.append(" ", span);
      }
    }, TAB_BADGE_CLASS);
    for (const width of [390, 360]) {
      await page.setViewportSize({ width, height: 800 });
      const rowTops = await tabNames(page).evaluateAll((links) => links.map((link) => Math.round(link.getBoundingClientRect().top)));
      expect(new Set(rowTops).size).toBe(1);
      expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(width);
      for (const link of await tabNames(page).all()) await expect(link).toBeInViewport({ ratio: 1 });
    }
    await expect(tabNames(page).nth(3)).toHaveAccessibleName(house);
    // O nome acessível é o rótulo inteiro, mesmo com o ícone no lugar do texto, mais o contador.
    await expect(tabNames(page).nth(4)).toHaveAccessibleName(`${account} 99`);
    await page.goto("/conta/contato");
    await expect(tabNames(page).filter({ hasText: account })).toHaveAttribute("aria-current", "true");
    // A página atual fecha a trilha, em texto (revisão do #550): o leitor de tela diz onde a pessoa está.
    const trail = page.getByRole("navigation", { name: text.navTrail });
    await expect(trail.locator('[aria-current="page"]')).toHaveText("Quem vê meu contato");
    // Alvo de toque da trilha: o mínimo da WCAG 2.2 é 24 px; ela tinha 23 (relatório de UX 2026-12-16, A10).
    await page.setViewportSize({ width: 390, height: 844 });
    for (const link of await trail.getByRole("link").all()) expect((await link.boundingBox())?.height).toBeGreaterThanOrEqual(24);
    await trail.getByRole("link", { name: ACCOUNT_TITLE }).click();
    await expect(page).toHaveURL(`${baseURL}/conta`);
    // Medalhas e participação ficam no Início (revisão do #557): a aba marca a área, sem trilha de primeiro nível.
    for (const path of ["/medalhas", "/pontos", "/participacao"]) {
      await page.goto(path);
      await expect(tabNames(page).filter({ hasText: home })).toHaveAttribute("aria-current", "true");
      await expect(page.getByTestId("trail")).toHaveCount(0);
    }
  });

  test("gestora: a aba Coordenação aparece e a trilha sobe da página de dentro, mesmo por link direto", async ({ browser, baseURL }) => {
    const page = await signedIn(browser, { isManager: true });
    const { home, tasks, messages, house, coordination, account } = text.navTabs;
    // A Coordenação pode vir com o contador de entregas deixadas pelos outros testes.
    await expect(tabNames(page)).toHaveText([home, tasks, messages, house, new RegExp(`^${coordination}`), account]);

    await page.setViewportSize({ width: 390, height: 844 });
    await page.goto("/coordenacao/casas/resultados");
    await expect(tabNames(page).filter({ hasText: coordination })).toHaveAttribute("aria-current", "true");
    await expectOneTabRow(page);
    // Seis abas à vista em 360 e 390, sem cortar a Conta (#837), no pior caso do #709: contador de dois dígitos nas
    // Mensagens e na Conta e fonte 10% maior. Os contadores de verdade saem antes: dependem dos outros testes.
    await page.evaluate((badge) => {
      document.documentElement.style.fontSize = "110%";
      document.querySelectorAll('[data-testid$="-count"]').forEach((count) => count.remove());
      for (const tab of ["messages", "account"]) {
        const span = Object.assign(document.createElement("span"), { className: badge, textContent: "99" });
        document.querySelector(`[data-testid="tab-${tab}"]`)!.append(" ", span);
      }
    }, TAB_BADGE_CLASS);
    // 412 e 430 são os celulares mais largos: os nomes inteiros não cabem neles (revisão do #838).
    for (const width of [430, 412, 390, 360]) {
      await page.setViewportSize({ width, height: 800 });
      await expect(tabNames(page)).toHaveCount(6);
      const rowTops = await tabNames(page).evaluateAll((links) => links.map((link) => Math.round(link.getBoundingClientRect().top)));
      expect(new Set(rowTops).size).toBe(1);
      expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(width);
      for (const link of await tabNames(page).all()) await expect(link).toBeInViewport({ ratio: 1 });
      for (const link of await tabNames(page).all()) expect((await link.boundingBox())?.height).toBeGreaterThanOrEqual(44);
    }
    await expect(tabNames(page).nth(4)).toHaveAccessibleName(new RegExp(`^${coordination}`));
    await page.setViewportSize({ width: 1440, height: 900 });
    const trail = page.getByRole("navigation", { name: text.navTrail });
    await expect(trail.getByRole("link")).toHaveText([COORDINATION_TITLE]);
    // Com um papel só (a nacional), a entrada da coordenação leva direto à tela dele (#540, PR 5).
    await trail.getByRole("link", { name: COORDINATION_TITLE }).click();
    await expect(page).toHaveURL(`${baseURL}/coordenacao/nacional`);
    await expect(tabNames(page).filter({ hasText: coordination })).toHaveAttribute("aria-current", "true");
    await tabNames(page).filter({ hasText: home }).click();
    await expect(page).toHaveURL(`${baseURL}/inicio`);
  });
});
