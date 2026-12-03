import { expect, test } from "@playwright/test";
import { exampleEmail, testEmailDomain } from "./unique-email";

// Login (#9). No job "E2E" do CI, sem Supabase, o Auth aponta para um endereço sem serviço
// (playwright.config.ts). O fluxo real do link mágico está em e2e/auth-live.spec.ts (job "E2E
// com banco"); aqui ficam a tela, a proteção das rotas e os caminhos de erro.

// Com o Supabase de verdade (E2E_LIVE_SUPABASE_URL), os testes que dependem do Auth fora do ar
// ficam de fora; o fluxo real está em e2e/auth-live.spec.ts.
const LIVE = Boolean(process.env.E2E_LIVE_SUPABASE_URL);

test.describe("login", () => {
  test("/entrar mostra os dois jeitos de entrar, grandes e à vista", async ({ page }) => {
    const response = await page.goto("/entrar");
    expect(response?.status()).toBe(200);
    await expect(page.getByRole("heading", { level: 1 })).toHaveText("Entrar");

    const google = page.getByRole("button", { name: "Entrar com Google" });
    const email = page.getByRole("button", { name: "Receber link por e-mail" });
    await expect(google).toBeVisible();
    await expect(email).toBeVisible();
    await expect(page.getByLabel("Seu e-mail")).toBeVisible();
    // Botão grande: alvo de toque bem acima do mínimo de 44 px.
    for (const button of [google, email]) expect((await button.boundingBox())?.height).toBeGreaterThanOrEqual(56);
  });

  test("Turnstile: o widget fica no formulário de e-mail, acima do botão, sem cobri-lo (#116)", async ({ page }) => {
    // Script do widget trocado por um falso: este teste é sobre a tela, não depende da rede.
    await page.route("https://challenges.cloudflare.com/turnstile/v0/api.js**", (route) =>
      route.fulfill({
        contentType: "text/javascript",
        body: `window.turnstile = {
          render(el, o) { el.dataset.sitekey = o.sitekey; el.style.height = "65px"; return "w1"; },
          remove() {},
        };`,
      }),
    );
    await page.goto("/entrar");
    const form = page.locator("form").filter({ has: page.getByLabel("Seu e-mail") });
    const widget = form.locator("[data-turnstile]");
    await expect(widget).toHaveAttribute("data-sitekey", "1x00000000000000000000AA");
    // O botão do Google não tem widget.
    await expect(page.locator("[data-turnstile]")).toHaveCount(1);
    const button = page.getByRole("button", { name: "Receber link por e-mail" });
    await expect(button).toBeVisible();
    const [w, b] = [await widget.boundingBox(), await button.boundingBox()];
    expect(w && b && w.y + w.height <= b.y).toBe(true);
  });

  test("Turnstile real com a chave de teste: o token entra no formulário e o envio segue neutro (#116)", async ({ page }) => {
    test.skip(LIVE, "precisa do Auth fora do ar");
    await page.goto("/entrar");
    // Sem rede até a Cloudflare (máquina offline), o widget não carrega: o teste é pulado. Os
    // casos de passa, falha, falta de token e siteverify fora do ar estão em turnstile.test.ts.
    const loaded = await page
      .waitForFunction(() => "turnstile" in window, undefined, { timeout: 15_000 })
      .then(() => true)
      .catch(() => false);
    test.skip(!loaded, "script do Turnstile inacessível (sem rede)");
    const token = page.locator('input[name="cf-turnstile-response"]');
    await expect(token).not.toHaveValue("", { timeout: 20_000 });
    await page.getByLabel("Seu e-mail").fill(exampleEmail("pessoa.teste"));
    await page.getByRole("button", { name: "Receber link por e-mail" }).click();
    await expect(page).toHaveURL(/enviado=1/);
    await expect(page.getByRole("main").getByRole("status")).toHaveText(/Se este e-mail puder entrar/);
  });

  test("rota protegida sem sessão vai para /entrar guardando o destino", async ({ page }) => {
    await page.goto("/inicio");
    await expect(page).toHaveURL(/\/entrar\?next=%2Finicio$/);
  });

  test("as medalhas dos totens (/totens/) exigem login, ao contrário dos escudos (/casas/)", async ({ request }) => {
    const medal = await request.get("/totens/pr-128.png", { maxRedirects: 0 });
    expect(medal.status()).toBe(307);
    expect(new URL(medal.headers()["location"]!, "http://origem.invalid").pathname).toBe("/entrar");
    expect((await request.get("/casas/app-logo-128.png", { maxRedirects: 0 })).status()).toBe(200);
  });

  test("negado por padrão: rota desconhecida sem sessão também vai para /entrar", async ({ page }) => {
    await page.goto("/rota-que-nao-existe");
    await expect(page).toHaveURL(/\/entrar\?next=/);
  });

  test("cookie de sessão forjado não entra", async ({ page, context, baseURL }) => {
    await context.addCookies([{ name: "sb-app-auth-token", value: "base64-e30", url: baseURL as string }]);
    await page.goto("/inicio");
    await expect(page).toHaveURL(/\/entrar/);
  });

  test("Google: o botão leva ao /auth/v1/authorize com PKCE e retorno para o callback", async ({ page, baseURL, context }) => {
    test.skip(LIVE, "usa o endereço fictício do Auth");
    // Observa o pedido (não o intercepta): o redirect do servidor é uma navegação real do navegador, e é isso
    // que se mede. O endereço fictício do Auth não responde; o pedido sai do mesmo jeito.
    let authorize: URL | undefined;
    let method = "";
    page.on("request", (request) => {
      if (!request.url().startsWith("http://127.0.0.1:9/auth/v1/authorize")) return;
      authorize = new URL(request.url());
      method = request.method();
    });
    await page.goto("/entrar?next=%2Finicio");
    await page.getByRole("button", { name: "Entrar com Google" }).click();
    await expect.poll(() => authorize?.searchParams.get("provider")).toBe("google");
    // Navegação real (GET): o POST do roteador do Next ao /auth/v1/authorize dá 405 no GoTrue.
    expect(method).toBe("GET");
    // O verificador do PKCE nasce no 302 de /auth/google: só o servidor o lê (httpOnly) e ele não vai a outro site (Lax).
    const verifier = (await context.cookies()).find((cookie) => cookie.name.endsWith("-code-verifier"));
    expect(verifier, "cookie *-code-verifier").toBeDefined();
    expect(verifier).toMatchObject({ httpOnly: true, sameSite: "Lax" });
    expect(authorize?.searchParams.get("code_challenge_method")).toBe("s256");
    expect(authorize?.searchParams.get("redirect_to")).toBe(`${baseURL}/auth/callback?next=%2Finicio`);
  });

  test("e-mail: resposta neutra mesmo com o Auth fora do ar; e-mail fora da tela e da URL (M4)", async ({ page }) => {
    test.skip(LIVE, "precisa do Auth fora do ar");
    const email = exampleEmail("pessoa.teste");
    await page.goto("/entrar");
    await page.getByLabel("Seu e-mail").fill(email);
    await page.getByRole("button", { name: "Receber link por e-mail" }).click();
    await expect(page).toHaveURL(/enviado=1/);
    await expect(page.getByRole("main").getByRole("status")).toHaveText(/Se este e-mail puder entrar/);
    expect(page.url()).not.toContain(testEmailDomain);
    await expect(page.getByRole("main")).not.toContainText(email);
    await expect(page.getByLabel("Seu e-mail")).toHaveValue("");
  });

  test("retorno sem código válido é negado", async ({ page }) => {
    await page.goto("/auth/callback?next=%2Finicio");
    await expect(page).toHaveURL(/\/entrar\?erro=failed$/);
    await expect(page.getByRole("main").getByRole("alert")).toBeVisible();
  });

  test("texto da URL nunca vira mensagem na tela", async ({ page }) => {
    await page.goto("/entrar?erro=%3Cb%3Einvadido%3C%2Fb%3E");
    await expect(page.getByRole("main").getByRole("alert")).toHaveCount(0);
    await expect(page.getByRole("main")).not.toContainText("invadido");
  });

  test("link mágico: o GET só mostra o botão Entrar, sem chamar o Auth (M1/M5)", async ({ page }) => {
    const authCalls: string[] = [];
    await page.route("http://127.0.0.1:9/**", (route) => {
      authCalls.push(route.request().url());
      return route.abort();
    });
    const response = await page.goto("/auth/confirmar?token_hash=pkce_abcdef123456&type=email");
    expect(response?.headers()["cache-control"]).toMatch(/no-store/);
    await expect(page.getByRole("button", { name: "Entrar" })).toBeVisible();
    await expect(page).toHaveURL(/\/auth\/confirmar/);
    expect(authCalls).toEqual([]);
  });

  test("link mágico antigo no callback vai para a página intermediária, sem login no GET", async ({ page }) => {
    await page.goto("/auth/callback?token_hash=pkce_abcdef123456&type=email");
    // #422: o token já saiu da URL.
    await expect(page).toHaveURL(/\/auth\/confirmar$/);
    await expect(page.getByRole("button", { name: "Entrar" })).toBeVisible();
  });

  test("link mágico com parâmetros inválidos não mostra o botão", async ({ page }) => {
    await page.goto("/auth/confirmar?token_hash=%3Cx%3E&type=recovery");
    await expect(page.getByRole("button", { name: "Entrar" })).toHaveCount(0);
    await expect(page.getByRole("main").getByRole("alert")).toBeVisible();
  });

  test("POST do Entrar com Auth fora do ar falha fechado", async ({ page }) => {
    test.skip(LIVE, "precisa do Auth fora do ar");
    await page.goto("/auth/confirmar?token_hash=pkce_abcdef123456&type=email");
    await page.getByRole("button", { name: "Entrar" }).click();
    await expect(page).toHaveURL(/\/entrar\?erro=unavailable/);
  });

  // #422: sem JavaScript o botão é um POST comum, e a página não pode fazer o navegador mandar `Origin: null` (o Next
  // recusa a server action). O token continua fora do `Referer`.
  test.describe("sem JavaScript", () => {
    test.use({ javaScriptEnabled: false });

    test("o token sai da URL e de todo Referer, e o Entrar envia a origem do site (#422)", async ({ page, context, baseURL }) => {
      test.skip(LIVE, "precisa do Auth fora do ar");
      const origin = new URL(baseURL!).origin;
      const seen: Promise<{ url: string; referer: string }>[] = [];
      page.on("request", (r) => seen.push(r.allHeaders().then((h) => ({ url: r.url(), referer: h.referer ?? "" }))));
      const response = await page.goto("/auth/confirmar?token_hash=pkce_abcdef123456&type=email", { waitUntil: "load" });
      // O primeiro GET redireciona para o endereço limpo; as duas respostas já mandam a política por cabeçalho.
      const first = await response!.request().redirectedFrom()!.response();
      expect(first!.status()).toBe(303);
      for (const answer of [first!, response!]) expect(await answer.headerValue("referrer-policy")).toBe("strict-origin");
      await expect(page).toHaveURL(`${origin}/auth/confirmar`);
      expect(await page.content()).not.toContain("pkce_abcdef123456");
      await expect(page.locator('input[name="nonce"]')).toHaveValue(/^[0-9a-f-]{36}$/);
      const [cookie] = (await context.cookies()).filter((c) => c.name === "magic_link");
      expect(cookie).toMatchObject({ httpOnly: true, sameSite: "Lax", path: "/auth/confirmar" });
      const [post] = await Promise.all([page.waitForRequest((r) => r.method() === "POST"), page.getByRole("button", { name: "Entrar" }).click()]);
      expect((await post.allHeaders()).origin).toBe(origin);
      await expect(page).toHaveURL(/\/entrar\?erro=unavailable/);
      const requests = await Promise.all(seen);
      expect(requests.length).toBeGreaterThan(2);
      for (const { url, referer } of requests) expect(referer, url).not.toContain("pkce_abcdef123456");
      // Gasto ou recusado, o cookie não fica.
      expect((await context.cookies()).filter((c) => c.name === "magic_link")).toEqual([]);
    });
  });

  test("matcher ancorado: /api/healthz-x e /favicon.ico.x passam pelo login (L1)", async ({ request }) => {
    for (const path of ["/api/healthz-x", "/favicon.ico.x", "/_next/static-x"]) {
      const res = await request.get(path, { maxRedirects: 0 });
      expect(res.status(), path).toBe(307);
      expect(res.headers()["location"], path).toMatch(/\/entrar\?next=/);
    }
    // O healthz de verdade continua fora do proxy (não redireciona; 503 sem banco).
    expect((await request.get("/api/healthz", { maxRedirects: 0 })).status()).not.toBe(307);
  });

  test("login e rotas de auth respondem com Cache-Control private, no-store (L3)", async ({ request }) => {
    for (const path of ["/entrar", "/auth/callback", "/auth/sair"]) {
      const res = await request.get(path, { maxRedirects: 0 });
      expect(res.headers()["cache-control"], path).toMatch(/private/);
      expect(res.headers()["cache-control"], path).toMatch(/no-store/);
    }
  });
});

