import { createCipheriv, createHash, randomBytes } from "node:crypto";
import { mkdirSync } from "node:fs";
import AxeBuilder from "@axe-core/playwright";
import { expect, test, type Browser, type Page } from "@playwright/test";
import { giveHouse } from "./give-house";
import { uniqueDigits, uniqueEmail } from "./unique-email";
import { TERM_VERSION } from "./term-version";

// Links das redes (#742, ADR 0027), contra um Supabase local: o líder de Atenas publica uma atividade pedindo os links do
// YouTube e do Instagram. A pessoa usa o link do Instagram do próprio perfil, completa o do YouTube e envia. O líder abre
// os links (fica registrado), devolve com o motivo, a pessoa corrige e o líder aprova; depois, a pessoa vê em "quem viu
// o meu contato" que o líder leu os links. Com CAPTURAS_DIR, grava as telas a 390 e 1440. Como rodar: ver
// teams-admin-live.spec.ts.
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

/** Região própria do teste: a atividade da casa não aparece em "Minhas tarefas" de quem roda outros specs em paralelo. */
async function ownRegion(): Promise<string> {
  const stamp = uniqueDigits(8);
  const [regionType] = (await (await admin("/rest/v1/unit_types?key=eq.region&select=id")).json()) as { id: string }[];
  const created = await admin("/rest/v1/units", {
    method: "POST",
    headers: { Prefer: "return=representation" },
    body: JSON.stringify({ type_id: regionType!.id, parent_id: await unitId("br.sp"), slug: `links_${stamp}`, name: `Região dos links ${stamp}`, path: "x" }),
  });
  expect(created.status).toBe(201);
  const [region] = (await created.json()) as { path: string }[];
  return region!.path;
}

