import AxeBuilder from "@axe-core/playwright";
import { expect, test, type Page } from "@playwright/test";
import { giveHouse } from "./give-house";
import { uniqueEmail } from "./unique-email";
import { TERM_VERSION } from "./term-version";

// Participação anterior no programa (#397) contra um Supabase local: a pessoa declara os anos (cada um fica pendente), a coordenação
// nacional decide ANO A ANO na fila (aprova um, recusa outro), a pessoa vê a situação de cada ano e a contagem só dos aprovados,
// e quem não é da nacional recebe 404 na fila. Para rodar localmente, com o banco de pé:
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
  const email = uniqueEmail(`academia.${tag}`);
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
  await admin("/rest/v1/consent_acceptances", { method: "POST", headers: { Prefer: "return=minimal" }, body: JSON.stringify({ user_id: user.id, version: TERM_VERSION }) });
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
const itemYear = (page: Page, id: string, year: number) => item(page, id).locator(`[data-testid="academy-queue-year"][data-year="${year}"]`);
const year = (page: Page, value: number) => page.locator(`[data-testid="academy-year"][data-year="${value}"]`);

test("a nacional decide ano a ano: aprova 2021 e recusa 2023; a pessoa vê cada ano; ano novo entra pendente e o decidido mantém a decisão", async ({ browser }) => {
  test.setTimeout(180_000);
  const person = await createPerson("pessoa");
  const national = await createPerson("nacional");
  await makeManager(national.id, "br");

  const personContext = await browser.newContext();
  const personPage = await personContext.newPage();
  await signIn(personPage, person.email);
  await personPage.goto("/participacao");
  await personPage.getByLabel("Sim", { exact: true }).check();
  await personPage.getByLabel("2021 · 1ª Turma", { exact: true }).check();
  await personPage.getByLabel("2023 · 3ª Turma", { exact: true }).check();
  await personPage.getByRole("button", { name: "Salvar" }).click();
  await expect(year(personPage, 2021)).toHaveAttribute("data-state", "pending");
  await expect(year(personPage, 2023)).toHaveAttribute("data-state", "pending");
  await expect(personPage.getByTestId("academy-approved-count")).toHaveText("0");

  const nationalContext = await browser.newContext();
  const nationalPage = await nationalContext.newPage();
  await signIn(nationalPage, national.email);
  await nationalPage.goto("/coordenacao/participacao");
  await expect(item(nationalPage, person.id)).toHaveCount(1);
  await expect(itemYear(nationalPage, person.id, 2021)).toContainText("2021 · 1ª Turma");
  await itemYear(nationalPage, person.id, 2021).getByRole("button", { name: "Aprovar" }).click();
  await expect(itemYear(nationalPage, person.id, 2021)).toHaveCount(0);
  // Decidiu um ano; o outro continua pendente e a pessoa continua na fila.
  await expect(itemYear(nationalPage, person.id, 2023)).toHaveCount(1);
  await itemYear(nationalPage, person.id, 2023).getByRole("button", { name: "Recusar" }).click();
  await expect(item(nationalPage, person.id)).toHaveCount(0);

  // Busca por turma (#519): sozinha, só o ano confirmado conta (o recusado não), e "qualquer turma" acha também.
  const found = nationalPage.locator(`[data-testid="person-result"][data-person-id="${person.id}"]`);
  await nationalPage.goto("/coordenacao/pessoas");
  await nationalPage.getByText("Mais filtros").click();
  await nationalPage.getByLabel("2021 · 1ª Turma", { exact: true }).check();
  await nationalPage.getByRole("button", { name: "Buscar pessoas" }).click();
  await expect(nationalPage).toHaveURL(/[?&]t=2021/);
  await expect(found).toHaveCount(1);
  const { violations } = await new AxeBuilder({ page: nationalPage }).withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa"]).analyze();
  expect(violations.map((v) => `${v.id}: ${v.nodes.map((n) => n.target.join(" ")).join(", ")}`)).toEqual([]);
  await nationalPage.goto("/coordenacao/pessoas?t=2023");
  await expect(nationalPage.getByText("Ninguém encontrado no seu escopo com esses critérios.")).toBeVisible();
  await nationalPage.goto("/coordenacao/pessoas?t=todas");
  await expect(nationalPage.getByLabel("Qualquer turma")).toBeChecked();
  // A lista é paginada e outros testes deixam gente confirmada: aqui basta a busca responder com resultado.
  await expect(nationalPage.getByTestId("person-result").first()).toBeVisible();
  await personPage.goto("/participacao");
  await expect(year(personPage, 2021)).toHaveAttribute("data-state", "approved");
  await expect(year(personPage, 2023)).toHaveAttribute("data-state", "refused");
  // "Quantas vezes" conta só os anos aprovados.
  await expect(personPage.getByTestId("academy-approved-count")).toHaveText("1");

  // Ano novo entra pendente; os anos já decididos que continuam marcados mantêm a decisão.
  await personPage.getByLabel("2024 · 4ª Turma", { exact: true }).check();
  await personPage.getByRole("button", { name: "Salvar" }).click();
  await expect(year(personPage, 2024)).toHaveAttribute("data-state", "pending");
  await expect(year(personPage, 2021)).toHaveAttribute("data-state", "approved");
  await expect(year(personPage, 2023)).toHaveAttribute("data-state", "refused");
  await nationalPage.goto("/coordenacao/participacao");
  await expect(itemYear(nationalPage, person.id, 2024)).toHaveCount(1);
  await expect(itemYear(nationalPage, person.id, 2021)).toHaveCount(0);

  // Ano retirado sai; "Não" limpa tudo.
  await personPage.getByLabel("2024 · 4ª Turma", { exact: true }).uncheck();
  await personPage.getByRole("button", { name: "Salvar" }).click();
  await expect(year(personPage, 2024)).toHaveCount(0);
  await personPage.getByLabel("Não", { exact: true }).check();
  await personPage.getByRole("button", { name: "Salvar" }).click();
  await expect(personPage.locator('[data-testid="academy-year"]')).toHaveCount(0);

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