// Token de uso único nunca na query do /entrar (achado do Oracle): o link antigo ({site}/verify?token=...) e
// qualquer rota protegida com credencial na query não podem copiar o token para a URL de login.
test("link antigo /verify com token vira /entrar sem query e avisa que o link é antigo", async ({ page }) => {
  await page.goto("/verify?token=segredo-de-uso-unico&type=magiclink");
  await expect(page).toHaveURL(/\/entrar\?erro=legacy_link$/);
  expect(page.url()).not.toContain("segredo");
  await expect(page.getByText("Esse link de entrada é antigo ou já foi usado")).toBeVisible();
});

test("rota protegida com credencial na query: o /entrar guarda só o caminho", async ({ page }) => {
  await page.goto("/inicio?token=segredo-de-uso-unico&code=abc&access_token=xyz");
  await expect(page).toHaveURL(/\/entrar\?next=%2Finicio$/);
  expect(page.url()).not.toMatch(/segredo|code=|access_token/);
});

// /entrar: o bloco (logo, nome do app e formulário) fica centralizado e o logo em destaque, sem layout shift
// (largura e altura no HTML). Desktop 160–200 px; celular ~120 px.
for (const [width, height, min, max] of [
  [1280, 900, 160, 200],
  [390, 844, 110, 140],
] as const) {
  test(`/entrar centraliza o logo e o formulário e dá destaque ao logo (${width}px)`, async ({ page }) => {
    await page.setViewportSize({ width, height });
    await page.goto("/entrar");
    const logo = page.getByTestId("app-logo");
    await expect(logo).toBeVisible();
    const logoBox = (await logo.boundingBox())!;
    expect(logoBox.width).toBeGreaterThanOrEqual(min);
    expect(logoBox.width).toBeLessThanOrEqual(max);
    expect(Math.abs(logoBox.x + logoBox.width / 2 - width / 2)).toBeLessThanOrEqual(2);
    const name = (await page.getByTestId("app-name").boundingBox())!;
    expect(Math.abs(name.x + name.width / 2 - width / 2)).toBeLessThanOrEqual(2);
    const field = (await page.getByLabel(/e-?mail/i).first().boundingBox())!;
    expect(Math.abs(field.x + field.width / 2 - width / 2)).toBeLessThanOrEqual(2);
    // Sem layout shift: o navegador já sabe o tamanho antes de baixar a imagem.
    expect(await logo.getAttribute("width")).toBeTruthy();
    expect(await logo.getAttribute("height")).toBeTruthy();
    expect(await logo.getAttribute("srcset")).toContain("512w");
  });
}
// Os templates de e-mail do GoTrue são buscados pela rede interna, sem sessão: a rota não pode pedir login.
test("templates de e-mail respondem 200 sem sessão, em português, com as variáveis do GoTrue", async ({ request }) => {
  for (const kind of ["magic-link", "confirmation", "recovery", "invite", "email-change"]) {
    const response = await request.get(`/emails/${kind}`, { maxRedirects: 0 });
    expect(response.status(), kind).toBe(200);
    expect(response.headers()["content-type"], kind).toContain("text/html");
    const body = await response.text();
    expect(body, kind).toContain("/auth/confirmar?token_hash={{ .TokenHash }}");
    expect(body, kind).toContain('lang="pt-BR"');
  }
  expect((await request.get("/emails/nao-existe", { maxRedirects: 0 })).status()).toBe(404);
});
