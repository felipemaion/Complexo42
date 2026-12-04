import { expect, test, type Page, type Response } from "@playwright/test";

// #82: E2E SÓ DE LEITURA contra o staging de verdade, depois de cada deploy (job e2e-staging do deploy.yml, pelo
// playwright.staging-real.config.ts). Nada de login, formulário ou POST: abre páginas públicas e lê. O que entra no
// log é só o caminho e o motivo, nunca o endereço (que é segredo e vem mascarado).
const PAGINAS = ["/", "/entrar", "/conta-excluida", "/espera"];
const TURNSTILE = "https://challenges.cloudflare.com";
const COMMIT = process.env.E2E_COMMIT_ESPERADO ?? "";

async function watchViolations(page: Page): Promise<() => Promise<string[]>> {
  await page.addInitScript(() => {
    const seen: string[] = [];
    (window as unknown as { __csp: string[] }).__csp = seen;
    document.addEventListener("securitypolicyviolation", (e) => seen.push(`${e.violatedDirective} ${e.blockedURI}`));
  });
  return () => page.evaluate(() => (window as unknown as { __csp: string[] }).__csp);
}

/** Com o Bot Fight Mode, a Cloudflare pode responder um desafio ao runner: falhar dizendo isso, não passar sem ver a página. */
function semDesafio(response: Response | null, caminho: string): void {
  expect(response, `${caminho}: sem resposta`).not.toBeNull();
  expect(response?.headers()["cf-mitigated"], `${caminho}: a Cloudflare desafiou o runner; o teste não viu a página`).toBeUndefined();
}

test("o /api/healthz responde ok com o commit deste deploy", async ({ request }) => {
  const response = await request.get("/api/healthz");
  expect(response.headers()["cf-mitigated"], "a Cloudflare desafiou o runner").toBeUndefined();
  expect(response.status()).toBe(200);
  const body = (await response.json()) as { status?: string; version?: { commit?: string } };
  expect(body.status).toBe("ok");
  // Vazio só no deploy break-glass por tag que não é sha- (o job avisa): aí o commit não é conferido.
  if (COMMIT) {
    expect(COMMIT, "E2E_COMMIT_ESPERADO tem de ser hex").toMatch(/^[0-9a-f]{7,40}$/);
    expect(body.version?.commit ?? "", "o staging não está com o commit deste deploy").toMatch(new RegExp(`^${COMMIT}`));
  }
});

test("o robots.txt do staging barra todos os robôs", async ({ request }) => {
  const response = await request.get("/robots.txt");
  expect(response.headers()["cf-mitigated"], "a Cloudflare desafiou o runner").toBeUndefined();
  expect(response.status()).toBe(200);
  expect(await response.text()).toMatch(/^Disallow: \/\s*$/m);
});

for (const caminho of PAGINAS) {
  test(`${caminho}: abre, com a faixa de testes, noindex e nada bloqueado pela CSP`, async ({ page }) => {
    const violations = await watchViolations(page);

    const response = await page.goto(caminho);

    semDesafio(response, caminho);
    expect(response?.status(), `${caminho}: status`).toBeLessThan(400);
    expect((await response?.allHeaders())?.["x-robots-tag"] ?? "", `${caminho}: X-Robots-Tag`).toMatch(/noindex/i);
    await expect(page.locator('[data-ambiente="testes"]')).toBeVisible();
    expect(await violations(), `${caminho}: bloqueios da CSP`).toEqual([]);
  });
}

test("/entrar: o Turnstile de verdade abre o widget, sem bloqueio da CSP (o formulário não é enviado)", async ({ page }) => {
  const violations = await watchViolations(page);

  semDesafio(await page.goto("/entrar"), "/entrar");

  await expect.poll(() => page.frames().some((frame) => frame.url().startsWith(TURNSTILE)), { timeout: 20_000 }).toBe(true);
  expect(await violations(), "/entrar: bloqueios da CSP").toEqual([]);
});
