import { createCipheriv, createHash, randomBytes } from "node:crypto";
import { mkdirSync } from "node:fs";
import AxeBuilder from "@axe-core/playwright";
import { expect, test, type Browser, type Page } from "@playwright/test";
import { giveHouse } from "./give-house";
import { TERM_VERSION } from "./term-version";
import { uniqueDigits, uniqueEmail } from "./unique-email";

// Séries da casa (#605) e trilha da série inicial (#762, ADR 0029), contra um Supabase local: a pessoa de Atenas entra na
// D, envia as etapas; o líder informa o vídeo, devolve uma etapa, confirma as outras e passa a pessoa para a C. Com
// CAPTURAS_DIR, grava as telas a 390 e 1440. Como rodar: ver teams-admin-live.spec.ts.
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

/** Região própria do teste: a lista do líder só tem as pessoas deste spec. */
async function ownRegion(parent = "br.sp"): Promise<string> {
  const stamp = uniqueDigits(8);
  const [regionType] = (await (await admin("/rest/v1/unit_types?key=eq.region&select=id")).json()) as { id: string }[];
  const created = await admin("/rest/v1/units", {
    method: "POST",
    headers: { Prefer: "return=representation" },
    body: JSON.stringify({ type_id: regionType!.id, parent_id: await unitId(parent), slug: `serie_${stamp}`, name: `Região das séries ${stamp}`, path: "x" }),
  });
  expect(created.status).toBe(201);
  const [region] = (await created.json()) as { path: string }[];
  return region!.path;
}

async function createPerson(tag: string, name: string, unitPath: string): Promise<{ id: string; email: string }> {
  const email = uniqueEmail(`series.${tag}`);
  const password = `Series-${tag}-${Date.now()}-teste-longa`;
  const user = await (await admin("/auth/v1/admin/users", { method: "POST", body: JSON.stringify({ email, password, email_confirm: true }) })).json();
  const res = await admin("/rest/v1/profiles", {
    method: "POST",
    headers: { Prefer: "return=minimal" },
    body: JSON.stringify({
      id: user.id, display_name_enc: encrypt(name, `profiles.display_name_enc.${user.id}`), municipality_code: SAO_PAULO, consent_version: TERM_VERSION,
      access_status: "active", status: "active",
    }),
  });
  expect(res.status).toBe(201);
  const contact = await admin("/rest/v1/profile_contacts", {
    method: "POST",
    headers: { Prefer: "return=minimal" },
    body: JSON.stringify({
      profile_id: user.id,
      whatsapp_enc: encrypt("+5511912345678", `profile_contacts.whatsapp_enc.${user.id}`),
      whatsapp_hmac: createHash("sha256").update(`${user.id}-series`).digest("hex"),
    }),
  });
  expect(contact.status).toBe(201);
  await giveHouse(admin, user.id, "atenas");
  await admin("/rest/v1/consent_acceptances", { method: "POST", headers: { Prefer: "return=minimal" }, body: JSON.stringify({ user_id: user.id, version: TERM_VERSION }) });
  await admin(`/rest/v1/unit_members?profile_id=eq.${user.id}&left_at=is.null`, { method: "PATCH", body: JSON.stringify({ left_at: new Date().toISOString() }) });
  const placed = await admin("/rest/v1/unit_members", { method: "POST", headers: { Prefer: "return=minimal" }, body: JSON.stringify({ unit_id: await unitId(unitPath), profile_id: user.id }) });
  expect(placed.status).toBe(201);
  return { id: user.id, email };
}

async function newPage(browser: Browser, email: string): Promise<Page> {
  const context = await browser.newContext({ viewport: { width: 390, height: 900 } });
  const page = await context.newPage();
  const link = await (await admin("/auth/v1/admin/generate_link", { method: "POST", body: JSON.stringify({ type: "magiclink", email }) })).json();
  await page.goto(`/auth/confirmar?token_hash=${link.hashed_token ?? link.properties?.hashed_token}&type=email`);
  await page.getByRole("button", { name: "Entrar" }).click();
  await expect(page).toHaveURL(/\/(inicio|casa)$/);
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
  await page.setViewportSize({ width: 390, height: 900 });
}

