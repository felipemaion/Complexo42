import { expect, test, type Page } from "@playwright/test";
import { giveHouse } from "./give-house";

// Participação anterior no programa (#397) contra um Supabase local: a pessoa declara os anos (fica pendente), a coordenação
// nacional aprova na fila, a pessoa vê "aprovada", alterar os anos volta a pendente, e quem não é da nacional recebe 404 na
// fila. Para rodar localmente, com o banco de pé:
//   E2E_LIVE_SUPABASE_URL=<API_URL> E2E_LIVE_ANON_KEY=<ANON_KEY> \
//   E2E_LIVE_SERVICE_ROLE_KEY=<SERVICE_ROLE_KEY> npm run test:e2e -- academy-live
const API = process.env.E2E_LIVE_SUPABASE_URL;
const SERVICE = process.env.E2E_LIVE_SERVICE_ROLE_KEY;
test.skip(!API || !SERVICE, "precisa do Supabase local e da chave service_role");

const SAO_PAULO = 3550308;

const admin = (path: string, init: RequestInit = {}) =>
  fetch(`${API}${path}`, {
    ...init,
    headers: { apikey: SERVICE!, Authorization: `Bearer ${SERVICE}`, "Content-Type": "application/json", ...init.headers },
  });

async function unitId(path: string): Promise<string> {
  const [unit] = await (await admin(`/rest/v1/units?path=eq.${path}&select=id`)).json();
  return unit.id;
}

async function createPerson(tag: string): Promise<{ id: string; email: string }> {
  const email = `academia.${tag}.${Date.now()}@exemplo.org`;
  const password = `Academia-${tag}-${Date.now()}-teste-longa`;
  const user = await (await admin("/auth/v1/admin/users", { method: "POST", body: JSON.stringify({ email, password, email_confirm: true }) })).json();
  const res = await admin("/rest/v1/profiles", {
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
  expect(res.status).toBe(201);
  await giveHouse(admin, user.id);
  await admin("/rest/v1/consent_acceptances", { method: "POST", headers: { Prefer: "return=minimal" }, body: JSON.stringify({ user_id: user.id, version: "v1" }) });
  return { id: user.id, email };
}

async function makeManager(personId: string, path: string): Promise<void> {
  const res = await admin("/rest/v1/role_assignments", {
    method: "POST",
    headers: { Prefer: "return=minimal" },
    body: JSON.stringify({ profile_id: personId, role: "manager", unit_id: await unitId(path) }),
  });
  expect(res.status).toBe(201);
}

async function signIn(page: Page, email: string): Promise<void> {
  const link = await (await admin("/auth/v1/admin/generate_link", { method: "POST", body: JSON.stringify({ type: "magiclink", email }) })).json();
  await page.goto(`/auth/confirmar?token_hash=${link.hashed_token ?? link.properties?.hashed_token}&type=email`);
  await page.getByRole("button", { name: "Entrar" }).click();
  await expect(page).toHaveURL(/\/(inicio|casa)$/);
}

const item = (page: Page, id: string) => page.locator(`[data-testid="academy-item"][data-profile-id="${id}"]`);

test("a pessoa declara, a nacional aprova, a pessoa vê aprovada e, ao alterar os anos, volta a pendente", async ({ browser }) => {
  test.setTimeout(180_000);
  const person = await createPerson("pessoa");
  const national = await createPerson("nacional");
  await makeManager(national.id, "br");

  const personContext = await browser.newContext();
  const personPage = await personContext.newPage();
  await signIn(personPage, person.email);
  await personPage.goto("/perfil/participacao");
  await personPage.getByLabel("Sim", { exact: true }).check();
  await personPage.getByLabel("2021", { exact: true }).check();
  await personPage.getByLabel("2023", { exact: true }).check();
  await personPage.getByRole("button", { name: "Salvar" }).click();
  await expect(personPage.getByTestId("academy-state")).toHaveAttribute("data-state", "pending");

  const nationalContext = await browser.newContext();
  const nationalPage = await nationalContext.newPage();
  await signIn(nationalPage, national.email);
  await nationalPage.goto("/coordenacao/participacao");
  const row = item(nationalPage, person.id);
  await expect(row).toHaveCount(1);
  await expect(row).toContainText("2021");
  await expect(row).toContainText("2023");
  await row.getByRole("button", { name: "Aprovar" }).click();
  await expect(item(nationalPage, person.id)).toHaveCount(0);

  await personPage.goto("/perfil/participacao");
  await expect(personPage.getByTestId("academy-state")).toHaveAttribute("data-state", "approved");

  // Alterar os anos depois de aprovada volta a pendente; salvar os mesmos anos não muda nada.
  await personPage.getByLabel("2024", { exact: true }).check();
  await personPage.getByRole("button", { name: "Salvar" }).click();
  await expect(personPage.getByTestId("academy-state")).toHaveAttribute("data-state", "pending");
  await nationalPage.goto("/coordenacao/participacao");
  await expect(item(nationalPage, person.id)).toHaveCount(1);
  await item(nationalPage, person.id).getByRole("button", { name: "Recusar" }).click();
  await expect(item(nationalPage, person.id)).toHaveCount(0);
  await personPage.goto("/perfil/participacao");
  await expect(personPage.getByTestId("academy-state")).toHaveAttribute("data-state", "refused");

  // "Não" limpa tudo.
  await personPage.getByLabel("Não", { exact: true }).check();
  await personPage.getByRole("button", { name: "Salvar" }).click();
  await expect(personPage.getByTestId("academy-state")).toHaveCount(0);

  await personContext.close();
  await nationalContext.close();
});

test("quem não é da coordenação nacional recebe 404 na fila", async ({ browser }) => {
  const plain = await createPerson("comum");
  const context = await browser.newContext();
  const page = await context.newPage();
  await signIn(page, plain.email);
  expect((await page.goto("/coordenacao/participacao"))?.status()).toBe(404);
  await context.close();
});
