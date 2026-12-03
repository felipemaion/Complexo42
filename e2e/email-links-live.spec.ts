import { execFileSync } from "node:child_process";
import { expect, test, type APIRequestContext, type Browser } from "@playwright/test";
import { acceptTermIfAsked } from "./accept-term";
import { chooseCity } from "./choose-city";
import { uniqueEmail, uniquePhone } from "./unique-email";

// Os links de e-mail que não saem da tela do app (#450): convite e troca de e-mail, com o GoTrue de verdade enviando e o
// Mailpit recebendo, sem JavaScript. Entrada e recuperação estão em auth-live e password-live. Confere também que o log
// do GoTrue não grava nenhum dos tokens.
//   E2E_LIVE_SUPABASE_URL=<API_URL> E2E_LIVE_ANON_KEY=<ANON_KEY> E2E_LIVE_SERVICE_ROLE_KEY=<SERVICE_ROLE_KEY> \
//   E2E_MAILPIT_URL=<MAILPIT_URL> E2E_LIVE_DB_CONTAINER=<contêiner do banco> npm run test:e2e -- email-links-live
const API = process.env.E2E_LIVE_SUPABASE_URL;
const ANON = process.env.E2E_LIVE_ANON_KEY;
const SERVICE = process.env.E2E_LIVE_SERVICE_ROLE_KEY;
const MAILPIT = process.env.E2E_MAILPIT_URL;
const DB = process.env.E2E_LIVE_DB_CONTAINER;
test.skip(!API || !ANON || !SERVICE || !MAILPIT || !DB, "precisa do Supabase local, das chaves, do Mailpit e de E2E_LIVE_DB_CONTAINER");
test.describe.configure({ mode: "serial" });

const tokens: string[] = [];

const auth = (path: string, init: { method: string; body: unknown; bearer?: string }) =>
  fetch(`${API}/auth/v1${path}`, {
    method: init.method,
    headers: { apikey: init.bearer ? ANON! : SERVICE!, Authorization: `Bearer ${init.bearer ?? SERVICE}`, "Content-Type": "application/json" },
    body: JSON.stringify(init.body),
  });

/** O link do e-mail mais novo para o endereço. */
async function mailedLink(request: APIRequestContext, address: string): Promise<string> {
  let link = "";
  await expect
    .poll(async () => {
      const found = await (await request.get(`${MAILPIT}/api/v1/search?query=${encodeURIComponent(`to:"${address}"`)}`)).json();
      const id = found.messages?.[0]?.ID;
      if (!id) return false;
      const message = await (await request.get(`${MAILPIT}/api/v1/message/${id}`)).json();
      link = /href="([^"]*token_hash=[^"]*)"/.exec(message.HTML)?.[1]?.replaceAll("&amp;", "&") ?? "";
      return link !== "";
    }, { timeout: 5_000 })
    .toBe(true);
  tokens.push(new URL(link).searchParams.get("token_hash")!);
  return link;
}

/** Abre o link num navegador novo, sem JavaScript, e toca em "Entrar". O endereço do app é o do teste. */
async function openAndEnter(browser: Browser, link: string, baseURL: string) {
  const context = await browser.newContext({ javaScriptEnabled: false, baseURL });
  const page = await context.newPage();
  const url = new URL(link);
  expect(url.pathname).toBe("/auth/confirmar");
  await page.goto(`${url.pathname}${url.search}`);
  await expect(page).toHaveURL(`${baseURL}/auth/confirmar`);
  await page.getByRole("button", { name: "Entrar" }).click();
  return { page, context };
}

/** Convida e devolve o link. Recém-subido, o GoTrue ainda pode mandar o modelo padrão enquanto busca o nosso: tenta de novo. */
async function invite(request: APIRequestContext): Promise<{ id: string; link: string }> {
  let result = { id: "", link: "" };
  await expect(async () => {
    const email = uniqueEmail("convite");
    const invited = await auth("/invite", { method: "POST", body: { email } });
    expect(invited.status).toBe(200);
    result = { id: (await invited.json()).id, link: await mailedLink(request, email) };
  }).toPass({ timeout: 40_000, intervals: [5_000] });
  return result;
}

