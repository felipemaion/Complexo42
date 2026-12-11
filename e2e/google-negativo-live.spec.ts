import { execFileSync } from "node:child_process";
import { createServer, type Server } from "node:http";
import { isIPv4 } from "node:net";
import { expect, test, type BrowserContext, type Page } from "@playwright/test";
import { acceptTermIfAsked } from "./accept-term";
import { chooseCity } from "./choose-city";
import { uniqueEmail, uniquePhone } from "./unique-email";

// Caminhos de erro do "Entrar com Google" (#291) contra um Supabase local de verdade, sem falar com o Google. O GoTrue não
// deixa trocar o endereço do Google, então o teste troca `provider=google` por um provedor FALSO (`keycloak` em
// supabase/config.toml, cujo endereço é este processo). O resto é o caminho real: o app cria o PKCE, o GoTrue guarda o
// `state`, confere o retorno, trata o e-mail e devolve ao /auth/callback do app. Pessoas fictícias.
const API = process.env.E2E_LIVE_SUPABASE_URL;
test.skip(!API, "precisa do Supabase local");
test.describe.configure({ mode: "serial" });

/** A porta e o caminho de `[auth.external.keycloak].url` em supabase/config.toml. */
const FAKE_PORT = 54399;
const FAKE_PATH = "/realms/falso";
// Só onde o contêiner do GoTrue alcança, nunca a rede da máquina: no Linux, `host.docker.internal` é o IP da bridge do
// Docker; no Docker Desktop, as conexões chegam em 127.0.0.1. O endereço vem do Docker: o `os.networkInterfaces()` omite a
// `docker0` enquanto nenhum contêiner está nela (o Supabase usa a própria rede).
const bridgeGateway = () => {
  const gateway = execFileSync("docker", ["network", "inspect", "bridge", "--format", "{{(index .IPAM.Config 0).Gateway}}"], { encoding: "utf8" }).trim();
  // Com "" o `listen` escutaria em todas as interfaces.
  if (!isIPv4(gateway)) throw new Error(`gateway da bridge do Docker não é um IPv4: "${gateway}"`);
  return gateway;
};
const fakeHost = () => (process.platform === "linux" ? bridgeGateway() : "127.0.0.1");
/** `auth.errors.failed` de config/instance.ts. */
const FAILED = "Não foi possível entrar. Tente de novo.";

type Identity = { sub: string; email: string; email_verified: boolean };

// Sem estado: o `code` carrega a identidade, e o token devolvido é o próprio code.
const encode = (identity: Identity) => Buffer.from(JSON.stringify(identity)).toString("base64url");
const decode = (value: string) => JSON.parse(Buffer.from(value, "base64url").toString()) as Identity;
const person = (verified = true): Identity => {
  const email = uniqueEmail("google.falso");
  return { sub: email, email, email_verified: verified };
};

let fake: Server;
const asked: string[] = [];

test.beforeAll(async () => {
  fake = createServer((req, res) => {
    let body = "";
    req.on("data", (chunk) => (body += chunk));
    req.on("end", () => {
      const path = new URL(req.url!, "http://falso").pathname;
      asked.push(path);
      const json = (data: unknown) => res.writeHead(200, { "Content-Type": "application/json" }).end(JSON.stringify(data));
      if (path === `${FAKE_PATH}/protocol/openid-connect/token`) return json({ access_token: new URLSearchParams(body).get("code"), token_type: "bearer", expires_in: 300 });
      if (path === `${FAKE_PATH}/protocol/openid-connect/userinfo`) {
        const identity = decode(req.headers.authorization!.replace(/^bearer /i, ""));
        return json({ ...identity, name: "Pessoa Fictícia" });
      }
      return res.writeHead(404).end();
    });
  });
  await new Promise<void>((resolve) => fake.listen(FAKE_PORT, fakeHost(), resolve));
});
test.afterAll(async () => void (await new Promise((resolve) => fake.close(resolve))));

/** O primeiro salto de um redirecionamento, sem seguir. */
async function hop(url: string): Promise<URL> {
  const res = await fetch(url, { redirect: "manual" });
  const location = res.headers.get("location");
  expect(location, `sem redirecionamento (${res.status})`).toBeTruthy();
  return new URL(location!);
}

