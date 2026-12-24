import AxeBuilder from "@axe-core/playwright";
import { expect, test, type Page } from "@playwright/test";
import { giveHouse } from "./give-house";
import { uniqueEmail } from "./unique-email";
import { TERM_VERSION } from "./term-version";

// Catálogo de habilidades (#25): a coordenação nacional cria, renomeia e mescla; contra um Supabase local. Para rodar localmente, com o banco de pé:
//   E2E_LIVE_SUPABASE_URL=<API_URL> E2E_LIVE_ANON_KEY=<ANON_KEY> \
//   E2E_LIVE_SERVICE_ROLE_KEY=<SERVICE_ROLE_KEY> npm run test:e2e -- skill-catalog-live
const API = process.env.E2E_LIVE_SUPABASE_URL;
const SERVICE = process.env.E2E_LIVE_SERVICE_ROLE_KEY;
test.skip(!API || !SERVICE, "precisa do Supabase local e da chave service_role");

const SAO_PAULO = 3550308;

const admin = (path: string, init: RequestInit = {}) =>
  fetch(`${API}${path}`, {
    ...init,
    headers: { apikey: SERVICE!, Authorization: `Bearer ${SERVICE}`, "Content-Type": "application/json", ...init.headers },
  });

async function createPerson(tag: string): Promise<{ id: string; email: string }> {
  const email = uniqueEmail(`hab.${tag}`);
  const user = await (await admin("/auth/v1/admin/users", { method: "POST", body: JSON.stringify({ email, email_confirm: true }) })).json();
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

async function makeRootManager(personId: string): Promise<void> {
  const [unit] = await (await admin("/rest/v1/units?path=eq.br&select=id")).json();
  const res = await admin("/rest/v1/role_assignments", {
    method: "POST",
    headers: { Prefer: "return=minimal" },
    body: JSON.stringify({ profile_id: personId, role: "manager", unit_id: unit.id }),
  });
  expect(res.status).toBe(201);
}

async function signIn(page: Page, email: string): Promise<void> {
  const link = await (await admin("/auth/v1/admin/generate_link", { method: "POST", body: JSON.stringify({ type: "magiclink", email }) })).json();
  await page.goto(`/auth/confirmar?token_hash=${link.hashed_token ?? link.properties?.hashed_token}&type=email`);
  await page.getByRole("button", { name: "Entrar" }).click();
  await expect(page).toHaveURL(/\/(inicio|casa)$/);
}

const skillsByName = async (name: string) =>
  (await (await admin(`/rest/v1/skills?name=eq.${encodeURIComponent(name)}&select=id,category,active`)).json()) as { id: string; category: string; active: boolean }[];

test("a coordenação nacional cria, renomeia e mescla; quem não é nacional recebe 404", async ({ browser }) => {
  test.setTimeout(120_000);
  const root = await createPerson("raiz-cat");
  const person = await createPerson("comum-cat");
  await makeRootManager(root.id);
  const stamp = Date.now();
  // Nomes só deste spec (o de sugestões cria "Cestaria <ms>" em paralelo e o mesmo milissegundo colidia), sem acento:
  // o nome repetido em maiúsculas abaixo precisa dar "já existe" também no banco do CI.
  const first = `Cestaria cat ${stamp}`;
  const second = `Cesteiro cat ${stamp}`;
  const renamed = `Cestaria de palha cat ${stamp}`;

  const personContext = await browser.newContext();
  const personPage = await personContext.newPage();
  await signIn(personPage, person.email);
  expect((await personPage.goto("/coordenacao/habilidades/catalogo"))?.status()).toBe(404);
  await personContext.close();

  const context = await browser.newContext();
  const page = await context.newPage();
  await signIn(page, root.email);
  await page.goto("/coordenacao/habilidades/catalogo");
  for (const name of [first, second]) {
    const form = page.getByTestId("create");
    await form.locator("summary").click(); // B4: recolhido
    await form.getByLabel("Nome").fill(name);
    await form.getByLabel("Grupo").fill("Ofícios do teste");
    await form.getByRole("button", { name: "Criar habilidade" }).click();
    await expect(page.getByText("Mudança registrada.")).toBeVisible();
    // O aviso da criação anterior ainda está na tela: a linha nova é que mostra que esta terminou.
    await expect(page.locator(`[data-testid="catalog-skill"][data-name="${name}"]`)).toHaveCount(1);
  }
  // Nome repetido (sem caixa) é recusado.
  const create = page.getByTestId("create");
  await create.locator("summary").click();
  await create.getByLabel("Nome").fill(first.toUpperCase());
  await create.getByLabel("Grupo").fill("Ofícios do teste");
  await create.getByRole("button", { name: "Criar habilidade" }).click();
  // O texto do erro, não só o papel "alert" (o anúncio de rota do Next também é um alert e já está na tela).
  await expect(page.getByRole("alert").filter({ hasText: "já existe" })).toBeVisible();

  // Os grupos vêm recolhidos (#406): o filtro pelo grupo abre o do teste, e volta preenchido depois de cada ação.
  await page.getByLabel("Filtrar por nome ou grupo").fill("ofícios do teste");

  // Renomear.
  let row = page.locator(`[data-testid="catalog-skill"][data-name="${first}"]`);
  await row.getByLabel("Nome", { exact: true }).fill(renamed);
  await row.getByRole("button", { name: "Renomear", exact: true }).click();
  // O aviso "Mudança registrada." já estava na tela antes da ação: espera o banco, não o aviso.
  await expect.poll(async () => (await skillsByName(renamed)).length).toBe(1);
  // E a tela: só quando a linha volta com o nome novo a ação terminou; antes disso, o próximo envio corre com ela.
  await expect(page.locator(`[data-testid="catalog-skill"][data-name="${renamed}"]`)).toBeVisible();

  // Mesclar a segunda na renomeada: a segunda fica desativada.
  row = page.locator(`[data-testid="catalog-skill"][data-name="${second}"]`);
  // Destino que não existe: erro ligado ao campo daquela linha, e a tela sem violações de acessibilidade.
  await row.getByLabel(/Mesclar nesta habilidade/).fill(`${renamed} que não existe`);
  await row.getByRole("button", { name: "Mesclar" }).click();
  await expect(page.getByRole("alert").filter({ hasText: "Mesclagem inválida" })).toBeVisible();
  await expect(row.getByLabel(/Mesclar nesta habilidade/)).toHaveAccessibleDescription(/Mesclagem inválida/);
  const { violations } = await new AxeBuilder({ page }).withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa"]).analyze();
  expect(violations.map((v) => `${v.id}: ${v.nodes.slice(0, 5).map((n) => n.target.join(" ")).join(", ")}`)).toEqual([]);
  await row.getByLabel(/Mesclar nesta habilidade/).fill(renamed);
  await row.getByRole("button", { name: "Mesclar" }).click();
  await expect.poll(async () => (await skillsByName(second))[0]?.active).toBe(false);
  expect((await skillsByName(renamed))[0]).toMatchObject({ active: true });
  await context.close();
});
