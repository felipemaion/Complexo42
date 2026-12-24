import { createCipheriv, randomBytes } from "node:crypto";
import { mkdirSync } from "node:fs";
import AxeBuilder from "@axe-core/playwright";
import { expect, test, type Browser, type Page } from "@playwright/test";
import { giveHouse } from "./give-house";
import { uniqueEmail } from "./unique-email";
import { TERM_VERSION } from "./term-version";

// Atividades da Nacional, do estado e da casa (#527, ADR 0021), contra um Supabase local: a Nacional publica, o membro vê
// o destaque e entrega, o coordenador da casa publica para uma pessoa e aprova. Quem não cuida recebe 404. Com
// CAPTURAS_DIR, grava as telas a 390 e 1440. Como rodar: ver teams-admin-live.spec.ts.
const API = process.env.E2E_LIVE_SUPABASE_URL;
const SERVICE = process.env.E2E_LIVE_SERVICE_ROLE_KEY;
test.skip(!API || !SERVICE, "precisa do Supabase local e da chave service_role");

const SAO_PAULO = 3550308;
const WCAG_TAGS = ["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa"];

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

async function createPerson(tag: string, inUnit?: string, name?: string): Promise<{ id: string; email: string; password: string }> {
  const email = uniqueEmail(`atividades.${tag}`);
  const password = `Atividades-${tag}-${Date.now()}-teste-longa`;
  const user = await (await admin("/auth/v1/admin/users", { method: "POST", body: JSON.stringify({ email, password, email_confirm: true }) })).json();
  const res = await admin("/rest/v1/profiles", {
    method: "POST",
    headers: { Prefer: "return=minimal" },
    body: JSON.stringify({
      id: user.id,
      // Sem `name`, um valor que não decifra (a tela mostra "Nome indisponível").
      display_name_enc: name ? encryptName(name, user.id) : "v1.AAAAAAAAAAAAAAAA.BBBBBBBBBBBBBBBBBBBBBB",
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
}

/** Alvos de toque de 44 px nos controles da página (fora o cabeçalho). A caixa de seleção conta pelo rótulo, que a envolve. */
async function expectTouchTargets(page: Page): Promise<void> {
  await page.setViewportSize({ width: 390, height: 900 });
  const small = await page.locator("main").locator("button, select, input:not([type=hidden]):not([type=checkbox]), summary, a, label:has(input[type=checkbox])").evaluateAll((elements) =>
    elements
      .filter((el) => (el as HTMLElement).offsetParent !== null && el.getBoundingClientRect().height < 44)
      .map((el) => `${el.tagName} ${el.textContent?.slice(0, 40)} (${Math.round(el.getBoundingClientRect().height)})`),
  );
  expect(small).toEqual([]);
}

async function check(page: Page, name: string): Promise<void> {
  await expectAccessible(page, name);
  await expectTouchTargets(page);
  await shot(page, name);
  await page.setViewportSize({ width: 390, height: 900 });
}

async function newPage(browser: Browser, email: string): Promise<Page> {
  const context = await browser.newContext({ viewport: { width: 390, height: 900 } });
  const page = await context.newPage();
  await signIn(page, email);
  return page;
}

const inDays = (days: number) => {
  const date = new Date();
  date.setUTCDate(date.getUTCDate() + days);
  return date.toISOString().slice(0, 10);
};

async function publish(page: Page, target: RegExp, title: string, person?: string): Promise<void> {
  const select = page.getByLabel("Para quem");
  if (!(await select.isVisible())) await page.getByTestId("create").locator("summary").click(); // B4: recolhido
  const value = await select.locator("option", { hasText: target }).first().getAttribute("value");
  await select.selectOption(value!);
  if (person) await page.getByLabel("Só uma pessoa (opcional)").selectOption({ label: person });
  await page.getByLabel("Título (3 a 120 letras)").fill(title);
  await page.getByLabel("O que fazer (opcional, até 500 letras)").fill("Leia o material e conte o que entendeu no próximo encontro.");
  await page.getByLabel("Prazo").fill(inDays(7));
  await page.getByRole("button", { name: "Publicar atividade" }).click();
  await expect(page.getByRole("status")).toHaveText("Atividade publicada.");
}

test("a Nacional publica, o membro entrega e o coordenador da casa aprova", async ({ browser }) => {
  test.setTimeout(240_000);
  const stamp = randomBytes(3).toString("hex");
  const memberName = `Ana Fictícia ${stamp}`;
  const national = await createPerson("nacional", undefined, `Nina Fictícia ${stamp}`);
  await makeManager(national.id, "br");
  const regionPath = await ownRegion(stamp);
  const leader = await createPerson("casa", regionPath, `Lia Fictícia ${stamp}`);
  const role = await admin("/rest/v1/role_assignments", {
    method: "POST",
    headers: { Prefer: "return=minimal" },
    body: JSON.stringify({ profile_id: leader.id, role: "house_coordinator", unit_id: await unitId(regionPath), house_key: "esparta" }),
  });
  expect(role.status).toBe(201);
  const member = await createPerson("membro", regionPath, memberName);

  const nationalTitle = `Ler o manifesto ${stamp}`;
  const houseTitle = `Organizar o encontro ${stamp}`;

  // Antes de qualquer publicação: a lista de quem acabou de entrar.
  const ana = await newPage(browser, member.email);
  await ana.goto("/tarefas");
  await expect(ana.getByRole("heading", { level: 1, name: "Minhas tarefas" })).toBeVisible();
  await check(ana, "00-sem-atividades");

  // A Nacional: entra pela coordenação e publica.
  const nat = await newPage(browser, national.email);
  await nat.goto("/coordenacao/nacional");
  await nat.getByRole("link", { name: "Atividades abertas a todos" }).click();
  await expect(nat.getByRole("heading", { level: 1, name: "Atividades abertas a todos" })).toBeVisible();
  await check(nat, "01-publicar");
  await publish(nat, /Todas as pessoas do país/, nationalTitle);
  await check(nat, "02-publicada");

  // O membro: destaque no Início e uma lista só.
  await ana.goto("/inicio");
  await expect(ana.getByTestId("national-activities")).toContainText(nationalTitle);
  await check(ana, "03-inicio-destaque");
  await ana.getByRole("link", { name: "Ver e responder" }).click();
  await check(ana, "04-minhas-tarefas");
  const card = ana.getByTestId("my-activity").filter({ hasText: nationalTitle });
  await card.getByRole("button", { name: `Iniciar: ${nationalTitle}` }).click();
  await expect(ana.getByRole("status")).toHaveText("Atividade iniciada.");
  await card.getByRole("button", { name: `Entregar: ${nationalTitle}` }).click();
  await expect(ana.getByRole("status")).toHaveText("Entrega enviada. Falta a aprovação.");
  await expect(card).toContainText("Entregue, aguardando aprovação");
  await check(ana, "05-entregue");

  // O coordenador da casa: publica para uma pessoa e aprova as duas entregas dela.
  const lia = await newPage(browser, leader.email);
  // #637: quem aprova vê o número na aba Coordenação e no Início; quem entregou, não.
  await expect(ana.getByTestId("tab-coordination-count")).toHaveCount(0);
  await lia.goto("/inicio");
  await expect(lia.getByTestId("tab-coordination-count")).toHaveText("1");
  await expect(lia.getByRole("link", { name: "Coordenação 1 entrega para aprovar" })).toBeVisible();
  const toApprove = lia.getByTestId("approvals-link");
  await expect(toApprove).toHaveText(/^Entregas para aprovar\s*1$/);
  await check(lia, "05a-inicio-com-entrega");
  await toApprove.click();
  await expect(lia).toHaveURL(/\/coordenacao\/atividades$/);
  await check(lia, "05b-publicar-casa");
  await publish(lia, /^Casa /, houseTitle, memberName);
  await lia.getByRole("link", { name: `Abrir: ${nationalTitle}` }).click();
  const answer = lia.getByTestId("activity-response").filter({ hasText: memberName });
  await check(lia, "06-fila");
  await answer.getByRole("button", { name: `Devolver para ajustes: ${memberName}` }).click();
  await expect(lia.getByRole("status")).toHaveText("Entrega devolvida para ajustes.");
  await expect(lia.getByTestId("tab-coordination-count")).toHaveCount(0);

  await ana.goto("/tarefas");
  await card.getByRole("button", { name: `Entregar: ${nationalTitle}` }).click();
  const houseCard = ana.getByTestId("my-activity").filter({ hasText: houseTitle });
  await houseCard.getByText("Não vou poder fazer").click();
  await expect(houseCard.getByLabel("Motivo")).toBeVisible();
  await expect(houseCard).toContainText("Só para você");
  await check(ana, "07-recusa");
  await houseCard.getByLabel("Motivo").selectOption({ index: 1 });
  await houseCard.getByRole("button", { name: `Recusar atividade: ${houseTitle}` }).click();
  await expect(ana.getByRole("status")).toContainText("não vai fazer");
  await expect(houseCard).toHaveCount(0);

  await lia.reload();
  await answer.getByRole("button", { name: `Aprovar: ${memberName}` }).click();
  await expect(lia.getByRole("status")).toHaveText("Entrega aprovada.");
  await expect(lia.getByTestId("tab-coordination-count")).toHaveCount(0);
  await expect(answer).toContainText("Aprovada");
  await check(lia, "08-aprovada");
  await lia.goto("/inicio");
  await expect(lia.getByTestId("approvals-link")).toHaveCount(0);

  // A Nacional encerra: o aviso diz o que acontece antes do toque.
  await nat.goto("/coordenacao/atividades");
  await nat.getByRole("link", { name: `Abrir: ${nationalTitle}` }).click();
  await nat.locator("summary", { hasText: "Encerrar atividade" }).click();
  await check(nat, "09-encerrar");
  await nat.getByRole("button", { name: `Encerrar atividade: ${nationalTitle}` }).click();
  await expect(nat.getByRole("status")).toHaveText("Atividade encerrada.");

  // Recusa do banco: a tela volta com um aviso em linguagem comum.
  await nat.goto("/coordenacao/atividades?erro=invalid");
  await expect(nat.locator("main").getByRole("alert")).toContainText("Confira os campos");
  await check(nat, "10-erro");

  // Membro comum não publica nem vê a fila.
  const address = nat.url().split("?")[0]!;
  expect((await ana.goto(address))?.status()).toBe(404);
  expect((await ana.goto("/coordenacao/atividades"))?.status()).toBe(404);
});

/** Encerra pelo banco a atividade que o teste publicou: aberta, ela apareceria em "Minhas tarefas" de quem outros specs criam depois. */
async function closeActivity(title: string): Promise<void> {
  const res = await admin(`/rest/v1/activities?title=eq.${encodeURIComponent(title)}`, { method: "PATCH", headers: { Prefer: "return=minimal" }, body: JSON.stringify({ status: "closed", closed_at: new Date().toISOString() }) });
  expect(res.ok).toBe(true);
}

/**
 * Região própria do teste: atividade aberta à região ou à casa também aparece em "Minhas tarefas" de quem está em br.sp.abc
 * (usada por outros specs, em paralelo), e esconderia a frase de vazio deles. E quem coordena uma casa conta toda entrega
 * da casa naquela região: com a região dividida, a entrega de um teste muda o contador do outro.
 */
async function ownRegion(stamp: string): Promise<string> {
  const [regionType] = (await (await admin("/rest/v1/unit_types?key=eq.region&select=id")).json()) as { id: string }[];
  const created = await admin("/rest/v1/units", {
    method: "POST",
    headers: { Prefer: "return=representation" },
    body: JSON.stringify({ type_id: regionType!.id, parent_id: await unitId("br.sp"), slug: `ativ_${stamp}`, name: `Região da atividade ${stamp}`, path: "x" }),
  });
  expect(created.status).toBe(201);
  const [region] = (await created.json()) as { path: string }[];
  return region!.path;
}

test("o coordenador regional publica para a própria região e aprova (#704)", async ({ browser }) => {
  test.setTimeout(240_000);
  const stamp = randomBytes(3).toString("hex");
  const memberName = `Bia Fictícia ${stamp}`;
  const regionPath = await ownRegion(stamp);
  const regional = await createPerson("regiao", regionPath, `Rui Fictício ${stamp}`);
  await makeManager(regional.id, regionPath);
  const member = await createPerson("membro.regiao", regionPath, memberName);
  const title = `Visitar o bairro ${stamp}`;

  const rui = await newPage(browser, regional.email);
  await rui.goto("/coordenacao");
  await rui.getByRole("link", { name: "Atividades abertas a todos" }).click();
  await expect(rui.getByRole("heading", { level: 1, name: "Atividades abertas a todos" })).toBeVisible();
  // O único destino oferecido é a própria região.
  await expect(rui.getByLabel("Para quem").locator("option:not([value=''])")).toHaveCount(1);
  await check(rui, "10-regional-publicar");
  await publish(rui, /Todas as pessoas de/, title);
  await check(rui, "11-regional-publicada");

  const bia = await newPage(browser, member.email);
  await bia.goto("/tarefas");
  const card = bia.getByTestId("my-activity").filter({ hasText: title });
  await expect(card).toContainText("Da sua região");
  await check(bia, "12-regional-recebida");
  await card.getByRole("button", { name: `Iniciar: ${title}` }).click();
  await expect(bia.getByRole("status")).toHaveText("Atividade iniciada.");
  await card.getByRole("button", { name: `Entregar: ${title}` }).click();
  await expect(bia.getByRole("status")).toHaveText("Entrega enviada. Falta a aprovação.");

  await rui.reload();
  await rui.getByRole("link", { name: title }).click();
  await rui.getByRole("button", { name: `Aprovar: ${memberName}` }).click();
  await expect(rui.getByRole("status")).toBeVisible();
  await check(rui, "13-regional-aprovada");
});

test("o coordenador da equipe vê as atividades dos membros e de qual casa vieram (#704)", async ({ browser }) => {
  test.setTimeout(240_000);
  const stamp = randomBytes(3).toString("hex");
  const regionPath = await ownRegion(stamp);
  const lead = await createPerson("equipe.lider", regionPath, `Lu Fictícia ${stamp}`);
  const member = await createPerson("equipe.membro", regionPath, `Duda Fictícia ${stamp}`);
  const national = await createPerson("equipe.nacional", undefined, `Noa Fictícia ${stamp}`);
  await makeManager(national.id, "br");
  const role = await admin("/rest/v1/role_assignments", {
    method: "POST",
    headers: { Prefer: "return=minimal" },
    body: JSON.stringify({ profile_id: national.id, role: "house_coordinator", unit_id: await unitId(regionPath), house_key: "esparta" }),
  });
  expect(role.status).toBe(201);
  const types = await (await admin("/rest/v1/unit_types?key=eq.team&select=id")).json();
  const created = await admin("/rest/v1/units", {
    method: "POST",
    headers: { Prefer: "return=representation" },
    body: JSON.stringify({ type_id: types[0].id, parent_id: await unitId(regionPath), slug: `eq${stamp}`, name: `Equipe ${stamp}`, path: `${regionPath}.eq${stamp}` }),
  });
  expect(created.status).toBe(201);
  const teamId = (await created.json())[0].id as string;
  for (const [person, memberRole] of [[lead, "lead"], [member, "member"]] as const) {
    await admin(`/rest/v1/unit_members?profile_id=eq.${person.id}&left_at=is.null`, { method: "PATCH", body: JSON.stringify({ left_at: new Date().toISOString() }) });
    const placed = await admin("/rest/v1/unit_members", { method: "POST", headers: { Prefer: "return=minimal" }, body: JSON.stringify({ unit_id: teamId, profile_id: person.id, member_role: memberRole }) });
    expect(placed.status).toBe(201);
  }

  const publisher = await newPage(browser, national.email);
  await publisher.goto("/coordenacao/atividades");
  const houseTitle = `Encontro da casa ${stamp}`;
  await publish(publisher, /^Casa /, houseTitle);

  const lu = await newPage(browser, lead.email);
  await lu.goto(`/tarefas/equipes/${teamId}`);
  await lu.getByRole("link", { name: "Atividades dos membros" }).click();
  const card = lu.getByTestId("member-activities").filter({ hasText: `Duda Fictícia ${stamp}` });
  await expect(card).toContainText(houseTitle);
  await expect(card).toContainText("Casa Esparta");
  await check(lu, "30-atividades-dos-membros");

  const duda = await newPage(browser, member.email);
  await duda.goto(`/tarefas/equipes/${teamId}`);
  await expect(duda.getByRole("link", { name: "Atividades dos membros" })).toHaveCount(0);
  const response = await duda.goto(`/tarefas/equipes/${teamId}/atividades`);
  expect(response!.status()).toBe(404);
  await closeActivity(houseTitle);
});

test("a atividade com medalha concede a medalha na aprovação (#704)", async ({ browser }) => {
  test.setTimeout(240_000);
  const stamp = randomBytes(3).toString("hex");
  const national = await createPerson("medalha.nacional", undefined, `Ivo Fictício ${stamp}`);
  await makeManager(national.id, "br");
  const memberName = `Eva Fictícia ${stamp}`;
  const member = await createPerson("medalha.membro", await ownRegion(stamp), memberName);
  // O banco só concede a quem completou o perfil.
  await admin(`/rest/v1/profiles?id=eq.${member.id}`, { method: "PATCH", body: JSON.stringify({ profile_completed_at: new Date().toISOString() }) });
  const badgeName = `Presença ${stamp}`;
  const badge = await admin("/rest/v1/badges", {
    method: "POST",
    headers: { Prefer: "return=minimal" },
    body: JSON.stringify({ scope_unit_id: await unitId("br"), name: badgeName, rule_type: "manual" }),
  });
  expect(badge.status).toBe(201);
  const title = `Participar do encontro ${stamp}`;

  const nat = await newPage(browser, national.email);
  await nat.goto("/coordenacao/atividades");
  await nat.getByTestId("create").locator("summary").click(); // B4: recolhido
  await nat.getByLabel("Medalha ao cumprir (opcional)").selectOption({ label: badgeName });
  await check(nat, "40-publicar-com-medalha");
  await publish(nat, /Todas as pessoas do país/, title);

  const eva = await newPage(browser, member.email);
  await eva.goto("/tarefas");
  const card = eva.getByTestId("my-activity").filter({ hasText: title });
  await card.getByRole("button", { name: `Iniciar: ${title}` }).click();
  await expect(eva.getByRole("status")).toHaveText("Atividade iniciada.");
  await card.getByRole("button", { name: `Entregar: ${title}` }).click();
  await expect(eva.getByRole("status")).toHaveText("Entrega enviada. Falta a aprovação.");

  await nat.reload();
  await nat.getByRole("link", { name: `Abrir: ${title}` }).click();
  await nat.getByRole("button", { name: `Aprovar: ${memberName}` }).click();
  await expect(nat.getByRole("status")).toHaveText("Entrega aprovada.");

  const awarded = await (await admin(`/rest/v1/profile_badges?profile_id=eq.${member.id}&select=badge:badges(name)`)).json();
  expect(awarded).toEqual([{ badge: { name: badgeName } }]);
  await closeActivity(title);
});