/** Começa o login como o botão faz (o PKCE nasce no app) e vai até a porta do provedor, que aqui é o falso. */
async function start(context: BrowserContext, opts: { next?: string; redirectTo?: string } = {}): Promise<string> {
  const query = opts.next ? `?next=${encodeURIComponent(opts.next)}` : "";
  const res = await context.request.get(`/auth/google${query}`, { maxRedirects: 0 });
  const authorize = new URL(res.headers().location!);
  expect(authorize.searchParams.get("provider")).toBe("google");
  expect(authorize.searchParams.get("code_challenge")).toBeTruthy();
  authorize.searchParams.set("provider", "keycloak");
  if (opts.redirectTo) authorize.searchParams.set("redirect_to", opts.redirectTo);
  const provider = await hop(authorize.toString());
  expect(provider.host).toBe(`host.docker.internal:${FAKE_PORT}`);
  return provider.searchParams.get("state")!;
}

/** A volta do provedor ao GoTrue; devolve para onde o GoTrue manda o navegador. */
const comeBack = (params: Record<string, string>) => hop(`${API}/auth/v1/callback?${new URLSearchParams(params)}`);

const sessionCookies = async (context: BrowserContext) => (await context.cookies()).filter((c) => /^sb-.+-auth-token(\.\d+)?$/.test(c.name));

/** O que prova que o login deu certo: há sessão e o app leva à primeira tela de quem acabou de chegar. */
async function expectSignedIn(page: Page): Promise<void> {
  await expect(page).toHaveURL(/\/termo(\?.*)?$/);
  expect((await sessionCookies(page.context())).length).toBeGreaterThan(0);
}

async function expectNoSession(page: Page): Promise<void> {
  expect(await sessionCookies(page.context())).toEqual([]);
  await page.goto("/inicio");
  await expect(page).toHaveURL(/\/entrar/);
}

