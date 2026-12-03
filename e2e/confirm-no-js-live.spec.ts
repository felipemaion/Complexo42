import { expect, test, type Page } from "@playwright/test";
import { uniqueEmail } from "./unique-email";

// O link mágico sem JavaScript (#422), com o Auth de verdade: o botão "Entrar" conclui o login.
//   E2E_LIVE_SUPABASE_URL=<API_URL> E2E_LIVE_ANON_KEY=<ANON_KEY> \
//   E2E_LIVE_SERVICE_ROLE_KEY=<SERVICE_ROLE_KEY> npm run test:e2e -- confirm-no-js-live
const API = process.env.E2E_LIVE_SUPABASE_URL;
const SERVICE = process.env.E2E_LIVE_SERVICE_ROLE_KEY;
test.skip(!API || !SERVICE, "precisa do Supabase local e da chave service_role");
test.use({ javaScriptEnabled: false });

const admin = (path: string, body: unknown) =>
  fetch(`${API}${path}`, { method: "POST", headers: { apikey: SERVICE!, Authorization: `Bearer ${SERVICE}`, "Content-Type": "application/json" }, body: JSON.stringify(body) });

test("sem JavaScript, o link mágico entra no app e a sessão vale na página seguinte", async ({ page }) => {
  const email = uniqueEmail("sem.js");
  expect((await admin("/auth/v1/admin/users", { email, password: `SemJs-${Date.now()}-teste-longa`, email_confirm: true })).status).toBe(200);
  const link = await (await admin("/auth/v1/admin/generate_link", { type: "magiclink", email })).json();
  await page.goto(`/auth/confirmar?token_hash=${link.hashed_token ?? link.properties?.hashed_token}&type=email`);
  // O token já saiu da URL: o botão entra só com o cookie.
  await expect(page).toHaveURL(/\/auth\/confirmar$/);
  const [response] = await Promise.all([page.waitForResponse((r) => r.request().method() === "POST"), page.getByRole("button", { name: "Entrar" }).click()]);
  expect(response.status()).toBe(303);
  // Quem acabou de nascer vai para o primeiro passo de dentro (termo ou cadastro), nunca de volta ao login.
  await expect(page).not.toHaveURL(/\/(auth|entrar)/);
  await page.reload();
  await expect(page).not.toHaveURL(/\/(auth|entrar)/);
});

async function personWithLink(tag: string): Promise<{ id: string; token: string }> {
  const email = uniqueEmail(tag);
  const user = await (await admin("/auth/v1/admin/users", { email, password: `SemJs-${Date.now()}-teste-longa`, email_confirm: true })).json();
  const link = await (await admin("/auth/v1/admin/generate_link", { type: "magiclink", email })).json();
  return { id: user.id, token: link.hashed_token ?? link.properties?.hashed_token };
}

/** Quando a pessoa entrou de verdade; vazio enquanto o link dela não foi gasto num login. */
async function lastSignIn(id: string): Promise<string | undefined> {
  const res = await fetch(`${API}/auth/v1/admin/users/${id}`, { headers: { apikey: SERVICE!, Authorization: `Bearer ${SERVICE}` } });
  return (await res.json()).last_sign_in_at ?? undefined;
}

const confirmUrl = (token: string) => `/auth/confirmar?token_hash=${token}&type=email`;
const enter = (page: Page) => page.getByRole("button", { name: "Entrar" }).click();

test("duas abas com links diferentes: a aba de um link nunca entra na conta do outro (#422)", async ({ context }) => {
  const maria = await personWithLink("aba.maria");
  const joao = await personWithLink("aba.joao");
  const [first, second] = [await context.newPage(), await context.newPage()];
  await first.goto(confirmUrl(maria.token));
  await second.goto(confirmUrl(joao.token));
  // O cookie agora é o do segundo link: a primeira aba é recusada, e ninguém entra.
  await enter(first);
  await expect(first).toHaveURL(/\/entrar\?erro=failed/);
  expect(await lastSignIn(maria.id)).toBeUndefined();
  expect(await lastSignIn(joao.id)).toBeUndefined();
  // Aberto de novo, o próprio link entra na própria conta.
  await second.goto(confirmUrl(joao.token));
  await enter(second);
  await expect(second).not.toHaveURL(/\/(auth|entrar)/);
  expect(await lastSignIn(joao.id)).toBeDefined();
  expect(await lastSignIn(maria.id)).toBeUndefined();
});

test("cookie trocado depois de a página carregar: o Entrar é recusado e a conta do outro não abre (#422)", async ({ page, context }) => {
  const victim = await personWithLink("troca.vitima");
  const other = await personWithLink("troca.outra");
  await page.goto(confirmUrl(victim.token));
  const [cookie] = (await context.cookies()).filter((c) => c.name === "magic_link");
  await context.addCookies([{ ...cookie!, value: `email.${other.token}.0f8fad5b-d9cb-469f-a165-70867728950e` }]);
  await enter(page);
  await expect(page).toHaveURL(/\/entrar\?erro=failed/);
  expect(await lastSignIn(other.id)).toBeUndefined();
  expect(await lastSignIn(victim.id)).toBeUndefined();
  expect((await context.cookies()).filter((c) => c.name === "magic_link")).toEqual([]);
  await page.goto("/inicio");
  await expect(page).toHaveURL(/\/entrar/);
});