const SHOTS = process.env.CAPTURAS_DIR;

/** Tema claro, página inteira, nos dois tamanhos; só com CAPTURAS_DIR. */
async function shot(page: Page, name: string): Promise<void> {
  if (!SHOTS) return;
  mkdirSync(SHOTS, { recursive: true });
  await page.emulateMedia({ colorScheme: "light", reducedMotion: "reduce" });
  for (const width of [390, 1440]) {
    await page.setViewportSize({ width, height: 900 });
    // Dois quadros: sem isso, a captura sai com a altura e o cabeçalho da largura anterior.
    await page.evaluate(() => new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done))));
    await page.screenshot({ path: `${SHOTS}/${name}-${width}.png`, fullPage: true });
  }
  await page.setViewportSize({ width: 390, height: 900 });
}

/** Abre o formulário de uma etapa da trilha. */
async function openItem(page: Page, key: string) {
  const item = page.getByTestId(`trail-item-${key}`);
  await item.locator("summary").click();
  return item;
}

/** Alvos de toque de 44 px na trilha; a caixa de seleção conta pelo rótulo, que a envolve. */
async function expectTargets(page: Page): Promise<void> {
  const small = await page
    .getByTestId("series-trail")
    .locator("button, select, input:not([type=hidden]):not([type=checkbox]), summary, label:has(input[type=checkbox])")
    .evaluateAll((elements) =>
      elements
        .filter((el) => (el as HTMLElement).offsetParent !== null && el.getBoundingClientRect().height < 44)
        .map((el) => `${el.tagName} ${el.textContent?.slice(0, 40)} (${Math.round(el.getBoundingClientRect().height)})`),
    );
  expect(small).toEqual([]);
}

