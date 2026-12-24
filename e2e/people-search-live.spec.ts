import { createCipheriv, randomBytes } from "node:crypto";
import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import AxeBuilder from "@axe-core/playwright";
import { expect, test, type Page } from "@playwright/test";
import { giveHouse } from "./give-house";
import { exampleEmail, uniqueEmail } from "./unique-email";
import { TERM_VERSION } from "./term-version";

// Busca de pessoas por nome e por e-mail (#420) contra um Supabase local, SEM JavaScript: nome parcial sem acento só no
// escopo, e-mail exato com a mesma resposta vazia fora do escopo, 404 para quem não é gestor, auditoria e log sem o termo.
//   E2E_LIVE_SUPABASE_URL=<API_URL> E2E_LIVE_ANON_KEY=<ANON_KEY> \
//   E2E_LIVE_SERVICE_ROLE_KEY=<SERVICE_ROLE_KEY> npm run test:e2e -- people-search-live
const API = process.env.E2E_LIVE_SUPABASE_URL;
const SERVICE = process.env.E2E_LIVE_SERVICE_ROLE_KEY;
test.skip(!API || !SERVICE, "precisa do Supabase local e da chave service_role");

const SAO_PAULO = 3550308;

/** O formato do ADR 0003 §3, com a mesma chave de teste do app (playwright.config.ts). */
function encryptName(name: string, rowId: string): string {
  const iv = randomBytes(12);
  const cipher = createCipheriv("aes-256-gcm", Buffer.from(process.env.E2E_FIELD_ENCRYPTION_KEY!, "base64"), iv);
  cipher.setAAD(Buffer.from(`profiles.display_name_enc.${rowId}`));
  const body = Buffer.concat([cipher.update(name, "utf8"), cipher.final(), cipher.getAuthTag()]);
  return `v1.${iv.toString("base64url")}.${body.toString("base64url")}`;
}

const admin = (path: string, init: RequestInit = {}) =>
  fetch(`${API}${path}`, {
    ...init,
    headers: { apikey: SERVICE!, Authorization: `Bearer ${SERVICE}`, "Content-Type": "application/json", ...init.headers },
  });

async function unitId(path: string): Promise<string> {
  const [unit] = await (await admin(`/rest/v1/units?path=eq.${path}&select=id`)).json();
  return unit.id;
}

