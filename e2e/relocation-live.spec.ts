import { createCipheriv, createHash, randomBytes } from "node:crypto";
import { mkdirSync } from "node:fs";
import AxeBuilder from "@axe-core/playwright";
import { expect, test, type Browser, type Page } from "@playwright/test";
import { giveHouse } from "./give-house";
import { uniqueDigits, uniqueEmail } from "./unique-email";
import { TERM_VERSION } from "./term-version";

// Remanejamento (#743, ADR 0028), contra um Supabase local: o coordenador do estado acha a pessoa pelo nome, abre
// "Remanejar", escolhe uma região do estado e confirma. A pessoa vê na página inicial onde passa a atuar, sem saber quem
// remanejou. Com CAPTURAS_DIR, grava as telas a 390 e 1440. Como rodar: ver teams-admin-live.spec.ts.
const API = process.env.E2E_LIVE_SUPABASE_URL;
const SERVICE = process.env.E2E_LIVE_SERVICE_ROLE_KEY;
test.skip(!API || !SERVICE, "precisa do Supabase local e da chave service_role");

const SAO_PAULO = 3550308;
const WCAG_TAGS = ["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa"];

/** O formato do ADR 0003 §3, com a mesma chave de teste do app (playwright.config.ts). */
function encrypt(value: string, aad: string): string {
  const iv = randomBytes(12);
  const cipher = createCipheriv("aes-256-gcm", Buffer.from(process.env.E2E_FIELD_ENCRYPTION_KEY!, "base64"), iv);
  cipher.setAAD(Buffer.from(aad));
  const body = Buffer.concat([cipher.update(value, "utf8"), cipher.final(), cipher.getAuthTag()]);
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

/** Região própria do teste, sob SP, com nome único: o destino não se confunde com o de outros specs. */
async function ownRegion(name: string): Promise<{ id: string; path: string; name: string }> {
  const stamp = uniqueDigits(8);
  const [regionType] = (await (await admin("/rest/v1/unit_types?key=eq.region&select=id")).json()) as { id: string }[];
  const created = await admin("/rest/v1/units", {
    method: "POST",
    headers: { Prefer: "return=representation" },
    body: JSON.stringify({ type_id: regionType!.id, parent_id: await unitId("br.sp"), slug: `reman_${name.toLowerCase()}_${stamp}`, name: `Região ${name} ${stamp}`, path: "x" }),
  });
  expect(created.status).toBe(201);
  const [region] = (await created.json()) as { id: string; path: string; name: string }[];
  return region!;
}

async function createPerson(tag: string, house: string, name: string, unitPath: string, socialLinks: string[] = []): Promise<{ id: string; email: string }> {
  const email = uniqueEmail(`reman.${tag}`);
  const password = `Reman-${tag}-${Date.now()}-teste-longa`;
  const user = await (await admin("/auth/v1/admin/users", { method: "POST", body: JSON.stringify({ email, password, email_confirm: true }) })).json();
  const res = await admin("/rest/v1/profiles", {
    method: "POST",
    headers: { Prefer: "return=minimal" },
    body: JSON.stringify({
      id: user.id, display_name_enc: encrypt(name, `profiles.display_name_enc.${user.id}`), municipality_code: SAO_PAULO, consent_version: "v1",
      access_status: "active", status: "active",
    }),
  });
  expect(res.status).toBe(201);
  // O perfil com as redes, para "Usar os do meu perfil" (o mesmo formato do formulário do perfil: JSON da lista, cifrado).
  const contact = await admin("/rest/v1/profile_contacts", {
    method: "POST",
    headers: { Prefer: "return=minimal" },
    body: JSON.stringify({
      profile_id: user.id,
      whatsapp_enc: encrypt("+5511912345678", `profile_contacts.whatsapp_enc.${user.id}`),
      whatsapp_hmac: createHash("sha256").update(`${user.id}-reman`).digest("hex"),
      ...(socialLinks.length > 0 && { social_links_enc: encrypt(JSON.stringify(socialLinks), `profile_contacts.social_links_enc.${user.id}`) }),
    }),
  });
  expect(contact.status).toBe(201);
  await giveHouse(admin, user.id, house);
  await admin("/rest/v1/consent_acceptances", { method: "POST", headers: { Prefer: "return=minimal" }, body: JSON.stringify({ user_id: user.id, version: TERM_VERSION }) });
  await admin(`/rest/v1/unit_members?profile_id=eq.${user.id}&left_at=is.null`, { method: "PATCH", body: JSON.stringify({ left_at: new Date().toISOString() }) });
  const placed = await admin("/rest/v1/unit_members", { method: "POST", headers: { Prefer: "return=minimal" }, body: JSON.stringify({ unit_id: await unitId(unitPath), profile_id: user.id }) });
  expect(placed.status).toBe(201);
  return { id: user.id, email };
}

async function signIn(page: Page, email: string): Promise<void> {
  const link = await (await admin("/auth/v1/admin/generate_link", { method: "POST", body: JSON.stringify({ type: "magiclink", email }) })).json();
  await page.goto(`/auth/confirmar?token_hash=${link.hashed_token ?? link.properties?.hashed_token}&type=email`);
  await page.getByRole("button", { name: "Entrar" }).click();
  await expect(page).toHaveURL(/\/(inicio|casa)$/);
}

async function newPage(browser: Browser, email: string): Promise<Page> {
  const context = await browser.newContext({ viewport: { width: 390, height: 900 } });
  const page = await context.newPage();
  await signIn(page, email);
  return page;
}

async function expectAccessible(page: Page, where: string): Promise<void> {
  await page.emulateMedia({ colorScheme: "dark", reducedMotion: "reduce" });
  for (const width of [390, 1440]) {
    await page.setViewportSize({ width, height: 900 });
    const label = `${where} (${width}px)`;
    const extra = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
    expect(extra, `rolagem horizontal em ${label}`).toBeLessThanOrEqual(0);
    const { violations } = await new AxeBuilder({ page }).include("main").withTags(WCAG_TAGS).analyze();
    expect(violations.map((v) => `${v.id}: ${v.nodes.map((n) => n.target.join(" ")).join(", ")}`), label).toEqual([]);
  }
}

/** Alvos de toque de 44 px no trecho dado. A caixa de seleção e o rádio contam pelo rótulo, que os envolve e tem 44 px. */
async function expectTouchTargets(page: Page, where: string): Promise<void> {
  await page.setViewportSize({ width: 390, height: 900 });
  const small = await page.locator(where).locator("button, select, input:not([type=hidden]):not([type=checkbox]):not([type=radio]), summary, label:has(input[type=checkbox], input[type=radio])").evaluateAll((elements) =>
    elements
      .filter((el) => (el as HTMLElement).offsetParent !== null && el.getBoundingClientRect().height < 44)
      .map((el) => `${el.tagName} ${el.textContent?.slice(0, 40)} (${Math.round(el.getBoundingClientRect().height)})`),
  );
  expect(small).toEqual([]);
}

const SHOTS = process.env.CAPTURAS_DIR;

/** Tema claro, página inteira, nos dois tamanhos; só com CAPTURAS_DIR. */
async function shot(page: Page, name: string): Promise<void> {
  if (!SHOTS) return;
  mkdirSync(SHOTS, { recursive: true });
  await page.emulateMedia({ colorScheme: "light", reducedMotion: "reduce" });
  for (const width of [390, 1440]) {
    await page.setViewportSize({ width, height: 900 });
    await page.screenshot({ path: `${SHOTS}/${name}-${width}.png`, fullPage: true });
  }
  await page.setViewportSize({ width: 390, height: 900 });
}

/** O dia (AAAA-MM-DD) daqui a `offset` dias. */
const isoDay = (offset: number): string => new Date(Date.now() + offset * 86_400_000).toISOString().split("T")[0] ?? "";

test("o coordenador do estado remaneja uma pessoa para outra região e ela vê o aviso na página inicial", async ({ browser }) => {
  const from = await ownRegion("Origem");
  const to = await ownRegion("Destino");
  const stamp = uniqueDigits(4);
  const manager = await createPerson("coord", "esparta", `Coordenação Estadual ${stamp}`, "br.sp");
  const personName = `Pessoa Remanejo ${stamp}`;
  const person = await createPerson("pessoa", "atenas", personName, from.path);
  const role = await admin("/rest/v1/role_assignments", {
    method: "POST",
    headers: { Prefer: "return=minimal" },
    body: JSON.stringify({ profile_id: manager.id, role: "manager", unit_id: await unitId("br.sp") }),
  });
  expect(role.status).toBe(201);
  // A pessoa está numa equipe da região de origem, com uma tarefa aberta: a confirmação diz que ela sai e a tarefa fica
  // sem responsável.
  const [teamType] = (await (await admin("/rest/v1/unit_types?key=eq.team&select=id")).json()) as { id: string }[];
  const teamName = `Equipe Origem ${stamp}`;
  const teamRes = await admin("/rest/v1/units", {
    method: "POST",
    headers: { Prefer: "return=representation" },
    body: JSON.stringify({ type_id: teamType!.id, parent_id: from.id, slug: `reman_equipe_${uniqueDigits(8)}`, name: teamName, path: "x" }),
  });
  expect(teamRes.status).toBe(201);
  const [team] = (await teamRes.json()) as { id: string }[];
  await admin(`/rest/v1/unit_members?profile_id=eq.${person.id}&left_at=is.null`, { method: "PATCH", body: JSON.stringify({ left_at: new Date().toISOString() }) });
  expect((await admin("/rest/v1/unit_members", { method: "POST", body: JSON.stringify({ unit_id: team!.id, profile_id: person.id }) })).status).toBe(201);
  const missionRes = await admin("/rest/v1/team_missions", {
    method: "POST",
    headers: { Prefer: "return=representation" },
    body: JSON.stringify({ unit_id: team!.id, title: `Missão ${stamp}`, due_on: isoDay(30) }),
  });
  expect(missionRes.status).toBe(201);
  const [mission] = (await missionRes.json()) as { id: string }[];
  const taskRes = await admin("/rest/v1/team_tasks", {
    method: "POST",
    headers: { Prefer: "return=representation" },
    body: JSON.stringify({ mission_id: mission!.id, unit_id: team!.id, title: `Tarefa ${stamp}`, assignee_id: person.id, due_on: isoDay(10), status: "doing" }),
  });
  expect(taskRes.status).toBe(201);
  const [task] = (await taskRes.json()) as { id: string }[];

  // A busca: o link "Remanejar" na pessoa.
  const page = await newPage(browser, manager.email);
  await page.goto("/coordenacao/pessoas");
  await page.getByLabel("Nome ou e-mail").fill(personName);
  await page.getByRole("button", { name: "Buscar pessoas" }).click();
  const row = page.locator(`[data-testid="person-result"][data-person-id="${person.id}"]`);
  await expect(row).toHaveCount(1);
  await shot(page, "743-busca");
  await row.getByRole("link", { name: `Remanejar: ${personName}` }).click();

  // O destino: as regiões do estado e o próprio estado, agrupados.
  await expect(page).toHaveURL(new RegExp(`/coordenacao/pessoas/${person.id}/remanejar$`));
  await expect(page.getByTestId("relocation-person")).toHaveText(personName);
  await expectAccessible(page, "escolha do destino");
  await expectTouchTargets(page, "main");
  await expect(page.getByLabel("Para onde").locator("option").first()).toHaveText("Escolha a regional");
  await shot(page, "743-destino");
  await page.getByLabel("Para onde").selectOption({ label: to.name });
  await page.getByRole("button", { name: "Continuar" }).click();

  // A confirmação, com a pessoa, a origem e o destino.
  const confirm = page.getByTestId("relocation-confirm");
  await expect(confirm).toContainText(`${personName} sai de`);
  await expect(confirm).toContainText(`passa a atuar em ${to.name}.`);
  await expect(page.getByTestId("relocation-team")).toContainText(`Sai da equipe ${teamName}.`);
  await expect(page.getByTestId("relocation-team")).toContainText("1 tarefa aberta da pessoa nessa equipe fica sem responsável.");
  await expectAccessible(page, "confirmação");
  await expectTouchTargets(page, "main");
  await shot(page, "743-confirmacao");
  await confirm.getByRole("button", { name: "Remanejar" }).click();
  await expect(page.getByTestId("relocation-done")).toContainText(`${personName} agora atua em ${to.name}.`);
  await expect(page.getByTestId("relocation-current")).toHaveCount(0);
  await expectAccessible(page, "pronto");
  await shot(page, "743-pronto");

  // O vínculo mudou para a região de destino.
  const [link] = (await (await admin(`/rest/v1/unit_members?profile_id=eq.${person.id}&left_at=is.null&select=unit_id`)).json()) as { unit_id: string }[];
  expect(link?.unit_id).toBe(to.id);
  const [released] = (await (await admin(`/rest/v1/team_tasks?id=eq.${task!.id}&select=assignee_id`)).json()) as { assignee_id: string | null }[];
  expect(released?.assignee_id).toBeNull();

  // A pessoa vê o aviso, sem o nome de quem remanejou.
  const personPage = await newPage(browser, person.email);
  await personPage.goto("/inicio");
  const card = personPage.getByTestId("news-relocation");
  await expect(card).toContainText(`Você agora atua em ${to.name}.`);
  await expect(card).not.toContainText("Coordenação Estadual");
  await expectAccessible(personPage, "aviso na página inicial");
  await shot(personPage, "743-aviso");
});

test("o coordenador regional pede, o estadual aprova pela confirmação e a pessoa só sabe depois (#753)", async ({ browser }) => {
  const from = await ownRegion("Pede");
  const to = await ownRegion("Recebe");
  const stamp = uniqueDigits(4);
  const regional = await createPerson("regional", "esparta", `Coordenação Regional ${stamp}`, from.path);
  const manager = await createPerson("estadual", "esparta", `Coordenação Estadual ${stamp}`, "br.sp");
  const personName = `Pessoa Pedido ${stamp}`;
  const person = await createPerson("pedido", "atenas", personName, from.path);
  // A pessoa atua na região de origem (o município do teste não tem cobertura).
  const override = await admin("/rest/v1/profile_region_overrides", { method: "POST", headers: { Prefer: "return=minimal" }, body: JSON.stringify({ profile_id: person.id, unit_id: from.id }) });
  expect(override.status).toBe(201);
  for (const [profile, unit] of [[regional.id, from.id], [manager.id, await unitId("br.sp")]]) {
    const role = await admin("/rest/v1/role_assignments", { method: "POST", headers: { Prefer: "return=minimal" }, body: JSON.stringify({ profile_id: profile, role: "manager", unit_id: unit }) });
    expect(role.status).toBe(201);
  }

  // O regional acha a pessoa, não tem "Remanejar" e pede.
  const page = await newPage(browser, regional.email);
  await page.goto("/coordenacao/pessoas");
  await page.getByLabel("Nome ou e-mail").fill(personName);
  await page.getByRole("button", { name: "Buscar pessoas" }).click();
  const row = page.locator(`[data-testid="person-result"][data-person-id="${person.id}"]`);
  await expect(row).toHaveCount(1);
  await expect(row.getByTestId("relocate-link")).toHaveCount(0);
  await row.getByRole("link", { name: `Pedir remanejamento: ${personName}` }).click();
  await expect(page.getByTestId("relocation-request-form")).toBeVisible();
  await page.getByLabel("Para onde").selectOption({ label: to.name });
  // O campo de texto só aparece em "Outro motivo".
  const note = page.getByLabel("Qual? (3 a 120 letras)");
  await page.getByLabel("Equilibrar as casas entre as regionais").check();
  await expect(note).toBeHidden();
  await page.getByLabel("Outro motivo").check();
  await note.fill("Mudança de turno");
  await expect(page.getByText("Não inclua dados pessoais")).toBeVisible();
  await expectAccessible(page, "pedido");
  await expectTouchTargets(page, "main");
  await shot(page, "753-pedido");
  await page.getByRole("button", { name: "Enviar pedido" }).click();
  await expect(page.getByTestId("relocation-request-done")).toContainText("Pedido enviado.");
  await expect(page.getByTestId("my-relocation-request")).toContainText("Aguardando decisão");
  await expectAccessible(page, "pedidos feitos");
  await expectTouchTargets(page, "main");
  await shot(page, "753-meus-pedidos");

  // A pessoa ainda não sabe.
  const personPage = await newPage(browser, person.email);
  await personPage.goto("/inicio");
  await expect(personPage.getByTestId("news-relocation")).toHaveCount(0);
  await expect(personPage.locator("main")).not.toContainText(to.name);

  // O estadual vê o pedido, confirma e aprova.
  const statePage = await newPage(browser, manager.email);
  await statePage.goto("/coordenacao/remanejamentos");
  const item = statePage.getByTestId("relocation-to-decide").filter({ hasText: personName });
  await expect(item).toContainText(`De ${from.name} para ${to.name}`);
  await expect(item).toContainText(`Pedido por Coordenação Regional ${stamp}`);
  await expect(item).toContainText("Motivo: Mudança de turno");
  await expectAccessible(statePage, "fila de decisão");
  await expectTouchTargets(statePage, "main");
  await shot(statePage, "753-decidir");
  await item.getByRole("link", { name: `Ver e aprovar: ${personName}` }).click();
  await expect(statePage.getByTestId("relocation-confirm")).toContainText(`passa a atuar em ${to.name}.`);
  await expectAccessible(statePage, "aprovação");
  await shot(statePage, "753-aprovar");
  await statePage.getByRole("button", { name: "Aprovar e remanejar" }).click();
  await expect(statePage.getByTestId("relocation-request-done")).toContainText("Pedido aprovado");
  await expect(statePage.getByTestId("relocation-to-decide").filter({ hasText: personName })).toHaveCount(0);

  const [link] = (await (await admin(`/rest/v1/unit_members?profile_id=eq.${person.id}&left_at=is.null&select=unit_id`)).json()) as { unit_id: string }[];
  expect(link?.unit_id).toBe(to.id);
  await personPage.goto("/inicio");
  await expect(personPage.getByTestId("news-relocation")).toContainText(`Você agora atua em ${to.name}.`);
  await page.goto("/coordenacao/remanejamentos");
  await expect(page.getByTestId("my-relocation-request")).toContainText("Aprovado");
});