test("a pessoa cumpre a trilha da D, o líder confere e a passa para a C", async ({ browser }) => {
  test.setTimeout(180_000);
  const region = await ownRegion();
  const regionId = await unitId(region);
  const leader = await createPerson("lider", "Líder Atenas", region);
  const member = await createPerson("membro", "Pessoa Atenas", region);
  const role = await admin("/rest/v1/role_assignments", {
    method: "POST",
    headers: { Prefer: "return=minimal" },
    body: JSON.stringify({ profile_id: leader.id, role: "house_coordinator", unit_id: regionId, house_key: "atenas" }),
  });
  expect(role.status).toBe(201);
  const members = `/coordenacao/casa/atenas/${regionId}/membros`;

  const lead = await newPage(browser, leader.email);
  await lead.goto(members);
  await expect(lead.getByRole("listitem").filter({ hasText: "Pessoa Atenas" })).toContainText("Falta informar o vídeo da análise.");
  await lead.getByRole("link", { name: /Ver trilha\s*: Pessoa Atenas/ }).click();
  await lead.getByLabel("Vídeo que esta pessoa vai analisar (link https)").fill("https://youtu.be/video-da-analise");
  await lead.getByRole("button", { name: "Salvar o vídeo" }).click();
  await expect(lead.getByRole("status")).toHaveText("Vídeo salvo.");

  const person = await newPage(browser, member.email);
  await person.goto("/casa");
  await expect(person.getByTestId("my-series")).toContainText("D");
  await expect(person.getByTestId("series-trail")).toContainText("0 de 3 etapas obrigatórias confirmadas.");
  await shot(person, "01-pessoa-trilha-vazia");

  let item = await openItem(person, "columns");
  for (const label of ["Tecnologia", "Natureza", "Saúde"]) await item.getByLabel(label).check();
  await item.getByRole("button", { name: "Enviar para o líder" }).click();
  await expect(person.getByTestId("trail-item-columns")).toContainText("Enviado, esperando o líder");

  item = await openItem(person, "networks");
  await item.getByLabel("YouTube").fill("https://youtube.com/@pessoa");
  await item.getByLabel("Instagram").fill("https://instagram.com/pessoa");
  await item.getByLabel("TikTok").fill("https://tiktok.com/@pessoa");
  await item.getByLabel("Kwai").fill("https://kwai.com/@pessoa");
  await item.getByLabel("X", { exact: true }).fill("https://x.com/pessoa");
  await shot(person, "02-pessoa-preenchendo-redes");
  await item.getByRole("button", { name: "Enviar para o líder" }).click();
  await expect(person.getByTestId("trail-item-networks")).toContainText("Enviado, esperando o líder");

  // Recusa: o que foi digitado continua nos campos.
  item = await openItem(person, "old_profile");
  await item.getByRole("button", { name: "Salvar sem enviar" }).click();
  await expect(item.getByRole("alert")).toContainText("Confira o que foi preenchido");
  await expect(item.getByRole("status")).toHaveCount(0);
  await expect(person.getByTestId("trail-item-networks").getByRole("status")).toHaveText("Enviado.");
  await shot(person, "12-pessoa-erro-depois-de-enviar");
  item = await openItem(person, "analysis");
  await expect(item.getByRole("link", { name: "Assistir ao vídeo" })).toBeVisible();
  await item.getByRole("textbox").fill("A luz é frontal e a fala é curta. Eu cortaria a abertura e legendaria o vídeo.");
  await expectTargets(person);
  await expectAccessible(person, "trilha da pessoa");
  await item.getByRole("button", { name: "Salvar sem enviar" }).click();
  await expect(person.getByRole("status")).toHaveText("Salvo. Falta enviar.");
  item = await openItem(person, "analysis");
  await expect(item.getByRole("textbox")).toHaveValue(/A luz é frontal/);
  await item.getByRole("button", { name: "Enviar para o líder" }).click();
  await expect(person.getByTestId("trail-item-analysis")).toContainText("Enviado, esperando o líder");
  await shot(person, "03-pessoa-enviado");

  await lead.goto(members);
  await shot(lead, "04-lider-membros");
  await expectAccessible(lead, "membros da casa");
  await lead.getByRole("link", { name: /Conferir trilha \(3 para confirmar\)/ }).click();
  await expect(lead.getByRole("heading", { level: 1 })).toHaveText("Trilha de Pessoa Atenas");
  await expect(lead.getByTestId("review-columns")).toContainText("Esperando a sua confirmação");
  await shot(lead, "05-lider-conferir");
  await expectAccessible(lead, "trilha para o líder");
  const columns = lead.getByTestId("review-columns");
  await columns.getByLabel("Motivo da devolução").selectOption("incomplete");
  await columns.getByRole("button", { name: "Devolver" }).click();
  await expect(columns).toContainText("Devolvido: incompleto");

  await person.goto("/casa");
  await expect(person.getByTestId("trail-item-columns")).toContainText("Devolvido: incompleto. Corrija e envie de novo.");
  await expect(person.getByTestId("trail-item-columns").locator("summary")).toHaveText(/^Corrigir/);
  await shot(person, "06-pessoa-devolvido");
  await expectAccessible(person, "etapa devolvida");
  item = await openItem(person, "columns");
  await expect(item.getByLabel("Tecnologia")).toBeChecked();
  await item.getByRole("button", { name: "Enviar para o líder" }).click();
  await expect(person.getByTestId("trail-item-columns")).toContainText("Enviado, esperando o líder");

  await lead.reload();
  await expect(lead.getByTestId("trail-complete")).toHaveCount(0);
  for (const key of ["networks", "columns", "analysis"]) {
    await lead.getByTestId(`review-${key}`).getByRole("button", { name: "Confirmar" }).click();
    await expect(lead.getByTestId(`review-${key}`)).toContainText("Confirmado");
  }
  await shot(lead, "07-lider-confirmado");

  // O próximo passo está na própria página, sem voltar à lista.
  await expectAccessible(lead, "trilha confirmada, para o líder");
  await lead.getByTestId("trail-complete").getByRole("button", { name: "Passar para a série C" }).click();
  await expect(lead.getByTestId("series-changed")).toBeVisible();
  const row = lead.getByRole("listitem").filter({ hasText: "Pessoa Atenas" });
  await expect(row.getByTestId("member-series")).toHaveText("Série C");
  await row.locator("summary").first().click();
  await shot(lead, "08-lider-mudando-serie");

  // Depois da D, quem muda a série ainda lê os links confirmados, sem nada para conferir (6.2 A).
  await row.getByRole("link", { name: /Ver trilha\s*: Pessoa Atenas/ }).click();
  await expect(lead.getByTestId("review-networks").getByRole("link")).toHaveCount(5);
  await expect(lead.getByTestId("review-networks")).toContainText("enquanto a pessoa estiver na casa");
  await expect(lead.getByRole("button", { name: "Confirmar" })).toHaveCount(0);
  await expectAccessible(lead, "links confirmados, depois da D");
  await shot(lead, "13-lider-links-guardados");

  await person.goto("/casa");
  await expect(person.getByTestId("my-series")).toContainText("C");
  await expect(person.getByTestId("series-trail")).toHaveCount(0);
  await shot(person, "09-pessoa-serie-c");
});

