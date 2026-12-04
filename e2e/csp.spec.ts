import { expect, test, type Page } from "@playwright/test";

// CSP com nonce (#152) no navegador de verdade. O teste unitário (src/server/csp.test.ts) garante o
// cabeçalho; aqui, que as páginas continuam funcionando com ele: todo <script> que o servidor manda
// leva o nonce da resposta, o widget do Turnstile carrega o script e o iframe dele, e o navegador
// não bloqueia nada. Turnstile falso, como em e2e/auth.spec.ts: o teste não depende da rede.
const TURNSTILE = "https://challenges.cloudflare.com";

async function watchViolations(page: Page): Promise<() => Promise<string[]>> {
  await page.addInitScript(() => {
    const seen: string[] = [];
    (window as unknown as { __csp: string[] }).__csp = seen;
    document.addEventListener("securitypolicyviolation", (e) => seen.push(`${e.violatedDirective} ${e.blockedURI}`));
  });
  return () => page.evaluate(() => (window as unknown as { __csp: string[] }).__csp);
}

function nonceOf(csp: string): string {
  return /'nonce-([^']+)'/.exec(csp)?.[1] ?? "";
}

test.describe("CSP com nonce (#152)", () => {
  test("/entrar: scripts com o nonce da resposta, Turnstile carrega script e iframe, nada bloqueado", async ({ page }) => {
    // Arrange: o script falso abre um iframe da origem da Cloudflare, como o de verdade.
    await page.route(`${TURNSTILE}/turnstile/v0/api.js**`, (route) =>
      route.fulfill({
        contentType: "text/javascript",
        body: `window.turnstile = {
          render(el) {
            const frame = document.createElement("iframe");
            frame.src = "${TURNSTILE}/cdn-cgi/challenge-platform/e2e";
            el.append(frame);
            return "w1";
          },
          remove() {},
        };`,
      }),
    );
    await page.route(`${TURNSTILE}/cdn-cgi/challenge-platform/**`, (route) =>
      route.fulfill({ contentType: "text/html", body: "<p>desafio</p>" }),
    );
    const violations = await watchViolations(page);

    // Act
    const response = await page.goto("/entrar");
    const html = (await response?.text()) ?? "";
    const nonce = nonceOf((await response?.allHeaders())?.["content-security-policy"] ?? "");
    const scriptTags = html.match(/<script\b[^>]*>/g) ?? [];

    // Assert
    expect(nonce).not.toBe("");
    expect(scriptTags.length).toBeGreaterThan(0);
    for (const tag of scriptTags) expect(tag).toContain(`nonce="${nonce}"`);
    await expect(page.frameLocator("[data-turnstile] iframe").getByText("desafio")).toBeVisible();
    expect(await violations()).toEqual([]);
  });

  test("páginas públicas sem login abrem sem nada bloqueado e com nonce novo a cada visita", async ({ page }) => {
    // Arrange
    const violations = await watchViolations(page);

    for (const path of ["/", "/espera", "/conta-excluida"]) {
      // Act
      const first = await page.goto(path);
      await page.waitForLoadState("networkidle");
      const again = await page.request.get(path);

      // Assert
      expect(first?.status(), path).toBe(200);
      const nonce = nonceOf((await first?.allHeaders())?.["content-security-policy"] ?? "");
      expect(nonce, path).not.toBe("");
      expect(nonceOf(again.headers()["content-security-policy"] ?? ""), path).not.toBe(nonce);
      expect(await violations(), path).toEqual([]);
    }
  });

  // #465: form-action vale também para os redirecionamentos de um envio. O botão do Google é um <form method=get>
  // que passa por /auth/google (302) e pelo /auth/v1/authorize (302) até o Google: a cadeia inteira tem de passar.
  test("Google: o envio do formulário segue a cadeia até o Google sem violar o form-action", async ({ page }) => {
    test.skip(Boolean(process.env.E2E_LIVE_SUPABASE_URL), "usa o endereço fictício do Auth");
    // Arrange: o Auth fictício responde como o GoTrue (302 ao Google); o Google é uma página falsa.
    await page.route("http://127.0.0.1:9/auth/v1/authorize**", (route) =>
      route.fulfill({ status: 302, headers: { location: "https://accounts.google.com/o/oauth2/auth?client_id=e2e" } }),
    );
    await page.route("https://accounts.google.com/**", (route) =>
      route.fulfill({ contentType: "text/html", body: "<p>google falso</p>" }),
    );
    await page.goto("/entrar");

    // Act
    await page.getByRole("button", { name: "Entrar com Google" }).click();

    // Assert
    await expect(page.getByText("google falso")).toBeVisible();
    expect(page.url()).toMatch(/^https:\/\/accounts\.google\.com\//);
  });

  test("Google: form-action barra um redirecionamento para fora da cadeia", async ({ page }) => {
    test.skip(Boolean(process.env.E2E_LIVE_SUPABASE_URL), "usa o endereço fictício do Auth");
    // Arrange: um Auth adulterado mandaria a outro site; o navegador tem de recusar.
    await page.route("http://127.0.0.1:9/auth/v1/authorize**", (route) =>
      route.fulfill({ status: 302, headers: { location: "https://outro.exemplo.invalid/roubo" } }),
    );
    let saiu = false;
    await page.route("https://outro.exemplo.invalid/**", (route) => {
      saiu = true;
      return route.fulfill({ contentType: "text/html", body: "<p>fora</p>" });
    });
    await page.goto("/entrar");

    // Act
    await page.getByRole("button", { name: "Entrar com Google" }).click();
    await page.waitForTimeout(1500);

    // Assert
    expect(saiu).toBe(false);
    await expect(page.getByText("fora")).toHaveCount(0);
  });

  // #465: Cross-Origin-Resource-Policy: same-origin não pode quebrar o que a página carrega.
  test("CORP same-origin: imagens, fontes e o Turnstile carregam", async ({ page }) => {
    await page.route(`${TURNSTILE}/turnstile/v0/api.js**`, (route) =>
      route.fulfill({ contentType: "text/javascript", body: "window.turnstile = { render() { return 'w1'; }, remove() {} };" }),
    );
    const falhas: string[] = [];
    page.on("requestfailed", (r) => falhas.push(`${r.url()} ${r.failure()?.errorText ?? ""}`));
    for (const path of ["/", "/entrar"]) {
      const response = await page.goto(path);
      await page.waitForLoadState("networkidle");
      expect(response?.headers()["cross-origin-resource-policy"], path).toBe("same-origin");
      const imagens = await page.locator("img").evaluateAll((els) =>
        (els as HTMLImageElement[]).map((img) => ({ src: img.currentSrc, ok: img.complete && img.naturalWidth > 0 })),
      );
      for (const img of imagens) expect(img.ok, `${path} ${img.src}`).toBe(true);
      expect(await page.evaluate(() => document.fonts.status), path).toBe("loaded");
      const fontes = await page.evaluate(() => [...document.fonts].filter((f) => f.status === "error").map((f) => f.family));
      expect(fontes, path).toEqual([]);
    }
    expect(falhas.filter((f) => !f.includes("127.0.0.1:9"))).toEqual([]);
  });
});
