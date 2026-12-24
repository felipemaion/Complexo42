import AxeBuilder from "@axe-core/playwright";
import { expect, test, type Page } from "@playwright/test";
import sharp from "sharp";
import { giveHouse } from "./give-house";
import { uniqueEmail } from "./unique-email";
import { TERM_VERSION } from "./term-version";

// Medalhas na coordenação (#35), contra um Supabase local: a gestora cria uma medalha, concede no perfil da pessoa com
// justificativa e revoga com motivo; o audit_log fica só com ids. Quem não tem papel recebe 404 e não vê o formulário.
// Para rodar localmente, com o banco de pé:
//   E2E_LIVE_SUPABASE_URL=<API_URL> E2E_LIVE_ANON_KEY=<ANON_KEY> \
//   E2E_LIVE_SERVICE_ROLE_KEY=<SERVICE_ROLE_KEY> npm run test:e2e -- badges-admin-live
const API = process.env.E2E_LIVE_SUPABASE_URL;
const SERVICE = process.env.E2E_LIVE_SERVICE_ROLE_KEY;
test.skip(!API || !SERVICE, "precisa do Supabase local e da chave service_role");

const SAO_PAULO = 3550308;
const PARENT_PATH = "br.sp.abc";
const WCAG_TAGS = ["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa"];

const admin = (path: string, init: RequestInit = {}) =>
  fetch(`${API}${path}`, {
    ...init,
    headers: { apikey: SERVICE!, Authorization: `Bearer ${SERVICE}`, "Content-Type": "application/json", ...init.headers },
  });

async function unitId(path: string): Promise<string> {
  const [unit] = await (await admin(`/rest/v1/units?path=eq.${path}&select=id`)).json();
  return unit.id;
}