test("fora do prazo a pessoa ainda envia, e os dois lados veem quando o envio é apagado", async ({ browser }) => {
  test.setTimeout(120_000);
  const region = await ownRegion();
  const regionId = await unitId(region);
  const leader = await createPerson("lider-atraso", "Líder Atraso", region);
  const member = await createPerson("atraso", "Pessoa Atrasada", region);
  const role = await admin("/rest/v1/role_assignments", {
    method: "POST",
    headers: { Prefer: "return=minimal" },
    body: JSON.stringify({ profile_id: leader.id, role: "house_coordinator", unit_id: regionId, house_key: "atenas" }),
  });
  expect(role.status).toBe(201);
  // O prazo conta do mais recente entre o aceite, o início da trilha na casa e a volta à D; só o início é de todos.
  const [house] = (await (await admin("/rest/v1/series_trail_houses?house_key=eq.atenas&select=active_since")).json()) as { active_since: string }[];
  const longAgo = new Date(Date.now() - 200 * 24 * 60 * 60 * 1000).toISOString();
  const activeSince = (value: string) => admin("/rest/v1/series_trail_houses?house_key=eq.atenas", { method: "PATCH", body: JSON.stringify({ active_since: value }) });
  const accepted = await admin(`/rest/v1/house_members?profile_id=eq.${member.id}&left_at=is.null`, { method: "PATCH", body: JSON.stringify({ joined_at: longAgo, accepted_at: longAgo }) });
  expect(accepted.status).toBe(204);
  expect((await activeSince(longAgo)).status).toBe(204);
  try {
    const person = await newPage(browser, member.email);
    await person.goto("/casa");
    await expect(person.getByTestId("series-trail")).toContainText("Você continua na série D e ainda pode enviar.");
    const item = await openItem(person, "analysis");
    await item.getByRole("textbox").fill("A luz é frontal e a fala é curta.");
    await item.getByRole("button", { name: "Enviar para o líder" }).click();
    await expect(person.getByTestId("trail-item-analysis")).toContainText("Se o líder não conferir, este envio é apagado em");
    await shot(person, "10-pessoa-fora-do-prazo");
    await expectAccessible(person, "trilha fora do prazo");

    const lead = await newPage(browser, leader.email);
    await lead.goto(`/coordenacao/casa/atenas/${regionId}/membros`);
    const row = lead.getByRole("listitem").filter({ hasText: "Pessoa Atrasada" });
    await expect(row).toContainText("Fora do prazo da trilha.");
    await expect(row).toContainText("Depois disso, o envio é apagado.");
    await shot(lead, "11-lider-aviso-de-apagamento");
    await expectAccessible(lead, "membros com aviso de apagamento");
  } finally {
    await activeSince(house!.active_since);
  }
});