async function expectClearFailure(page: Page): Promise<void> {
  // O que vier depois de `#` é do GoTrue e o navegador o carrega pelos redirecionamentos; o servidor não o recebe.
  await expect(page).toHaveURL(/\/entrar\?erro=failed(#.*)?$/);
  await expect(page.getByRole("alert").filter({ hasText: FAILED })).toBeVisible();
  await expectNoSession(page);
}

test("e-mail fora da lista de autorizados: não entra no app, vai para a lista de espera", async ({ page, context }) => {
  const identity = person();
  const state = await start(context);
  const back = await comeBack({ state, code: encode(identity) });
  expect(back.pathname).toBe("/auth/callback");
  // A mensagem leva o retorno do GoTrue: se ele não alcançar o provedor falso, o motivo aparece no CI.
  expect(asked, back.search).toContain(`${FAKE_PATH}/protocol/openid-connect/userinfo`);
  await page.goto(back.toString());
  // Existe sessão (ADR 0008 §1: é com ela que a pessoa baixa ou apaga os dados), mas o app não abre: termo, perfil e espera.
  await acceptTermIfAsked(page);
  await expect(page).toHaveURL(/\/conta\/dados$/);
  await page.getByLabel("Seu nome").fill("Pessoa Fictícia Fora");
  await page.getByLabel("Seu WhatsApp, com DDD").fill(uniquePhone());
  await chooseCity(page, "Osasco");
  await page.getByRole("button", { name: "Salvar meus dados" }).click();
  await expect(page).toHaveURL(/\/espera$/);
  for (const path of ["/inicio", "/casa", "/conta/contato"]) {
    await page.goto(path);
    await expect(page).toHaveURL(/\/espera$/);
  }
});

test("cancelar na tela do provedor: volta com mensagem e sem sessão", async ({ page, context }) => {
  const state = await start(context);
  const back = await comeBack({ state, error: "access_denied", error_description: "cancelado-na-tela" });
  expect(back.pathname).toBe("/auth/callback");
  expect(back.searchParams.get("error")).toBe("access_denied");
  expect(back.searchParams.has("code")).toBe(false);
  await page.goto(back.toString());
  await expectClearFailure(page);
  // O texto que veio de fora não aparece na tela.
  await expect(page.getByText("cancelado-na-tela")).toHaveCount(0);

  // O mesmo erro chegando à raiz do site: frase fixa em /entrar, query fora da URL e nada do texto dela.
  await page.goto("/?error=access_denied&error_description=cancelado-na-tela");
  await expect(page).toHaveURL(/\/entrar\?erro=failed$/);
  await expect(page.getByRole("alert").filter({ hasText: FAILED })).toBeVisible();
  await expect(page.getByText("cancelado-na-tela")).toHaveCount(0);
  await expectNoSession(page);
});

test("state forjado ou já usado: o GoTrue recusa, não chama o provedor e não nasce sessão", async ({ page, context }) => {
  const used = await start(context);
  expect((await comeBack({ state: used, code: encode(person()) })).searchParams.has("code")).toBe(true);
  for (const [state, reason] of [["state-forjado", "bad_oauth_state"], [used, "flow_state_already_used"]] as const) {
    const calls = asked.length;
    const back = await comeBack({ state, code: encode(person()) });
    expect(back.searchParams.has("code")).toBe(false);
    expect(back.searchParams.get("error_code")).toBe(reason);
    expect(asked).toHaveLength(calls);
    // Sem `state` válido o GoTrue não sabe de onde a pessoa veio: manda para a raiz do site. O app leva a /entrar com a
    // frase fixa, tira a query e não repete o texto dela.
    expect(back.pathname).toBe("/");
    await page.goto(`${back.pathname}${back.search}&error_description=texto-de-fora`);
    await expect(page).toHaveURL(/\/entrar\?erro=failed(#.*)?$/);
    await expect(page.getByRole("alert").filter({ hasText: FAILED })).toBeVisible();
    await expect(page.getByText("texto-de-fora")).toHaveCount(0);
    await expectNoSession(page);
  }
});

test("code reutilizado: o segundo uso não abre sessão, nem com o mesmo verificador PKCE", async ({ browser }) => {
  const first = await browser.newContext();
  const state = await start(first);
  const verifier = await first.cookies();
  const back = await comeBack({ state, code: encode(person()) });
  const page = await first.newPage();
  await page.goto(back.toString());
  await expectSignedIn(page);
  await first.close();

  const second = await browser.newContext();
  await second.addCookies(verifier);
  const again = await second.newPage();
  await again.goto(back.toString());
  await expectClearFailure(again);
  await second.close();
});

test("PKCE: o code sem o verificador, ou com o de outro login, não abre sessão", async ({ browser }) => {
  const owner = await browser.newContext();
  const back = await comeBack({ state: await start(owner), code: encode(person()) });
  await owner.close();

  const bare = await browser.newContext();
  const barePage = await bare.newPage();
  await barePage.goto(back.toString());
  await expectClearFailure(barePage);
  await bare.close();

  const other = await browser.newContext();
  await start(other);
  const otherPage = await other.newPage();
  await otherPage.goto(back.toString());
  await expectClearFailure(otherPage);
  await other.close();
});

test("redirect fora da allowlist: nem o GoTrue nem o app mandam a pessoa para fora", async ({ page, context, baseURL }) => {
  const outside = "https://fora.exemplo.invalid/roubo";
  const app = new URL(baseURL!);
  // `redirect_to` adulterado no caminho para o GoTrue: o code não vai para o endereço de fora.
  const state = await start(context, { redirectTo: outside });
  const back = await comeBack({ state, code: encode(person()) });
  // Volta para uma origem da allowlist de supabase/config.toml: o próprio app ou o `site_url` (3000).
  expect([app.origin, "http://127.0.0.1:3000"]).toContain(back.origin);

  // `next` de fora no início do login: o retorno continua no app.
  const nextState = await start(context, { next: outside });
  const nextBack = await comeBack({ state: nextState, code: encode(person()) });
  expect(nextBack.origin).toBe(app.origin);
  await page.goto(nextBack.toString());
  await expectSignedIn(page);
  expect(new URL(page.url()).origin).toBe(app.origin);
});

test("conta do provedor com e-mail não verificado: não abre sessão", async ({ page, context }) => {
  const state = await start(context);
  const back = await comeBack({ state, code: encode(person(false)) });
  expect(back.searchParams.has("code")).toBe(false);
  expect(back.searchParams.get("error_code")).toBe("provider_email_needs_verification");
  await page.goto(back.toString());
  await expectClearFailure(page);
});