async function createPerson(tag: string, name: string, inUnit?: string): Promise<{ id: string; email: string; password: string }> {
  const email = uniqueEmail(`nome.${tag}`);
  const password = `Busca-${tag}-${Date.now()}-teste-longa`;
  const user = await (await admin("/auth/v1/admin/users", { method: "POST", body: JSON.stringify({ email, password, email_confirm: true }) })).json();
  const res = await admin("/rest/v1/profiles", {
    method: "POST",
    headers: { Prefer: "return=minimal" },
    body: JSON.stringify({
      id: user.id,
      display_name_enc: encryptName(name, user.id),
      municipality_code: SAO_PAULO,
      consent_version: "v1",
      access_status: "active",
      status: "active",
    }),
  });
  expect(res.status).toBe(201);
  await giveHouse(admin, user.id);
  await admin("/rest/v1/consent_acceptances", { method: "POST", headers: { Prefer: "return=minimal" }, body: JSON.stringify({ user_id: user.id, version: TERM_VERSION }) });
  if (inUnit) {
    await admin(`/rest/v1/unit_members?profile_id=eq.${user.id}&left_at=is.null`, { method: "PATCH", body: JSON.stringify({ left_at: new Date().toISOString() }) });
    const placed = await admin("/rest/v1/unit_members", { method: "POST", headers: { Prefer: "return=minimal" }, body: JSON.stringify({ unit_id: await unitId(inUnit), profile_id: user.id }) });
    expect(placed.status).toBe(201);
  }
  return { id: user.id, email, password };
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

const found = (page: Page, id: string) => page.locator(`[data-testid="person-result"][data-person-id="${id}"]`);

async function search(page: Page, term: string): Promise<void> {
  await page.goto("/coordenacao/pessoas");
  await page.getByLabel("Nome ou e-mail", { exact: true }).fill(term);
  const posted = page.waitForResponse((response) => response.request().method() === "POST");
  await page.getByRole("button", { name: "Buscar pessoas" }).click();
  await posted;
  await page.waitForLoadState("load");
  // O termo é dado pessoal: vai no corpo do POST, nunca na URL (log de acesso, histórico, Referer).
  expect(page.url()).not.toContain("q=");
  expect(decodeURIComponent(page.url()).toLowerCase()).not.toContain(term.toLowerCase());
  await expect(page.getByLabel("Nome ou e-mail", { exact: true })).toHaveValue(term);
}

function logText(dir: string): string {
  if (!existsSync(dir)) return "";
  return readdirSync(dir)
    .map((entry) => join(dir, entry))
    .map((path) => (statSync(path).isDirectory() ? logText(path) : readFileSync(path, "utf8")))
    .join("\n");
}

test("nome e e-mail só no escopo, sem JavaScript, sem o termo na auditoria nem no log", async ({ browser }) => {
  test.setTimeout(180_000);
  // Sobrenome único desta execução, só com letras.
  const mark = `Qz${Date.now().toString().replace(/\d/g, (d) => "abcdefghij"[Number(d)]!)}`;
  const root = await createPerson("raiz", "Gestora Raiz");
  await makeManager(root.id, "br");
  const state = await createPerson("sp", "Gestor Paulista");
  await makeManager(state.id, "br.sp");
  const plain = await createPerson("comum", "Pessoa Comum");
  const inSp = await createPerson("em-sp", `João ${mark}`);
  const inMg = await createPerson("em-mg", `Joana ${mark}`, "br.mg");

  const open = async (email: string) => {
    // Entra com JavaScript (a confirmação do link não é desta tela) e busca numa janela sem ele.
    const entry = await browser.newContext();
    await signIn(await entry.newPage(), email);
    const storageState = await entry.storageState();
    await entry.close();
    const context = await browser.newContext({ javaScriptEnabled: false, storageState });
    return { context, page: await context.newPage() };
  };

  const national = await open(root.email);
  await search(national.page, `jo ${mark.toUpperCase()}`);
  await expect(found(national.page, inSp.id)).toHaveCount(1);
  await expect(found(national.page, inMg.id)).toHaveCount(1);
  await expect(national.page.getByText("Pessoas encontradas: 2.")).toBeVisible();
  await search(national.page, `joao ${mark}`);
  await expect(found(national.page, inSp.id)).toHaveCount(1);
  await expect(found(national.page, inMg.id)).toHaveCount(0);
  await search(national.page, inMg.email.toUpperCase());
  await expect(found(national.page, inMg.id)).toHaveCount(1);
  await national.context.close();

  const paulista = await open(state.email);
  await search(paulista.page, mark);
  await expect(found(paulista.page, inSp.id)).toHaveCount(1);
  await expect(found(paulista.page, inMg.id)).toHaveCount(0);
  await search(paulista.page, inSp.email);
  await expect(found(paulista.page, inSp.id)).toHaveCount(1);
  // Fora do escopo e inexistente: a mesma tela.
  const answers: string[] = [];
  for (const email of [inMg.email, exampleEmail("ninguem")]) {
    await search(paulista.page, email);
    await expect(paulista.page.getByTestId("person-result")).toHaveCount(0);
    answers.push((await paulista.page.locator("main").innerText()).trim());
  }
  expect(answers[0]).toBe(answers[1]);
  await search(paulista.page, "joao@");
  await expect(paulista.page.getByRole("alert").filter({ hasText: "Confira os filtros" })).toBeVisible();
  await paulista.context.close();

  const nobody = await open(plain.email);
  expect((await nobody.page.goto(`/coordenacao/pessoas?q=${mark}`))?.status()).toBe(404);
  await nobody.context.close();

  const events = await (await admin(`/rest/v1/audit_log?actor_id=eq.${state.id}&event=like.people_searched_*&select=*`)).text();
  expect(events).toContain("people_searched_by_name");
  expect(events).toContain("people_searched_by_email");
  for (const secret of [mark.toLowerCase(), inSp.email, inMg.email]) {
    expect(events.toLowerCase()).not.toContain(secret.toLowerCase());
    expect(logText("test-results/logs").toLowerCase()).not.toContain(secret.toLowerCase());
  }
});

test("a busca com resultado passa no axe, no celular e no computador", async ({ page }) => {
  test.setTimeout(120_000);
  const root = await createPerson("axe", "Gestora Axe");
  await makeManager(root.id, "br");
  await signIn(page, root.email);
  await search(page, "gestora axe");
  await expect(found(page, root.id)).toHaveCount(1);
  await page.emulateMedia({ colorScheme: "dark", reducedMotion: "reduce" });
  for (const width of [390, 1440]) {
    await page.setViewportSize({ width, height: 900 });
    expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth), `rolagem horizontal ${width}px`).toBeLessThanOrEqual(0);
    const { violations } = await new AxeBuilder({ page }).withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa"]).exclude("iframe").analyze();
    expect(violations.map((v) => `${v.id}: ${v.nodes.map((n) => n.target.join(" ")).join(", ")}`)).toEqual([]);
  }
});