test("a Nacional muda a série e confere a trilha de um líder sem líder acima (#823)", async ({ browser }) => {
  test.setTimeout(180_000);
  const region = await ownRegion();
  const stamp = uniqueDigits(6);
  const top = await createPerson("lider-topo", `Líder Topo ${stamp}`, region);
  const below = await createPerson("lider-abaixo", `Líder Abaixo ${stamp}`, region);
  const national = await createPerson("nacional", `Gestora Nacional ${stamp}`, region);
  const state = await createPerson("estadual", `Gestor Estadual ${stamp}`, region);
  const [spId, regionId, brId] = [await unitId("br.sp"), await unitId(region), await unitId("br")];
  // Um pedido por formato: o papel de casa leva a casa.
  for (const body of [
    { profile_id: top.id, role: "house_coordinator", unit_id: spId, house_key: "atenas" },
    { profile_id: below.id, role: "house_coordinator", unit_id: regionId, house_key: "atenas" },
    { profile_id: national.id, role: "manager", unit_id: brId },
    { profile_id: state.id, role: "manager", unit_id: spId },
  ]) {
    const role = await admin("/rest/v1/role_assignments", { method: "POST", headers: { Prefer: "return=minimal" }, body: JSON.stringify(body) });
    expect(role.status).toBe(201);
  }

  const leader = await newPage(browser, top.email);
  await leader.goto("/casa");
  let item = await openItem(leader, "columns");
  for (const label of ["Tecnologia", "Natureza", "Saúde"]) await item.getByLabel(label).check();
  await item.getByRole("button", { name: "Enviar para o líder" }).click();
  await expect(leader.getByTestId("trail-item-columns")).toContainText("Enviado, esperando o líder");
  item = await openItem(leader, "networks");
  await item.getByLabel("YouTube").fill("https://youtube.com/@lider");
  await item.getByLabel("Instagram").fill("https://instagram.com/lider");
  await item.getByLabel("TikTok").fill("https://tiktok.com/@lider");
  await item.getByLabel("Kwai").fill("https://kwai.com/@lider");
  await item.getByLabel("X", { exact: true }).fill("https://x.com/lider");
  await item.getByRole("button", { name: "Enviar para o líder" }).click();
  await expect(leader.getByTestId("trail-item-networks")).toContainText("Enviado, esperando o líder");

  const page = await newPage(browser, national.email);
  await page.goto("/coordenacao/nacional");
  await shot(page, "20-nacional-menu");
  await expect(page.getByRole("link", { name: "Séries que a Nacional confere" })).toBeVisible();
  await page.getByTestId("pending").getByRole("link", { name: /para conferir$/ }).click();
  await expect(page).toHaveURL(/\/coordenacao\/series$/);
  const row = page.getByTestId("series-person").filter({ hasText: `Líder Topo ${stamp}` });
  await expect(row).toContainText("Falta informar o vídeo da análise.");
  await expect(row.getByTestId("member-series")).toHaveText("Série D");
  await expect(page.getByText(`Líder Abaixo ${stamp}`)).toHaveCount(0);
  await shot(page, "21-nacional-lista");
  await expectAccessible(page, "séries que a Nacional confere");

  await row.getByRole("link", { name: /Conferir trilha \(2 para confirmar\)/ }).click();
  await expect(page.getByRole("heading", { level: 1 })).toHaveText(`Trilha de Líder Topo ${stamp}`);
  await shot(page, "22-nacional-conferir");
  await expectAccessible(page, "trilha de um líder, para a Nacional");
  await page.getByLabel("Vídeo que esta pessoa vai analisar (link https)").fill("https://youtu.be/video-do-lider");
  await page.getByRole("button", { name: "Salvar o vídeo" }).click();
  await expect(page.getByRole("status")).toHaveText("Vídeo salvo.");
  await page.getByTestId("review-networks").getByRole("button", { name: "Confirmar" }).click();
  await expect(page.getByTestId("review-networks")).toContainText("Confirmado");
  const columns = page.getByTestId("review-columns");
  await columns.getByLabel("Motivo da devolução").selectOption("incomplete");
  await columns.getByRole("button", { name: "Devolver" }).click();
  await expect(columns).toContainText("Devolvido: incompleto");

  await page.getByRole("link", { name: "Séries que a Nacional confere" }).last().click();
  await row.locator("summary").click();
  await shot(page, "23-nacional-mudando-serie");
  await row.getByLabel("Mudar para").selectOption("b|direct_entry");
  await row.getByRole("button", { name: "Salvar série" }).click();
  await expect(page.getByTestId("series-changed")).toBeVisible();
  await expect(row.getByTestId("member-series")).toHaveText("Série B");
  await shot(page, "24-nacional-serie-mudada");
  // Fora da primeira série ficam só as etapas confirmadas, com os links guardados e nada para conferir (6.2 A).
  await row.getByRole("link", { name: /Ver trilha/ }).click();
  await expect(page.getByTestId("review-networks").getByRole("link")).toHaveCount(5);
  await expect(page.getByTestId("review-columns")).toHaveCount(0);
  await expect(page.getByRole("button", { name: "Confirmar" })).toHaveCount(0);
  await shot(page, "25-nacional-links-guardados");

  const manager = await newPage(browser, state.email);
  for (const path of ["/coordenacao/series", `/coordenacao/series/${top.id}`]) expect((await manager.goto(path))?.status(), path).toBe(404);
  await manager.goto("/coordenacao/estadual/sp");
  await expect(manager.getByRole("link", { name: "Séries que a Nacional confere" })).toHaveCount(0);
});

