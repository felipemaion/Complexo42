import { expect, test, type Page, type Response } from "@playwright/test";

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

  // #70: prévia do portfólio só de domínio da lista fechada. Os dois iframes são respondidos aqui: o teste não depende da rede.
  // O Chromium reporta só a origem no blockedURI de um frame de outra origem.
  test("frame-src: iframe do youtube-nocookie carrega, de outro domínio é barrado", async ({ page }) => {
    // Arrange
    const violations = await watchViolations(page);
    const carregados: string[] = [];
    for (const host of ["https://www.youtube-nocookie.com", "https://www.youtube.com"]) {
      await page.route(`${host}/**`, (route) => {
        carregados.push(new URL(route.request().url()).origin);
        return route.fulfill({ status: 200, contentType: "text/html", body: "<p>prévia</p>" });
      });
    }
    await page.goto("/");

    // Act
    await page.evaluate(() => {
      for (const src of ["https://www.youtube-nocookie.com/embed/x", "https://www.youtube.com/embed/x"]) {
        const f = document.createElement("iframe");
        f.src = src;
        document.body.append(f);
      }
    });

    // Assert
    await expect.poll(violations).toEqual(["frame-src https://www.youtube.com"]);
    expect(carregados).toEqual(["https://www.youtube-nocookie.com"]);
  });

  test("páginas públicas sem login abrem sem nada bloqueado e com nonce novo a cada visita", async ({ page }) => {
    // Arrange
    const violations = await watchViolations(page);

    for (const path of ["/", "/privacidade", "/espera", "/conta-excluida"]) {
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
  // que passa por /auth/google (302) e pelo /auth/v1/authorize (302) até o Google. O Auth fictício (127.0.0.1:9) é
  // porta que o Chrome recusa (ERR_UNSAFE_PORT), então o /auth/google responde aqui com o 302 final; a origem do
  // Auth no form-action é coberta em src/server/csp.test.ts. Mede-se o pedido que o navegador emite (o form-action
  // barra antes de emitir) e o aviso de violação no console; o destino não precisa responder.
  async function segueOGoogleAte(
    page: Page,
    destino: string,
    antesDeEnviar?: () => Promise<void>,
  ): Promise<{ emitidos: string[]; avisos: string[]; resposta: Response | null }> {
    const emitidos: string[] = [];
    const avisos: string[] = [];
    page.on("request", (r) => emitidos.push(r.url()));
    page.on("console", (m) => {
      if (m.text().includes("form-action")) avisos.push(m.text());
    });
    await page.route("**/auth/google?**", (route) => route.fulfill({ status: 302, headers: { location: destino } }));
    // Sem rede de fora no teste: o pedido emitido basta, e ele termina na hora.
    await page.route(/^https:\/\/(accounts\.google\.com|outro\.exemplo\.invalid)\//, (route) => route.abort());
    const resposta = await page.goto("/entrar");
    await antesDeEnviar?.();
    // Envio sem esperar a navegação: o Chromium trata accounts.google.com à parte e a navegação não termina.
    const botao = page.getByRole("button", { name: "Entrar com Google" });
    await botao.evaluate((b) => (b as HTMLButtonElement).form?.requestSubmit(b as HTMLButtonElement));
    return { emitidos, avisos, resposta };
  }

  test("Google: o envio do formulário segue a cadeia até o Google sem violar o form-action", async ({ page }) => {
    const destino = "https://accounts.google.com/o/oauth2/auth?client_id=e2e";
    const { emitidos, avisos } = await segueOGoogleAte(page, destino);
    await expect.poll(() => emitidos.includes(destino)).toBe(true);
    expect(avisos).toEqual([]);
  });

  test("Google: form-action barra um redirecionamento para fora da cadeia", async ({ page }) => {
    const { emitidos, avisos } = await segueOGoogleAte(page, "https://outro.exemplo.invalid/roubo");
    await expect.poll(() => avisos.length).toBeGreaterThan(0);
    expect(emitidos.filter((u) => u.startsWith("https://outro.exemplo.invalid"))).toEqual([]);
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
      const faces = await page.evaluate(() => [...document.fonts].map((f) => ({ family: f.family.replace(/^["']|["']$/g, ""), status: f.status })));
      // As famílias " Fallback" são faces `local("Arial")` que o next/font gera (adjustFontFallback) só para medir a troca
      // sem pular o layout: não são arquivos servidos pelo app. No runner Linux não há Arial, e a face vira "error" quando a
      // fonte principal demora (#559). Ficam de fora; as fontes servidas continuam conferidas abaixo e no requestfailed.
      const fontes = faces.filter((f) => f.status === "error" && !f.family.endsWith(" Fallback")).map((f) => f.family);
      expect(fontes, path).toEqual([]);
      for (const family of ["bodyFont", "titleFont"]) {
        expect(faces.some((f) => f.family === family && f.status === "loaded"), `${path} ${family} carregada`).toBe(true);
      }
    }
    expect(falhas.filter((f) => !f.includes("127.0.0.1:9"))).toEqual([]);
  });

  // COOP same-origin: o Turnstile é iframe e o Google é navegação; nenhum dos dois usa window.opener.
  test("COOP same-origin: o Turnstile abre no iframe e o envio ao Google segue", async ({ page }) => {
    await page.route(`${TURNSTILE}/turnstile/v0/api.js**`, (route) =>
      route.fulfill({
        contentType: "text/javascript",
        body: `window.turnstile = { render(el) { const f = document.createElement("iframe");
          f.src = "${TURNSTILE}/cdn-cgi/challenge-platform/e2e"; el.append(f); return "w1"; }, remove() {} };`,
      }),
    );
    await page.route(`${TURNSTILE}/cdn-cgi/challenge-platform/**`, (route) =>
      route.fulfill({ contentType: "text/html", body: "<p>desafio</p>" }),
    );
    const destino = "https://accounts.google.com/o/oauth2/auth?client_id=e2e";
    const { emitidos, avisos, resposta } = await segueOGoogleAte(page, destino, async () => {
      await expect(page.frameLocator("[data-turnstile] iframe").getByText("desafio")).toBeVisible();
    });
    expect(resposta?.headers()["cross-origin-opener-policy"]).toBe("same-origin");
    await expect.poll(() => emitidos.includes(destino)).toBe(true);
    expect(avisos).toEqual([]);
  });
});