async function createPerson(tag: string, house: string, name: string, unitPath: string, socialLinks: string[] = []): Promise<{ id: string; email: string }> {
  const email = uniqueEmail(`links.${tag}`);
  const password = `Links-${tag}-${Date.now()}-teste-longa`;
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
      whatsapp_hmac: createHash("sha256").update(`${user.id}-links`).digest("hex"),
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

/** Alvos de toque de 44 px no trecho dado. A caixa de seleção conta pelo rótulo, que a envolve e tem 44 px. */
async function expectTouchTargets(page: Page, where: string): Promise<void> {
  await page.setViewportSize({ width: 390, height: 900 });
  const small = await page.locator(where).locator("button, select, input:not([type=hidden]):not([type=checkbox]), summary, label:has(input[type=checkbox])").evaluateAll((elements) =>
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

const isoDay = (offset: number): string => new Date(Date.now() + offset * 86_400_000).toISOString().split("T")[0] ?? "";

test("o líder pede os links das redes, a pessoa manda com os do perfil, o líder devolve com motivo e aprova", async ({ browser }) => {
  test.setTimeout(180_000);
  const region = await ownRegion();
  const regionId = await unitId(region);
  const leader = await createPerson("lider", "atenas", "Líder Atenas", region);
  const member = await createPerson("membro", "atenas", "Pessoa Atenas", region, ["https://www.instagram.com/pessoa.atenas", "https://site.exemplo/eu"]);
  const role = await admin("/rest/v1/role_assignments", {
    method: "POST",
    headers: { Prefer: "return=minimal" },
    body: JSON.stringify({ profile_id: leader.id, role: "house_coordinator", unit_id: regionId, house_key: "atenas" }),
  });
  expect(role.status).toBe(201);
  const title = `Mesma foto e mesmo @ ${uniqueDigits(4)}`;

  // O líder publica pedindo o YouTube e o Instagram.
  const lider = await newPage(browser, leader.email);
  await lider.goto("/coordenacao/atividades");
  const target = lider.getByLabel("Para quem");
  if (!(await target.isVisible())) await lider.getByTestId("create").locator("summary").click();
  await target.selectOption(`${regionId}|atenas`);
  await lider.getByLabel("Título (3 a 120 letras)").fill(title);
  await lider.getByLabel("Prazo").fill(isoDay(7));
  const request = lider.getByRole("group", { name: "Pedir os links das redes" });
  await request.getByLabel("YouTube").check();
  await request.getByLabel("Instagram").check();
  await expectTouchTargets(lider, "#new-activity");
  await shot(lider, "01-publicar-pedindo-links");
  await lider.getByRole("button", { name: "Publicar atividade" }).click();
  await expect(lider.getByRole("status")).toHaveText("Atividade publicada.");

  // A pessoa vê o pedido, começa, usa o link do perfil e completa o outro.
  const pessoa = await newPage(browser, member.email);
  await pessoa.goto("/tarefas");
  const card = pessoa.getByTestId("my-activity").filter({ hasText: title });
  await expect(card).toContainText("Pede o link do seu perfil em: YouTube, Instagram.");
  await card.getByRole("button", { name: `Iniciar: ${title}` }).click();
  await expect(pessoa.getByRole("status").first()).toHaveText("Atividade iniciada.");
  await expect(card.getByRole("button", { name: `Entregar: ${title}` })).toHaveCount(0);
  await card.getByRole("button", { name: "Usar os do meu perfil" }).click();
  await expect(card.getByLabel("Instagram")).toHaveValue("https://www.instagram.com/pessoa.atenas");
  await expect(card.getByLabel("YouTube")).toHaveValue("");
  // Salvar sem enviar: guarda o que já tem e volta depois.
  await card.getByRole("button", { name: `Salvar sem enviar: ${title}` }).click();
  await expect(pessoa.getByRole("status").first()).toHaveText("Links salvos. Envie quando tiver os de todas as redes.");
  await expect(card.getByLabel("Instagram")).toHaveValue("https://www.instagram.com/pessoa.atenas");
  await card.getByLabel("YouTube").fill("https://www.youtube.com/@pessoa.atenas");
  await expectAccessible(pessoa, "o formulário dos links");
  await expectTouchTargets(pessoa, "[data-testid=my-activity]");
  await shot(pessoa, "02-pessoa-links");
  await card.getByRole("button", { name: `Enviar os links e marcar como feito: ${title}` }).click();
  await expect(pessoa.getByRole("status").first()).toHaveText("Entrega enviada. Falta a aprovação.");

  // O líder abre os links (registrado) e devolve com o motivo.
  await lider.goto("/coordenacao/atividades");
  await lider.getByRole("link", { name: `Abrir: ${title}` }).click();
  const answer = lider.getByTestId("activity-response").filter({ hasText: "Pessoa Atenas" });
  await expect(answer.getByTestId("response-links")).toHaveCount(0);
  await answer.getByRole("link", { name: "Ver os links: Pessoa Atenas" }).click();
  const links = answer.getByTestId("response-links");
  await expect(answer).toContainText("Abra cada link e confira se a foto e o @ são os mesmos em todas as redes.");
  await expect(links.getByRole("link", { name: /youtube\.com\/@pessoa\.atenas/ })).toHaveAttribute("target", "_blank");
  await expect(links.getByRole("link", { name: /instagram\.com\/pessoa\.atenas/ })).toHaveAttribute("rel", "noopener noreferrer");
  await expectAccessible(lider, "a fila com os links");
  await expectTouchTargets(lider, "[data-testid=activity-response]");
  await shot(lider, "03-lider-links");
  await answer.getByLabel("Motivo da devolução").selectOption({ label: "o @ é diferente" });
  await answer.getByRole("button", { name: "Devolver: Pessoa Atenas" }).click();
  await expect(lider.getByRole("status")).toHaveText("Entrega devolvida para ajustes.");

  // A pessoa vê o motivo e os links que mandou, corrige e envia de novo.
  await pessoa.goto("/tarefas");
  await expect(card).toContainText("Devolvida: o @ é diferente. Confira os links e envie de novo.");
  await expect(card.getByLabel("YouTube")).toHaveValue("https://www.youtube.com/@pessoa.atenas");
  await shot(pessoa, "04-pessoa-devolvida");
  await card.getByLabel("YouTube").fill("https://youtube.com/@pessoa.atenas.oficial");
  await card.getByRole("button", { name: `Enviar os links e marcar como feito: ${title}` }).click();
  await expect(pessoa.getByRole("status").first()).toHaveText("Entrega enviada. Falta a aprovação.");

  // O líder aprova; os links somem do banco (guarda mínima).
  await lider.reload();
  await answer.getByRole("button", { name: "Aprovar: Pessoa Atenas" }).click();
  await expect(lider.getByRole("status")).toHaveText("Entrega aprovada.");
  const kept = await (await admin(`/rest/v1/activity_response_links?profile_id=eq.${member.id}&select=network`)).json();
  expect(kept).toEqual([]);

  // A pessoa sabe que o líder leu os links dela (ADR 0010).
  await pessoa.goto("/conta/contato");
  await expect(pessoa.getByTestId("contact-views")).toContainText("Líder Atenas viu os links das suas redes numa atividade");
  await shot(pessoa, "05-quem-viu-os-links");
});
