import { createCipheriv, randomBytes } from "node:crypto";
import { mkdirSync } from "node:fs";
import AxeBuilder from "@axe-core/playwright";
import { expect, test, type Browser, type Page } from "@playwright/test";
import { giveHouse } from "./give-house";
import { uniqueDigits, uniqueEmail } from "./unique-email";

// Cursos da casa (#740, ADR 0026), contra um Supabase local: o líder de Atenas cria um curso em vídeo aberto às demais
// casas da região e uma aula online só para a casa. A pessoa de Atenas vê os dois como obrigatórios; a de Esparta vê só o
// aberto, como optativo, marca feito e o líder confirma. Com CAPTURAS_DIR, grava as telas a 390 e 1440. Como rodar: ver
// teams-admin-live.spec.ts.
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

/**
 * Região própria do teste, como em activities-live: o curso aberto às demais casas aparece em "Minhas tarefas" de todos
 * da unidade, e em br.sp.abc (usada por outros specs, em paralelo) esconderia a frase de vazio deles.
 */
async function ownRegion(): Promise<string> {
  const stamp = uniqueDigits(8);
  const [regionType] = (await (await admin("/rest/v1/unit_types?key=eq.region&select=id")).json()) as { id: string }[];
  const created = await admin("/rest/v1/units", {
    method: "POST",
    headers: { Prefer: "return=representation" },
    body: JSON.stringify({ type_id: regionType!.id, parent_id: await unitId("br.sp"), slug: `curso_${stamp}`, name: `Região do curso ${stamp}`, path: "x" }),
  });
  expect(created.status).toBe(201);
  const [region] = (await created.json()) as { path: string }[];
  return region!.path;
}