test("a Nacional confere o membro de uma região sem líder da casa (#828)", async ({ browser }) => {
  test.setTimeout(120_000);
  const stamp = uniqueDigits(6);
  // Outro estado: o líder de São Paulo do teste anterior alcançaria a região.
  const region = await ownRegion("br.mg");
  const member = await createPerson("sem-lider", `Membro Sozinho ${stamp}`, region);
  const national = await createPerson("nacional-2", `Gestor Nacional ${stamp}`, region);
  const role = await admin("/rest/v1/role_assignments", {
    method: "POST",
    headers: { Prefer: "return=minimal" },
    body: JSON.stringify({ profile_id: national.id, role: "manager", unit_id: await unitId("br") }),
  });
  expect(role.status).toBe(201);

  const person = await newPage(browser, member.email);
  await person.goto("/casa");
  const item = await openItem(person, "columns");
  for (const label of ["Tecnologia", "Natureza", "Saúde"]) await item.getByLabel(label).check();
  await item.getByRole("button", { name: "Enviar para o líder" }).click();
  await expect(person.getByTestId("trail-item-columns")).toContainText("Enviado, esperando o líder");

  const page = await newPage(browser, national.email);
  await page.goto("/coordenacao/series");
  await page.getByLabel("Buscar pessoa, casa ou unidade").fill(`sozinho ${stamp}`);
  await page.getByRole("button", { name: "Buscar" }).click();
  await expect(page.getByTestId("series-person")).toHaveCount(1);
  const row = page.getByTestId("series-person");
  await expect(row).toContainText("Região das séries");
  await expect(row).not.toContainText("Líder de");
  await shot(page, "30-nacional-busca");
  await expectAccessible(page, "séries que a Nacional confere, com busca");
  await row.getByRole("link", { name: /Conferir trilha \(1 para confirmar\)/ }).click();
  await page.getByTestId("review-columns").getByRole("button", { name: "Confirmar" }).click();
  await expect(page.getByTestId("review-columns")).toContainText("Confirmado");
  await page.goto("/coordenacao/series");
  await shot(page, "31-nacional-lista");
});