test("com JavaScript: o termo não vai para a URL, a próxima página vai por POST e a busca só por filtros volta à URL", async ({ page }) => {
  test.setTimeout(180_000);
  const mark = `Pg${Date.now().toString().replace(/\d/g, (d) => "abcdefghij"[Number(d)]!)}`;
  const root = await createPerson("paginas", "Gestora Paginas");
  await makeManager(root.id, "br.sp");
  const outsider = await createPerson("fora", `Forasteira ${mark}`, "br.mg");
  for (let n = 10; n < 31; n++) await createPerson(`p${n}`, `Pessoa ${n} ${mark}`);
  const urls: string[] = [];
  page.on("request", (request) => urls.push(request.url()));
  await signIn(page, root.email);
  // Celular (relatório de UX 2026-12-16, B5): à vista só o nome e o botão; o resto fica em "Mais filtros", que abre
  // sozinho e diz quantos estão em uso quando a busca já traz algum filtro.
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto("/coordenacao/pessoas");
  await expect(page.getByLabel("Nome ou e-mail", { exact: true })).toBeVisible();
  await expect(page.getByRole("combobox", { name: "Buscar habilidade" })).toBeHidden();
  await expect(page.getByLabel(/^UF/)).toBeHidden();
  // O formulário fechado fica curto (com tudo aberto passava de 2.000 px).
  const form = await page.locator("form").filter({ has: page.getByRole("button", { name: "Buscar pessoas" }) }).boundingBox();
  expect(form?.height).toBeLessThan(500);
  await page.getByText("Mais filtros").click();
  await expect(page.getByRole("combobox", { name: "Buscar habilidade" })).toBeVisible();
  await page.goto("/coordenacao/pessoas?uf=SP");
  await expect(page.getByText("Mais filtros (1 em uso)")).toBeVisible();
  await expect(page.getByLabel(/^UF/)).toHaveValue("SP");
  await page.setViewportSize({ width: 1280, height: 720 });
  await search(page, mark);
  await expect(page.getByTestId("person-result")).toHaveCount(20);
  await expect(page.getByRole("button", { name: "Buscar pessoas" })).toBeFocused();
  await expect(page.getByRole("status").filter({ hasText: "Pessoas encontradas: 21." })).toBeVisible();
  const searches = async () => ((await (await admin(`/rest/v1/audit_log?actor_id=eq.${root.id}&event=eq.people_searched_by_name&select=id`)).json()) as unknown[]).length;
  // Id de fora do escopo plantado no formulário do "Ver mais": o banco não entrega o cartão, e o nome não chega à tela.
  await page.locator('input[name="resto"]').evaluate((input: HTMLInputElement, id) => (input.value = `${id},${input.value}`), outsider.id);
  const posted = page.waitForRequest((request) => request.method() === "POST");
  await page.getByRole("button", { name: "Ver mais pessoas" }).click();
  expect((await posted).postData()).toContain(outsider.id);
  await expect(page.getByTestId("person-result")).toHaveCount(1);
  await expect(found(page, outsider.id)).toHaveCount(0);
  expect(await page.content()).not.toContain("Forasteira");
  // A página seguinte não é uma busca nova; o botão sumiu e o foco foi para a contagem.
  expect(await searches()).toBe(1);
  await expect(page.getByRole("status").filter({ hasText: "Pessoas encontradas: 21." })).toBeFocused();
  await expect(page.getByLabel("Nome ou e-mail", { exact: true })).toHaveValue(mark);
  expect(urls.join(" ").toLowerCase()).not.toContain(mark.toLowerCase());
  // Sem termo, o mesmo botão leva os filtros (não pessoais) para a URL e limpa o resultado anterior.
  await page.getByLabel("Nome ou e-mail", { exact: true }).fill("");
  await page.getByText("Mais filtros").click();
  await page.getByLabel(/^UF/).fill("SP");
  await page.getByRole("button", { name: "Buscar pessoas" }).click();
  await expect(page).toHaveURL(/\?uf=SP$/);
  await expect(page.getByTestId("person-result")).toHaveCount(0);
});