async function createPerson(tag: string, house: string, name: string, unitPath: string): Promise<{ id: string; email: string }> {
  const email = uniqueEmail(`cursos.${tag}`);
  const password = `Cursos-${tag}-${Date.now()}-teste-longa`;
  const user = await (await admin("/auth/v1/admin/users", { method: "POST", body: JSON.stringify({ email, password, email_confirm: true }) })).json();
  const res = await admin("/rest/v1/profiles", {
    method: "POST",
    headers: { Prefer: "return=minimal" },
    body: JSON.stringify({
      id: user.id, display_name_enc: encryptName(name, user.id), municipality_code: SAO_PAULO, consent_version: "v1",
      access_status: "active", status: "active",
    }),
  });
  expect(res.status).toBe(201);
  await giveHouse(admin, user.id, house);
  await admin("/rest/v1/consent_acceptances", { method: "POST", headers: { Prefer: "return=minimal" }, body: JSON.stringify({ user_id: user.id, version: "v1" }) });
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

async function expectAccessible(page: Page, where: string, area = "#cursos"): Promise<void> {
  await page.emulateMedia({ colorScheme: "dark", reducedMotion: "reduce" });
  for (const width of [390, 1440]) {
    await page.setViewportSize({ width, height: 900 });
    const label = `${where} (${width}px)`;
    const extra = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
    expect(extra, `rolagem horizontal em ${label}`).toBeLessThanOrEqual(0);
    const { violations } = await new AxeBuilder({ page }).include(area).withTags(WCAG_TAGS).analyze();
    expect(violations.map((v) => `${v.id}: ${v.nodes.map((n) => n.target.join(" ")).join(", ")}`), label).toEqual([]);
  }
}

/** Alvos de toque de 44 px na seção de cursos. O rádio conta pelo rótulo, que o envolve e tem 44 px. */
async function expectTouchTargets(page: Page, area = "#cursos"): Promise<void> {
  await page.setViewportSize({ width: 390, height: 900 });
  const small = await page.locator(area).locator("button, select, input:not([type=hidden]):not([type=radio]), summary, a, label:has(input[type=radio])").evaluateAll((elements) =>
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

test("o líder cria cursos; a casa vê como obrigatório, a outra casa como optativo, marca feito e o líder confirma", async ({ browser }) => {
  test.setTimeout(180_000);
  const region = await ownRegion();
  const leader = await createPerson("lider", "atenas", "Líder Atenas", region);
  const own = await createPerson("atenas", "atenas", "Pessoa Atenas", region);
  const other = await createPerson("esparta", "esparta", "Pessoa Esparta", region);
  const role = await admin("/rest/v1/role_assignments", {
    method: "POST",
    headers: { Prefer: "return=minimal" },
    body: JSON.stringify({ profile_id: leader.id, role: "house_coordinator", unit_id: await unitId(region), house_key: "atenas" }),
  });
  expect(role.status).toBe(201);
  const videoTitle = `Gestão de crise ${Date.now()}`;
  const onlineTitle = `Aula de panfletagem ${Date.now()}`;

  // 1. O líder cria um vídeo aberto às demais casas e uma aula online só para a casa.
  const lead = await newPage(browser, leader.email);
  await lead.goto("/casa");
  const courses = lead.locator("#cursos");
  await expect(courses.getByRole("heading", { name: "Cursos", exact: true })).toBeVisible();
  await courses.getByText("Novo curso").click();
  const form = courses.getByTestId("new-course").getByTestId("course-form");
  await expect(form.getByText("Não inclua dados pessoais nem cite pessoas.")).toBeVisible();
  // Presencial pede o local, e não o link: o seletor do CSS já o escondeu por causa do "_" do valor.
  await form.getByRole("radio", { name: "Presencial" }).check();
  await expect(form.locator("input[name=local]")).toBeVisible();
  await expect(form.locator("input[name=link]")).toBeHidden();
  await form.getByRole("radio", { name: "Vídeo" }).check();
  await expect(form.locator("input[name=local]")).toBeHidden();
  await expectAccessible(lead, "novo curso");
  await expectTouchTargets(lead);
  await shot(lead, "cursos-novo");
  await form.getByLabel("Título (3 a 120 letras)").fill(videoTitle);
  await form.getByRole("radio", { name: "Vídeo" }).check();
  await form.getByLabel("Link", { exact: true }).fill("https://golpe.example/video");
  await form.getByLabel("Prazo para marcar como feito").fill(isoDay(7));
  await form.getByRole("radio", { name: "Aberto às demais casas da região" }).check();
  await form.getByRole("button", { name: "Publicar curso" }).click();
  await expect(courses.getByRole("alert")).toContainText("Confira os campos");
  await courses.getByText("Novo curso").click();
  await form.getByLabel("Título (3 a 120 letras)").fill(videoTitle);
  await form.getByRole("radio", { name: "Vídeo" }).check();
  await form.getByLabel("Link", { exact: true }).fill("https://youtu.be/abc123");
  await form.getByLabel("Prazo para marcar como feito").fill(isoDay(7));
  await form.getByRole("radio", { name: "Aberto às demais casas da região" }).check();
  await form.getByRole("button", { name: "Publicar curso" }).click();
  await expect(courses.getByRole("status")).toContainText("Curso publicado.");

  await courses.getByText("Novo curso").click();
  await form.getByLabel("Título (3 a 120 letras)").fill(onlineTitle);
  await form.getByRole("radio", { name: "Aula online" }).check();
  await form.getByLabel("Link", { exact: true }).fill("https://meet.google.com/abc-defg-hij");
  await form.getByLabel("Dia").fill(isoDay(2));
  await form.getByLabel("Começa às").fill("19:00");
  await form.getByLabel("Termina às").fill("21:00");
  await form.getByLabel("Prazo para marcar como feito").fill(isoDay(3));
  await form.getByRole("radio", { name: "Só para esta casa" }).check();
  await form.getByRole("button", { name: "Publicar curso" }).click();
  await expect(courses.getByRole("status")).toContainText("Curso publicado.");
  // Quem edita vê o link da aula antes da hora.
  const leaderOnline = courses.getByTestId("course-card").filter({ hasText: onlineTitle });
  await expect(leaderOnline.getByRole("link", { name: /Entrar na aula/ })).toBeVisible();
  // ... e o aviso de que os membros só o veem perto da hora.
  await expect(leaderOnline.getByText("Os membros veem o link a partir de 30 minutos antes do início.")).toBeVisible();

  // 2. A pessoa de Atenas: os dois, obrigatórios; o link da aula ainda não aparece.
  const mine = await newPage(browser, own.email);
  await mine.goto("/casa");
  // No celular, o atalho no alto leva direto aos cursos.
  await mine.getByRole("link", { name: /^Ver cursos/ }).click();
  await expect(mine).toHaveURL(/\/casa#cursos$/);
  const ownCourses = mine.locator("#cursos");
  await expect(ownCourses.getByTestId("course-card").filter({ hasText: videoTitle }).getByText("Obrigatório")).toBeVisible();
  const online = ownCourses.getByTestId("course-card").filter({ hasText: onlineTitle });
  await expect(online.getByText("O link da aula aparece 30 minutos antes do início.")).toBeVisible();
  await expect(online.getByRole("link", { name: /Entrar na aula/ })).toHaveCount(0);
  await expect(online.getByText(/das 19:00 às 21:00/)).toBeVisible();
  await expectAccessible(mine, "cursos da casa");
  await expectTouchTargets(mine);
  await shot(mine, "cursos-casa");

  // Em Novidades, a casa de origem não recebe o convite (#746).
  await mine.goto("/inicio");
  await expect(mine.getByTestId("home-greeting")).toBeVisible();
  await expect(mine.getByTestId("news-courses")).toHaveCount(0);

  // 3. A pessoa de Esparta: o convite em Novidades acompanha a edição e leva ao curso.
  const visitor = await newPage(browser, other.email);
  await visitor.goto("/inicio");
  const invite = visitor.getByTestId("news-courses");
  await expect(invite).toContainText(videoTitle);
  await expect(invite).toContainText("Da casa Atenas");
  await expect(invite).not.toContainText(onlineTitle);
  await expect(invite.getByTestId("worth")).toHaveText("Vale 10 pontos");
  await shot(visitor, "746-novidades");
  const newTitle = `${videoTitle} (nova turma)`;
  const edited = courses.getByTestId("course-card").filter({ hasText: videoTitle });
  await edited.locator("summary").click();
  await edited.getByLabel("Título (3 a 120 letras)").fill(newTitle);
  await edited.getByRole("button", { name: "Salvar alterações" }).click();
  await expect(courses.getByRole("status")).toContainText("Curso atualizado.");
  await visitor.reload();
  await invite.getByRole("link", { name: newTitle }).click();
  await expect(visitor).toHaveURL(/\/casa#curso-[0-9a-f-]{36}$/);
  await expect(visitor.getByTestId("course-card").filter({ hasText: newTitle })).toBeInViewport();

  // Em Minha casa, só o aberto, como optativo, com o link do vídeo em outra aba.
  const otherCourses = visitor.locator("#cursos");
  await expect(otherCourses.getByRole("heading", { name: "Abertos de outras casas" })).toBeVisible();
  await expect(otherCourses.getByText(onlineTitle)).toHaveCount(0);
  const open = otherCourses.getByTestId("course-card").filter({ hasText: videoTitle });
  await expect(open.getByText("Optativo")).toBeVisible();
  await expect(open.getByText("Da casa Atenas")).toBeVisible();
  const video = open.getByRole("link", { name: /Abrir no YouTube/ });
  await expect(video).toHaveAttribute("href", "https://youtu.be/abc123");
  await expect(video).toHaveAttribute("target", "_blank");
  await expect(video).toHaveAttribute("rel", "noopener noreferrer");
  await open.getByRole("button", { name: `Marcar como feito: ${newTitle}` }).click();
  await expect(otherCourses.getByRole("status")).toContainText("Marcado como feito.");
  await expect(otherCourses.getByTestId("course-card").filter({ hasText: videoTitle })).toContainText("Feito, falta a confirmação do líder");
  await expectAccessible(visitor, "cursos de outra casa");
  await shot(visitor, "cursos-outra-casa");
  // Depois de marcar, o convite sai de Novidades.
  await visitor.goto("/inicio");
  await expect(visitor.getByTestId("home-greeting")).toBeVisible();
  await expect(visitor.getByTestId("news-courses")).toHaveCount(0);
  // Em "Minhas tarefas", o curso aberto aparece como optativo.
  await visitor.goto("/tarefas");
  // O selo leva aos cursos em Minha casa.
  await visitor.getByTestId("my-activity").filter({ hasText: videoTitle }).getByRole("link", { name: "Curso aberto · optativo" }).click();
  await expect(visitor).toHaveURL(/\/casa#cursos$/);

  // 4. O líder da casa de origem confirma.
  await lead.goto("/casa");
  await courses.getByTestId("course-card").filter({ hasText: videoTitle }).getByRole("link", { name: "Ver quem marcou feito e confirmar" }).click();
  await lead.getByRole("button", { name: "Aprovar: Pessoa Esparta" }).click();
  // A confirmação termina no servidor depois do clique: recarrega a tela da pessoa até ela aparecer.
  await expect(async () => {
    await visitor.goto("/casa");
    await expect(visitor.locator("#cursos").getByTestId("course-card").filter({ hasText: videoTitle })).toContainText("Feito e confirmado", {
      timeout: 2_000,
    });
  }).toPass({ timeout: 15_000 });
});

// Pontos (#32, ADR 0006): o líder publica com valor e troca antes da primeira resposta; a pessoa de outra casa cumpre e vê o
// extrato; o líder vê só os da casa dele, sem corrigir; a gestão da região corrige com motivo.
test("o curso vale pontos: publicar, trocar o valor, cumprir, ver o extrato e corrigir", async ({ browser }) => {
  test.setTimeout(180_000);
  const region = await ownRegion();
  const leader = await createPerson("pontos.lider", "atenas", "Líder Atenas", region);
  const other = await createPerson("pontos.esparta", "esparta", "Pessoa Esparta", region);
  const peer = await createPerson("pontos.colega", "esparta", "Colega Esparta", region);
  const manager = await createPerson("pontos.gestao", "esparta", "Gestão da Região", region);
  for (const role of [
    { profile_id: leader.id, role: "house_coordinator", house_key: "atenas" },
    { profile_id: manager.id, role: "manager", house_key: null },
  ]) {
    const given = await admin("/rest/v1/role_assignments", { method: "POST", headers: { Prefer: "return=minimal" }, body: JSON.stringify({ ...role, unit_id: await unitId(region) }) });
    expect(given.status).toBe(201);
  }
  const title = `Oratória ${Date.now()}`;

  // 1. O líder publica: o padrão é 10; escolhe 20 e depois troca para 30.
  const lead = await newPage(browser, leader.email);
  await lead.goto("/casa");
  const courses = lead.locator("#cursos");
  await courses.getByText("Novo curso").click();
  const form = courses.getByTestId("new-course").getByTestId("course-form");
  await expect(form.getByLabel("Pontos ao cumprir")).toHaveValue("10");
  await form.getByLabel("Título (3 a 120 letras)").fill(title);
  await form.getByLabel("Link", { exact: true }).fill("https://youtu.be/abc123");
  await form.getByLabel("Prazo para marcar como feito").fill(isoDay(7));
  await form.getByRole("radio", { name: "Aberto às demais casas da região" }).check();
  await form.getByLabel("Pontos ao cumprir").selectOption("20");
  await shot(lead, "pontos-curso-novo");
  await form.getByRole("button", { name: "Publicar curso" }).click();
  await expect(courses.getByRole("status")).toContainText("Curso publicado.");
  const card = courses.getByTestId("course-card").filter({ hasText: title });
  await expect(card.getByTestId("worth")).toHaveText("Vale 20 pontos");
  await card.getByText("Editar").click();
  await card.getByLabel("Pontos ao cumprir").selectOption("30");
  await card.getByRole("button", { name: "Salvar alterações" }).click();
  await expect(courses.getByRole("status")).toContainText("Curso atualizado.");
  await expect(card.getByTestId("worth")).toHaveText("Vale 30 pontos");

  // 2. A pessoa de outra casa cumpre; com a resposta, o valor fica fixo. O líder confirma.
  const visitor = await newPage(browser, other.email);
  await visitor.goto("/pontos");
  await expect(visitor.getByText("Você ainda não tem pontos.", { exact: false })).toBeVisible();
  await visitor.goto("/casa");
  await expect(visitor.getByTestId("course-card").filter({ hasText: title }).getByTestId("worth")).toHaveText("Vale 30 pontos");
  await visitor.getByRole("button", { name: `Marcar como feito: ${title}` }).click();
  await expect(visitor.locator("#cursos").getByRole("status")).toContainText("Marcado como feito.");
  await lead.goto("/casa");
  await card.getByText("Editar").click();
  await expect(card.getByText("Já há resposta: o valor não muda mais.")).toBeVisible();
  await card.getByRole("link", { name: "Ver quem marcou feito e confirmar" }).click();
  await lead.getByRole("button", { name: "Aprovar: Pessoa Esparta" }).click();
  await expect(lead.getByRole("status")).toContainText("Entrega aprovada.");

  // 3. O extrato: na casa do curso, marcado como optativo.
  await visitor.goto("/inicio");
  await visitor.getByRole("link", { name: "Meus pontos" }).click();
  await expect(visitor).toHaveURL(/\/pontos$/);
  await expect(visitor.getByTestId("points-by-house")).toContainText("Atenas: 30 pontos");
  const mine = visitor.getByTestId("point-entry").filter({ hasText: title });
  await expect(mine).toContainText("Curso optativo de outra casa");
  await expect(mine.getByText("Corrigir")).toHaveCount(0);
  await expectAccessible(visitor, "meus pontos", "main");
  await expectTouchTargets(visitor, "main");
  await shot(visitor, "pontos-meus");

  // 4. O líder vê só os da casa dele e não corrige; colega recebe 404.
  await lead.goto(`/pessoas/${other.id}`);
  await lead.getByRole("link", { name: "Ver pontos" }).click();
  await expect(lead.getByText("Aqui aparecem só os pontos que você pode acompanhar", { exact: false })).toBeVisible();
  await expect(lead.getByTestId("point-entry")).toHaveCount(1);
  await expect(lead.getByText("Corrigir")).toHaveCount(0);
  await shot(lead, "pontos-lider");
  const colleague = await newPage(browser, peer.email);
  expect((await colleague.goto(`/pessoas/${other.id}/pontos`))?.status()).toBe(404);
  await colleague.goto(`/pessoas/${other.id}`);
  await expect(colleague.getByRole("link", { name: "Ver pontos" })).toHaveCount(0);

  // 5. A gestão da região corrige, com motivo; a pessoa vê a correção.
  const boss = await newPage(browser, manager.email);
  await boss.goto(`/pessoas/${other.id}/pontos`);
  const entry = boss.getByTestId("point-entry").filter({ hasText: title });
  await entry.getByText("Corrigir").click();
  await entry.getByLabel("Quantos pontos tirar (1 a 30)").fill("10");
  await entry.getByLabel("Motivo").selectOption("error");
  await expectAccessible(boss, "corrigir pontos", "main");
  await expectTouchTargets(boss, "main");
  await shot(boss, "pontos-corrigir");
  await entry.getByRole("button", { name: /^Tirar pontos/ }).click();
  await expect(boss.getByRole("status")).toContainText("Correção registrada.");
  await expect(boss.getByTestId("points-by-house")).toContainText("Atenas: 20 pontos");
  await visitor.goto("/pontos");
  await expect(visitor.getByText("Correção: lançado por engano", { exact: false })).toBeVisible();
  await expect(visitor.getByText("Depois da correção: 20 pontos")).toBeVisible();
  await shot(visitor, "pontos-corrigido");

  // 6. A gestão publica uma atividade com pontos e troca o valor no detalhe; na medalha, o limite de pontos.
  const task = `Leitura ${Date.now()}`;
  await boss.goto("/coordenacao/atividades");
  await boss.getByText("+ Criar atividade").click();
  await expect(boss.getByLabel("Pontos ao cumprir")).toHaveValue("0");
  await boss.getByLabel("Título (3 a 120 letras)").fill(task);
  await boss.getByLabel("Prazo").fill(isoDay(7));
  await boss.getByLabel("Pontos ao cumprir").selectOption("5");
  await expectAccessible(boss, "nova atividade", "main");
  await shot(boss, "pontos-atividade-nova");
  await boss.getByRole("button", { name: "Publicar atividade" }).click();
  await expect(boss.getByRole("status")).toContainText("Atividade publicada.");
  await boss.getByRole("link", { name: `Abrir: ${task}` }).click();
  await expect(boss.getByTestId("worth")).toHaveText("Vale 5 pontos");
  await boss.getByLabel("Pontos ao cumprir").selectOption("20");
  await boss.getByRole("button", { name: "Mudar pontos" }).click();
  await expect(boss.getByRole("status")).toContainText("Pontos alterados.");
  await expect(boss.getByTestId("worth")).toHaveText("Vale 20 pontos");
  await shot(boss, "pontos-atividade-detalhe");
  await visitor.goto("/tarefas");
  await expect(visitor.getByTestId("my-activity").filter({ hasText: task }).getByTestId("worth")).toHaveText("Vale 20 pontos");
  await shot(visitor, "pontos-minhas-tarefas");
  await boss.goto("/coordenacao/medalhas");
  await boss.getByText("+ Criar medalha").click();
  await boss.getByLabel("Conceder sozinha ao chegar a quantos pontos (opcional)").fill("100");
  await expectAccessible(boss, "medalha com limite", "main");
  await shot(boss, "pontos-medalha-limite");
});

test("presença no presencial: quem conduz marca, a pessoa vê a própria, os outros não entram", async ({ browser }) => {
  test.setTimeout(180_000);
  const region = await ownRegion();
  const leader = await createPerson("lider-p", "atenas", "Líder Atenas", region);
  const present = await createPerson("veio", "atenas", "Ana Presente", region);
  const absent = await createPerson("faltou", "atenas", "Bruno Faltoso", region);
  const role = await admin("/rest/v1/role_assignments", {
    method: "POST",
    headers: { Prefer: "return=minimal" },
    body: JSON.stringify({ profile_id: leader.id, role: "house_coordinator", unit_id: await unitId(region), house_key: "atenas" }),
  });
  expect(role.status).toBe(201);
  const title = `Oficina de voz ${Date.now()}`;
  /** Hoje em Brasília: o curso começa à meia-noite, então já começou. */
  const today = new Intl.DateTimeFormat("en-CA", { timeZone: "America/Sao_Paulo" }).format(new Date());

  const lead = await newPage(browser, leader.email);
  await lead.goto("/casa");
  const courses = lead.locator("#cursos");
  await courses.getByText("Novo curso").click();
  const form = courses.getByTestId("new-course").getByTestId("course-form");
  await form.getByLabel("Título (3 a 120 letras)").fill(title);
  await form.getByRole("radio", { name: "Presencial" }).check();
  await form.locator("input[name=local]").fill("Sede da região");
  await form.getByLabel("Dia").fill(today);
  await form.getByLabel("Começa às").fill("00:00");
  await form.getByLabel("Termina às").fill("00:30");
  await form.getByLabel("Prazo para marcar como feito").fill(today);
  await form.getByRole("radio", { name: "Só para esta casa" }).check();
  await form.getByRole("button", { name: "Publicar curso" }).click();
  await expect(courses.getByRole("status")).toContainText("Curso publicado.");

  await courses.getByTestId("course-card").filter({ hasText: title }).getByRole("link", { name: /Marcar presença/ }).click();
  await expect(lead.getByRole("heading", { level: 1 })).toHaveText("Presença");
  const attendanceUrl = lead.url();
  await expect(lead.getByText("0 de 2 presentes")).toBeVisible();
  await lead.getByRole("group", { name: "Ana Presente" }).getByLabel("Presente").check();
  await lead.getByRole("group", { name: "Bruno Faltoso" }).getByLabel("Faltou").check();
  await shot(lead, "presenca-marcando");
  await lead.getByRole("button", { name: "Salvar presença" }).click();
  await expect(lead.getByRole("status")).toHaveText("Presença salva.");
  await expect(lead.getByText("1 de 2 presentes")).toBeVisible();
  await expect(lead.getByRole("group", { name: "Bruno Faltoso" }).getByLabel("Faltou")).toBeChecked();
  await shot(lead, "presenca-salva");
  for (const width of [390, 1440]) {
    await lead.setViewportSize({ width, height: 900 });
    await lead.emulateMedia({ colorScheme: "dark", reducedMotion: "reduce" });
    expect(await lead.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)).toBeLessThanOrEqual(0);
    const { violations } = await new AxeBuilder({ page: lead }).include("main").withTags(WCAG_TAGS).analyze();
    expect(violations.map((v) => `${v.id}: ${v.nodes.map((n) => n.target.join(" ")).join(", ")}`)).toEqual([]);
  }
  await lead.setViewportSize({ width: 390, height: 900 });
  const small = await lead.locator("main").locator("button, a, label:has(input[type=radio])").evaluateAll((elements) =>
    elements.filter((el) => (el as HTMLElement).offsetParent !== null && el.getBoundingClientRect().height < 44).map((el) => el.textContent?.slice(0, 40)),
  );
  expect(small).toEqual([]);

  const mine = await newPage(browser, absent.email);
  await mine.goto("/casa");
  await expect(mine.getByTestId("course-card").filter({ hasText: title }).getByTestId("my-attendance")).toContainText("Presença: você faltou");
  // Quem faltou não tem como marcar feito, nem em Minha casa nem em Tarefas.
  const lost = mine.getByTestId("course-card").filter({ hasText: title });
  await expect(lost.getByRole("button", { name: `Marcar como feito: ${title}` })).toHaveCount(0);
  await shot(mine, "presenca-da-pessoa");
  await mine.goto("/tarefas");
  const task = mine.getByTestId("my-activity").filter({ hasText: title });
  await expect(task).toContainText("Presença: você faltou");
  await expect(task.getByRole("button")).toHaveCount(0);
  expect((await mine.goto(attendanceUrl))?.status()).toBe(404);

  const other = await newPage(browser, present.email);
  await other.goto("/casa");
  await expect(other.getByTestId("course-card").filter({ hasText: title }).getByTestId("my-attendance")).toHaveText("Presença: você esteve presente");
  // O condutor corrige: libera marcar.
  await lead.goto(attendanceUrl);
  await lead.getByRole("group", { name: "Bruno Faltoso" }).getByLabel("Presente").check();
  await lead.getByRole("button", { name: "Salvar presença" }).click();
  await expect(lead.getByRole("status")).toHaveText("Presença salva.");
  await mine.goto("/casa");
  // Só confere que o botão voltou: uma entrega sem confirmação mudaria a contagem da aba vista por outros specs.
  await expect(mine.getByRole("button", { name: `Marcar como feito: ${title}` })).toBeVisible();
});