test("convite: o link do e-mail entra pelo /auth/confirmar (#450)", async ({ browser, request, baseURL }) => {
  test.setTimeout(60_000);
  const { id, link } = await invite(request);
  expect(new URL(link).searchParams.get("type")).toBe("invite");
  const { page, context } = await openAndEnter(browser, link, baseURL!);
  await expect(page).not.toHaveURL(/\/(auth|entrar)/);
  const user = await (await fetch(`${API}/auth/v1/admin/users/${id}`, { headers: { apikey: SERVICE!, Authorization: `Bearer ${SERVICE}` } })).json();
  expect(user.last_sign_in_at).toBeTruthy();
  await context.close();
});

test("convite não fura a lista de autorizados: quem não está nela fica em espera (#26, #450)", async ({ browser, request, baseURL }) => {
  test.setTimeout(60_000);
  const { link } = await invite(request);
  const context = await browser.newContext({ baseURL });
  const page = await context.newPage();
  const url = new URL(link);
  await page.goto(`${url.pathname}${url.search}`);
  await page.getByRole("button", { name: "Entrar" }).click();
  await acceptTermIfAsked(page);
  await page.getByLabel("Seu nome").fill("Pessoa Convidada Fora Da Lista");
  await page.getByLabel("Seu WhatsApp, com DDD").fill(uniquePhone());
  await chooseCity(page, "São Paulo");
  await page.getByRole("button", { name: "Salvar meus dados" }).click();
  await expect(page).toHaveURL(`${baseURL}/espera`);
  await page.goto("/inicio");
  await expect(page).toHaveURL(`${baseURL}/espera`);
  await context.close();
});

test("troca de e-mail: o primeiro link avisa que falta o outro, e o segundo conclui (#450)", async ({ browser, request, baseURL }) => {
  const [before, after] = [uniqueEmail("troca.antes"), uniqueEmail("troca.depois")];
  const password = `Troca-${Date.now()}-teste-longa`;
  const { id } = await (await auth("/admin/users", { method: "POST", body: { email: before, password, email_confirm: true } })).json();
  const session = await (await fetch(`${API}/auth/v1/token?grant_type=password`, { method: "POST", headers: { apikey: ANON!, "Content-Type": "application/json" }, body: JSON.stringify({ email: before, password }) })).json();
  expect((await auth("/user", { method: "PUT", body: { email: after }, bearer: session.access_token })).status).toBe(200);
  const links = [await mailedLink(request, after), await mailedLink(request, before)];
  for (const link of links) expect(new URL(link).searchParams.get("type")).toBe("email_change");
  const current = async () => (await (await fetch(`${API}/auth/v1/admin/users/${id}`, { headers: { apikey: SERVICE!, Authorization: `Bearer ${SERVICE}` } })).json()).email;

  const first = await openAndEnter(browser, links[0]!, baseURL!);
  await expect(first.page.getByRole("status")).toContainText("Falta confirmar o link enviado ao outro e-mail");
  expect(await current()).toBe(before);
  expect((await first.context.cookies()).filter((c) => c.name.startsWith("sb-"))).toEqual([]);
  await first.context.close();

  const second = await openAndEnter(browser, links[1]!, baseURL!);
  await expect(second.page).not.toHaveURL(/\/(auth|entrar)/);
  expect(await current()).toBe(after);
  await second.context.close();
});

test("o log do GoTrue não grava o token dos links, nem na query nem no referer (#450)", () => {
  const container = DB!.replace("supabase_db_", "supabase_auth_");
  const logs = execFileSync("sh", ["-c", `docker logs ${JSON.stringify(container)} 2>&1`], { encoding: "utf8", maxBuffer: 64 * 1024 * 1024 });
  // Controle: o log tem as conferências de link; sem isto a ausência abaixo não provaria nada.
  expect(logs).toContain('"path":"/verify"');
  expect(tokens.length).toBeGreaterThanOrEqual(4);
  for (const token of tokens) expect(logs.includes(token), `token no log: ${token.slice(0, 6)}…`).toBe(false);
});