async function createPerson(tag: string, inUnit?: string): Promise<{ id: string; email: string; password: string }> {
  const email = uniqueEmail(`medalhas.${tag}`);
  const password = `Medalhas-${tag}-${Date.now()}-teste-longa`;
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

/** Uma imagem sintética larga, para o recorte ter para onde andar. */
async function chooseImage(page: Page): Promise<void> {
  const buffer = await sharp({ create: { width: 600, height: 300, channels: 3, background: { r: 30, g: 120, b: 90 } } }).png().toBuffer();
  await page.getByLabel(/^Imagem da medalha/).setInputFiles({ name: "medalha.png", mimeType: "image/png", buffer });
}

async function signIn(page: Page, email: string): Promise<void> {
  const link = await (await admin("/auth/v1/admin/generate_link", { method: "POST", body: JSON.stringify({ type: "magiclink", email }) })).json();
  await page.goto(`/auth/confirmar?token_hash=${link.hashed_token ?? link.properties?.hashed_token}&type=email`);
  await page.getByRole("button", { name: "Entrar" }).click();
  await expect(page).toHaveURL(/\/(inicio|casa)$/);
}

async function expectAccessible(page: Page, where: string): Promise<void> {
  await page.emulateMedia({ colorScheme: "dark", reducedMotion: "reduce" });
  for (const width of [390, 1440]) {
    await page.setViewportSize({ width, height: 900 });
    const label = `${where} (${width}px)`;
    const overflow = await page.evaluate(() => {
      const width = document.documentElement.clientWidth;
      const wide = [...document.body.querySelectorAll("*")]
        .filter((el) => el.getBoundingClientRect().right > width + 0.5)
        .slice(0, 5)
        .map((el) => `${el.tagName.toLowerCase()}.${String(el.className).slice(0, 60)} (${Math.round(el.getBoundingClientRect().right)})`);
      return { extra: document.documentElement.scrollWidth - width, wide };
    });
    expect(overflow.extra, `rolagem horizontal em ${label}: ${overflow.wide.join(" | ")}`).toBeLessThanOrEqual(0);
    const { violations } = await new AxeBuilder({ page }).withTags(WCAG_TAGS).exclude("iframe").analyze();
    expect(violations.map((v) => `${v.id}: ${v.nodes.map((n) => n.target.join(" ")).join(", ")}`), label).toEqual([]);
  }
}

test("a gestora cria a medalha, concede no perfil com justificativa e revoga com motivo", async ({ browser }) => {
  test.setTimeout(180_000);
  const badgeName = `Mutirão de teste ${Date.now()}`;
  const root = await createPerson("raiz");
  await makeManager(root.id, "br");
  const ana = await createPerson("ana", PARENT_PATH);

  const context = await browser.newContext();
  const page = await context.newPage();
  await signIn(page, root.email);

  await page.goto("/coordenacao");
  await page.getByRole("link", { name: "Medalhas", exact: true }).click();
  await expect(page.getByRole("heading", { level: 1, name: "Medalhas" })).toBeVisible();
  await expectAccessible(page, "lista de medalhas");
  await expect(page.getByLabel("Unidade da medalha")).toBeHidden(); // B4
  await page.getByTestId("create").locator("summary").click(); // B4: recolhido
  await expect(page.getByText(/Não escreva dado pessoal/)).toBeVisible();
  await page.getByLabel("Unidade da medalha").selectOption(await unitId(PARENT_PATH));
  await page.getByLabel(/^Nome da medalha/).fill(badgeName);
  await page.getByLabel(/^Descrição/).fill("Ajudou no mutirão");
  await expect(page.getByText(/Não use foto de pessoa/)).toBeVisible();
  await chooseImage(page);
  await expect(page.getByTestId("badge-preview")).toHaveAttribute("data-ready", "true");
  // O recorte só pelo teclado, com o valor anunciado.
  const zoom = page.getByRole("slider", { name: "Zoom" });
  await zoom.focus();
  await page.keyboard.press("ArrowRight");
  await expect(zoom).toHaveAttribute("aria-valuetext", "1,1×");
  const horizontal = page.getByRole("slider", { name: "Posição horizontal" });
  await horizontal.focus();
  await page.keyboard.press("Home");
  await expect(horizontal).toHaveAttribute("aria-valuetext", "0%");
  await page.getByLabel("Formato").selectOption("redonda");
  await expectAccessible(page, "recorte da imagem");
  await page.getByRole("button", { name: "Criar medalha" }).click();
  await expect(page.getByText("Medalha criada.")).toBeVisible();
  const badgeId = new URL(page.url()).pathname.split("/").pop() ?? "";
  expect(badgeId).toMatch(/^[0-9a-f-]{36}$/);
  await expect(page.getByText("Ninguém recebeu esta medalha ainda.")).toBeVisible();
  // A imagem sai pela rota, reencodada: WebP 256x256. Id que não existe é 404.
  await expect(page.getByRole("img", { name: badgeName })).toBeVisible();
  const served = await page.request.get(`/medalha/${badgeId}`);
  expect([served.status(), served.headers()["content-type"]]).toEqual([200, "image/webp"]);
  const first = await served.body();
  const meta = await sharp(first).metadata();
  expect([meta.width, meta.height, meta.exif]).toEqual([256, 256, undefined]);
  expect((await page.request.get("/medalha/00000000-0000-4000-8000-000000000000")).status()).toBe(404);
  // Trocar a imagem (sem a máscara redonda): os bytes mudam e o audit leva só ids.
  await page.getByText("Trocar a imagem", { exact: true }).click();
  await chooseImage(page);
  await page.getByRole("button", { name: "Salvar a nova imagem" }).click();
  await expect(page.getByText("Imagem trocada.")).toBeVisible();
  expect((await (await page.request.get(`/medalha/${badgeId}`)).body()).equals(first)).toBe(false);
  const changed = await (await admin(`/rest/v1/audit_log?target_id=eq.${badgeId}&select=event,reason`)).json();
  expect(changed).toEqual([{ event: "badge_image_changed", reason: null }]);

  // Conceder, no perfil: a justificativa é obrigatória (o navegador não envia vazia).
  await page.goto(`/pessoas/${ana.id}`);
  await page.getByLabel("Medalha", { exact: true }).selectOption(badgeId);
  await expect(page.getByText(/Não escreva dado pessoal/)).toBeVisible();
  await expectAccessible(page, "perfil com concessão");
  await page.getByRole("button", { name: "Conceder medalha" }).click();
  expect(await (await admin(`/rest/v1/profile_badges?profile_id=eq.${ana.id}&select=id`)).json()).toEqual([]);
  await page.getByLabel(/^Justificativa/).fill("Organizou o mutirão");
  await page.getByRole("button", { name: "Conceder medalha" }).click();
  await expect(page.getByRole("status")).toHaveText("Medalha concedida.");
  // Já concedida: a medalha sai das opções desta pessoa.
  await expect(page.locator(`select[name="medalha"] option[value="${badgeId}"]`)).toHaveCount(0);

  await page.goto(`/coordenacao/medalhas/${badgeId}`);
  const award = page.locator(`[data-testid="badge-award"][data-person-id="${ana.id}"]`);
  await expect(award).toContainText("Organizou o mutirão");
  await expect(award).toContainText("Nº 1");
  await award.getByText(/^Revogar/).click();
  await expectAccessible(page, "medalha com revogação aberta");
  await award.getByLabel(/^Motivo da revogação/).fill("Concedida por engano");
  await award.getByRole("button", { name: "Confirmar revogação" }).click();
  await expect(page.getByText("Medalha revogada.")).toBeVisible();
  await expect(award).toContainText("Concedida por engano");
  await expect(award.getByText(/^Revogar/)).toHaveCount(0);

  // Audit: quem e quando, nunca o texto.
  const log = await (await admin(`/rest/v1/audit_log?target_id=eq.${ana.id}&event=in.(badge_granted,badge_revoked)&select=*&order=created_at.asc`)).json();
  expect(log.map((row: { event: string }) => row.event)).toEqual(["badge_granted", "badge_revoked"]);
  expect(JSON.stringify(log)).not.toMatch(/mutirão|engano/i);
  await context.close();
});

test("quem não tem papel recebe 404 nas medalhas e não vê o formulário de conceder", async ({ browser }) => {
  test.setTimeout(150_000);
  const plain = await createPerson("comum");
  const bia = await createPerson("bia", PARENT_PATH);
  const context = await browser.newContext();
  const page = await context.newPage();
  await signIn(page, plain.email);
  expect((await page.goto("/coordenacao/medalhas"))?.status()).toBe(404);
  await page.goto(`/pessoas/${bia.id}?medalha=qualquer`);
  await expect(page.getByRole("heading", { level: 2, name: "Medalhas" })).toBeVisible();
  await expect(page.getByRole("heading", { name: "Conceder medalha" })).toHaveCount(0);
  await context.close();
});

// A recusa de ponta a ponta: o formulário fica aberto numa aba, a sessão do navegador passa a ser a de quem não pode, e
// a aba antiga envia a action direto. Esconder a tela não conta: quem recusa é o banco.
test("action enviada por quem não pode é recusada pelo banco: nada é concedido, criado nem revogado", async ({ browser }) => {
  test.setTimeout(180_000);
  const stamp = Date.now();
  const root = await createPerson("raiz2");
  await makeManager(root.id, "br");
  const plain = await createPerson("intruso");
  const [dora, edu] = await Promise.all([createPerson("dora", PARENT_PATH), createPerson("edu", PARENT_PATH)]);

  const context = await browser.newContext();
  const page = await context.newPage();
  await signIn(page, root.email);
  await page.goto("/coordenacao/medalhas");
  await page.getByTestId("create").locator("summary").click(); // B4: recolhido
  await page.getByLabel("Unidade da medalha").selectOption(await unitId(PARENT_PATH));
  await page.getByLabel(/^Nome da medalha/).fill(`Recusa ${stamp}`);
  await chooseImage(page);
  await page.getByRole("button", { name: "Criar medalha" }).click();
  await expect(page.getByText("Medalha criada.")).toBeVisible();
  const badgeId = new URL(page.url()).pathname.split("/").pop() ?? "";
  await page.goto(`/pessoas/${dora.id}`);
  await page.getByLabel("Medalha", { exact: true }).selectOption(badgeId);
  await page.getByLabel(/^Justificativa/).fill("Concessão legítima");
  await page.getByRole("button", { name: "Conceder medalha" }).click();
  await expect(page.getByRole("status")).toHaveText("Medalha concedida.");

  // Três formulários preenchidos pela gestora e ainda não enviados.
  const grantTab = await context.newPage();
  await grantTab.goto(`/pessoas/${edu.id}`);
  await grantTab.getByLabel("Medalha", { exact: true }).selectOption(badgeId);
  await grantTab.getByLabel(/^Justificativa/).fill("Enviada por quem não pode");
  const createTab = await context.newPage();
  await createTab.goto("/coordenacao/medalhas");
  await createTab.getByTestId("create").locator("summary").click(); // B4: recolhido
  await createTab.getByLabel(/^Nome da medalha/).fill(`Intrusa ${stamp}`);
  await chooseImage(createTab);
  await page.goto(`/coordenacao/medalhas/${badgeId}`);
  const award = page.locator(`[data-testid="badge-award"][data-person-id="${dora.id}"]`);
  await award.getByText(/^Revogar/).click();
  await award.getByLabel(/^Motivo da revogação/).fill("Revogação de intruso");

  await context.clearCookies();
  const other = await context.newPage();
  await signIn(other, plain.email);

  await grantTab.getByRole("button", { name: "Conceder medalha" }).click();
  await expect(grantTab).toHaveURL(new RegExp(`/pessoas/${edu.id}\\?medalha=forbidden$`));
  await expect(grantTab.getByRole("alert").filter({ hasText: "Você não pode conceder essa medalha" })).toBeVisible();
  await createTab.getByRole("button", { name: "Criar medalha" }).click();
  await expect(createTab).toHaveURL(/\/coordenacao\/medalhas\?erro=forbidden$/);
  await award.getByRole("button", { name: "Confirmar revogação" }).click();
  await expect(page).toHaveURL(new RegExp(`/coordenacao/medalhas/${badgeId}\\?erro=forbidden$`));

  expect(await (await admin(`/rest/v1/profile_badges?profile_id=eq.${edu.id}&select=id`)).json()).toEqual([]);
  expect(await (await admin(`/rest/v1/profile_badges?profile_id=eq.${dora.id}&select=revoked_at`)).json()).toEqual([{ revoked_at: null }]);
  expect(await (await admin(`/rest/v1/badges?name=eq.${encodeURIComponent(`Intrusa ${stamp}`)}&select=id`)).json()).toEqual([]);
  await context.close();
});

// No perfil (#37): a medalha nasce visível a outro membro, com a justificativa; o dono oculta e ela some para os outros,
// mas a coordenação da unidade continua vendo a concessão.
test("a medalha aparece no perfil, o dono oculta e a coordenação continua vendo", async ({ browser }) => {
  test.setTimeout(180_000);
  const badgeName = `Perfil ${Date.now()}`;
  const root = await createPerson("raiz3");
  await makeManager(root.id, "br");
  const gil = await createPerson("gil", PARENT_PATH);
  const hugo = await createPerson("hugo", PARENT_PATH);
  const boss = await (await browser.newContext()).newPage();
  const owner = await (await browser.newContext()).newPage();
  const peer = await (await browser.newContext()).newPage();
  await signIn(boss, root.email);
  await signIn(owner, gil.email);
  await signIn(peer, hugo.email);

  await owner.goto("/medalhas");
  await expect(owner.getByText(/Você ainda não recebeu medalhas/)).toBeVisible();

  await boss.goto("/coordenacao/medalhas");
  await boss.getByTestId("create").locator("summary").click(); // B4: recolhido
  await boss.getByLabel("Unidade da medalha").selectOption(await unitId(PARENT_PATH));
  await boss.getByLabel(/^Nome da medalha/).fill(badgeName);
  await chooseImage(boss);
  await boss.getByRole("button", { name: "Criar medalha" }).click();
  await expect(boss.getByText("Medalha criada.")).toBeVisible();
  const badgeId = new URL(boss.url()).pathname.split("/").pop() ?? "";
  await boss.goto(`/pessoas/${gil.id}`);
  await boss.getByLabel("Medalha", { exact: true }).selectOption(badgeId);
  await boss.getByLabel(/^Justificativa/).fill("Carregou as cadeiras");
  await boss.getByRole("button", { name: "Conceder medalha" }).click();
  await expect(boss.getByRole("status")).toHaveText("Medalha concedida.");

  await peer.goto(`/pessoas/${gil.id}`);
  const medals = peer.getByTestId("public-medals");
  await expect(medals).toContainText(badgeName);
  await expect(medals).toContainText("Carregou as cadeiras");
  await expect(medals.getByRole("img", { name: badgeName })).toBeVisible();
  expect((await peer.request.get(`/medalha/${badgeId}`)).status()).toBe(200);
  await expectAccessible(peer, "perfil com medalha recebida");

  await owner.goto("/medalhas");
  await expect(owner.getByTestId("own-medal")).toContainText(badgeName);
  await expectAccessible(owner, "minhas medalhas com recebida");
  await owner.getByLabel(`Mostrar no meu perfil: ${badgeName}`).uncheck();
  await owner.getByRole("button", { name: "Salvar medalhas recebidas" }).click();
  await expect(owner.getByRole("status")).toHaveText("Medalhas salvas.");
  await expect(owner.getByLabel(`Mostrar no meu perfil: ${badgeName}`)).not.toBeChecked();

  await peer.goto(`/pessoas/${gil.id}`);
  await expect(peer.getByText(badgeName)).toHaveCount(0);
  await expect(peer.getByText("Carregou as cadeiras")).toHaveCount(0);
  await boss.goto(`/coordenacao/medalhas/${badgeId}`);
  await expect(boss.locator(`[data-testid="badge-award"][data-person-id="${gil.id}"]`)).toContainText("Carregou as cadeiras");
  for (const page of [boss, owner, peer]) await page.context().close();
});
