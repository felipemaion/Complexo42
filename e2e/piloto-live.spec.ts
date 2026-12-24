import { expect, test, type Browser, type Locator, type Page } from "@playwright/test";
import { acceptTermIfAsked } from "./accept-term";
import { chooseCity } from "./choose-city";
import { closeMissions } from "./close-missions";
import { giveHouse } from "./give-house";
import { setRegistrationMode } from "./registration-window";
import { uniqueDigits, uniqueEmail, uniquePhone } from "./unique-email";
import { TERM_VERSION } from "./term-version";

// Roteiro do piloto (docs/PLANO_PILOTO.md, #40) de ponta a ponta, com contas fictícias: cada pessoa entra com a própria
// conta e faz tudo pela interface, na ordem do plano. Só três coisas vêm de fora da tela, como no servidor: a primeira
// gestão nacional (deploy/bootstrap-coordenacao.sh), a conta no Auth (deploy/criar-conta.sh) e o link de entrada, que
// aqui não passa pelo e-mail (e2e/fluxo-completo.spec.ts cobre o e-mail).
//
// Fora daqui: abrir o ciclo. No plano, é ele que abre o cadastro antes do dia 0; aqui o cadastro é aberto à força, por ser
// um estado único do banco (#701; por isso o spec roda no projeto `janela`).
const API = process.env.E2E_LIVE_SUPABASE_URL;
const SERVICE = process.env.E2E_LIVE_SERVICE_ROLE_KEY;
test.skip(!API || !SERVICE, "precisa do Supabase local e da chave service_role");
test.describe.configure({ mode: "serial" });

const admin = (path: string, init: RequestInit = {}) =>
  fetch(`${API}${path}`, {
    ...init,
    headers: { apikey: SERVICE!, Authorization: `Bearer ${SERVICE}`, "Content-Type": "application/json", ...init.headers },
  });
const rows = async <T>(path: string) => (await (await admin(`/rest/v1/${path}`)).json()) as T[];
const isoDay = (offset: number): string => new Date(Date.now() + offset * 86_400_000).toISOString().split("T")[0] ?? "";

type Person = { id: string; email: string; name: string; page: Page };

const stamp = uniqueDigits(8);
const regionName = `Região do piloto ${stamp}`;
const teamName = `Equipe do piloto ${stamp}`;
const courseTitle = `Curso do piloto ${stamp}`;
const activityTitle = `Atividade do piloto ${stamp}`;
const missionTitle = `Doação do piloto ${stamp}`;
const templateTitle = `Campanha de doação ${stamp}`;

/** Quem o roteiro criou: no fim, as missões abertas dessas pessoas são canceladas, para o banco local não acumular (#678). */
const createdPeople: string[] = [];

let city = "";
let teamId = "";
let nacional: Person, estadual: Person, lia: Person, cora: Person, ana: Person, beto: Person;

async function account(tag: string, name: string): Promise<Omit<Person, "page">> {
  const email = uniqueEmail(`piloto.${tag}`);
  const user = (await (await admin("/auth/v1/admin/users", { method: "POST", body: JSON.stringify({ email, email_confirm: true }) })).json()) as { id: string };
  createdPeople.push(user.id);
  return { id: user.id, email, name };
}

async function openLink(browser: Browser, email: string, viewport: { width: number; height: number }): Promise<Page> {
  const page = await (await browser.newContext({ locale: "pt-BR", viewport, acceptDownloads: true })).newPage();
  const link = (await (await admin("/auth/v1/admin/generate_link", { method: "POST", body: JSON.stringify({ type: "magiclink", email }) })).json()) as { hashed_token: string };
  await page.goto(`/auth/confirmar?token_hash=${link.hashed_token}&type=email`);
  await page.getByRole("button", { name: "Entrar" }).click();
  return page;
}

/** Primeira entrada: termo, casa (ADR 0017: antes do perfil) e perfil. Os alunos usam o celular. */
async function firstAccess(browser: Browser, who: Omit<Person, "page">, house: string, where: { city: string; state: string }, phone = false): Promise<Person> {
  const page = await openLink(browser, who.email, phone ? { width: 390, height: 844 } : { width: 1280, height: 900 });
  await acceptTermIfAsked(page);
  await expect(page).toHaveURL(/\/casa$/);
  await page.getByRole("button", { name: "Não aceito, prefiro escolher a casa" }).click();
  await page.getByRole("button", { name: house, exact: true }).click();
  await page.getByRole("button", { name: `Escolher ${house}` }).click();
  await expect(page.getByRole("main").getByText("Minha casa", { exact: true }).first()).toBeVisible();
  await page.getByTestId("continue-link").click();
  await expect(page).toHaveURL(/\/conta\/dados$/);
  await page.getByLabel("Seu nome").fill(who.name);
  await page.getByLabel("Seu WhatsApp, com DDD").fill(uniquePhone());
  await chooseCity(page, where.city, where.state);
  await page.getByRole("button", { name: "Salvar meus dados" }).click();
  await expect(page).toHaveURL(/\/inicio\?salvo=1$/);
  return { ...who, page };
}

async function addToTeam(page: Page, person: Person): Promise<void> {
  await page.goto("/coordenacao/pessoas");
  await page.getByLabel("Nome ou e-mail").fill(person.name);
  await page.getByRole("button", { name: "Buscar pessoas" }).click();
  await page.locator(`[data-testid="person-result"][data-person-id="${person.id}"]`).getByRole("checkbox").check();
  await page.getByLabel("Destino", { exact: true }).selectOption(teamId);
  await page.getByRole("button", { name: "Adicionar à equipe" }).click();
  await expect(page.getByText(/^(Pessoas adicionadas: 1\.|1 pessoa)/)).toBeVisible();
}

const member = (page: Page, person: Person) => page.locator(`[data-testid="team-member"][data-person-id="${person.id}"]`);
const heading = (page: Page, testId: string, title: string): Locator => page.getByTestId(testId).filter({ has: page.getByRole("heading", { name: title, exact: true }) });
const myTask = (page: Page, title: string) => page.getByTestId("my-task").filter({ hasText: title });
const teamUrl = () => `/tarefas/equipes/${teamId}`;

test.beforeAll(async () => {
  await setRegistrationMode(admin, "open");
  // Um município sem região, sorteado: a nova tentativa e os outros specs não disputam a mesma área.
  const all = await rows<{ code: number; name: string }>("municipalities?state_code=eq.SC&select=code,name");
  const taken = new Set((await rows<{ municipality_code: number }>("unit_coverage?select=municipality_code")).map((r) => r.municipality_code));
  const free = all.filter((m) => !taken.has(m.code) && all.filter((other) => other.name.includes(m.name)).length === 1);
  city = free[Number(stamp) % free.length]!.name;
});
test.afterAll(() => setRegistrationMode(admin, "auto"));
test.afterAll(() => closeMissions(admin, createdPeople));

test("antes do dia 0: a lista de autorizados, a gestão estadual e a região com área", async ({ browser }) => {
  test.setTimeout(180_000);
  const root = await account("nacional", "Nara Nacional");
  const people = await Promise.all([account("estadual", "Edu Estadual"), account("lia", "Lia Líder"), account("cora", "Cora Coordena"), account("ana", "Ana Aluna"), account("beto", "Beto Aluno")]);
  const [unit] = await rows<{ id: string }>("units?path=eq.br&select=id");
  const profile = await admin("/rest/v1/profiles", {
    method: "POST",
    headers: { Prefer: "return=minimal" },
    // Valor só no formato do cifrado: o roteiro não exibe o nome da gestão nacional.
    body: JSON.stringify({ id: root.id, display_name_enc: "v1.AAAAAAAAAAAAAAAA.BBBBBBBBBBBBBBBBBBBBBB", municipality_code: 3550308, consent_version: "v1", access_status: "active", status: "active" }),
  });
  expect(profile.status).toBe(201);
  await giveHouse(admin, root.id);
  await admin("/rest/v1/consent_acceptances", { method: "POST", headers: { Prefer: "return=minimal" }, body: JSON.stringify({ user_id: root.id, version: TERM_VERSION }) });
  await admin("/rest/v1/role_assignments", { method: "POST", headers: { Prefer: "return=minimal" }, body: JSON.stringify({ profile_id: root.id, role: "manager", unit_id: unit!.id }) });
  nacional = { ...root, page: await openLink(browser, root.email, { width: 1280, height: 900 }) };
  await expect(nacional.page).toHaveURL(/\/inicio$/);

  await nacional.page.goto("/coordenacao/autorizados");
  await nacional.page.locator("#allowlist-file").setInputFiles({ name: "piloto.csv", mimeType: "text/csv", buffer: Buffer.from(["email", ...people.map((p) => p.email)].join("\n")) });
  await nacional.page.getByRole("main").locator("form").filter({ has: nacional.page.locator("#allowlist-file") }).locator("button[type=submit]").click();
  await expect(nacional.page.getByTestId("allowlist-received")).toContainText(String(people.length));

  // A gestão estadual entra, aceita a casa e só então recebe o papel.
  estadual = await firstAccess(browser, people[0]!, "Esparta", { city, state: "Santa Catarina" });
  const [state] = await rows<{ id: string }>("units?path=eq.br.sc&select=id");
  await nacional.page.goto("/coordenacao/papeis");
  await nacional.page.locator("form").filter({ has: nacional.page.getByRole("button", { name: "Dar o papel" }) }).getByLabel("E-mail de login da pessoa").fill(estadual.email);
  await nacional.page.locator('select[name="papel"]').selectOption("manager");
  await nacional.page.locator('select[name="unidade"]').selectOption(state!.id);
  await nacional.page.getByRole("button", { name: "Dar o papel" }).click();
  await expect(nacional.page.getByTestId("role-grant-done")).toBeVisible();

  // A região precisa de área antes de os outros entrarem: é a cidade do perfil que põe a pessoa nela.
  await estadual.page.goto("/coordenacao/regioes");
  await estadual.page.getByLabel("Nome da região").fill(regionName);
  await estadual.page.getByRole("button", { name: "Criar região" }).click();
  await expect(estadual.page.getByRole("heading", { name: regionName })).toBeVisible();
  await estadual.page.getByLabel("Buscar município").fill(city);
  await estadual.page.getByRole("checkbox", { name: city, exact: true }).check();
  await estadual.page.getByRole("button", { name: "Ver prévia" }).click();
  await estadual.page.getByRole("button", { name: "Salvar áreas" }).click();
  await expect(estadual.page.getByRole("status").filter({ hasText: "Áreas salvas." })).toBeVisible();

  [lia, cora, ana, beto] = people.slice(1).map((p) => ({ ...p, page: null as unknown as Page })) as [Person, Person, Person, Person];
});

test("dia 0: a gestão nacional monta o modelo da campanha pela tela e o libera para quem coordena equipe", async () => {
  test.setTimeout(120_000);
  // O modelo do seed só existe no ambiente local: no servidor, é a gestão nacional que o monta.
  const page = nacional.page;
  const status = page.getByRole("status");
  await page.goto("/tarefas/modelos");
  await page.getByTestId("new-template").locator("summary").click();
  await page.getByTestId("new-template").getByLabel("Título (3 a 120 letras)").fill(templateTitle);
  await page.getByRole("button", { name: "Criar modelo" }).click();
  await expect(status).toContainText("Modelo criado.");
  const form = page.getByTestId("new-template-task");
  const tasks = [["Escolher o local", "", "7"], ["Levantar pré-requisitos", "", "5"], ["Preparar material", "8", "14"], ["Divulgar nas redes", "15", "28"]] as const;
  for (const [title, start, due] of tasks) {
    if ((await form.getAttribute("open")) === null) await form.locator("summary").click();
    await form.getByLabel("Título (3 a 120 letras)").fill(title);
    if (start) await form.getByLabel("Começa no dia (opcional)").fill(start);
    await form.getByLabel("Prazo no dia (opcional)").fill(due);
    await form.getByRole("button", { name: "Acrescentar tarefa" }).click();
    await expect(heading(page, "template-task", title)).toBeVisible();
  }
  const adjust = async (title: string) => {
    const panel = heading(page, "template-task", title).getByTestId("adjust-template-task");
    if ((await panel.getAttribute("open")) === null) await panel.locator("summary").click();
    return panel;
  };
  const item = await adjust("Escolher o local");
  await item.getByLabel("Novo subitem (1 a 120 letras)").fill("Combinar a data");
  await item.getByRole("button", { name: "Acrescentar subitem" }).click();
  await expect(status).toHaveText("Subitem acrescentado.");
  const waits = await adjust("Preparar material");
  await waits.getByLabel("Passar a esperar").selectOption({ label: "Escolher o local" });
  await waits.getByRole("button", { name: "Ligar" }).click();
  await expect(status).toHaveText("Ligação feita: a tarefa passa a esperar a outra.");
  await page.getByTestId("template-data").locator("summary").click();
  await page.getByLabel("Coordenações de equipe").check();
  await page.getByRole("button", { name: "Salvar modelo" }).click();
  await expect(status).toHaveText("Modelo salvo.");
});

test("dia 0: quem lidera aceita a casa; a gestão nomeia a líder de casa, cria a equipe e nomeia quem coordena", async ({ browser }) => {
  test.setTimeout(180_000);
  const here = { city, state: "Santa Catarina" };
  lia = await firstAccess(browser, lia, "Atenas", here);
  cora = await firstAccess(browser, cora, "Esparta", here);
  const page = estadual.page;
  const [region] = await rows<{ id: string }>(`units?name=eq.${encodeURIComponent(regionName)}&select=id`);

  await page.goto("/coordenacao/papeis");
  const leaders = page.getByTestId("house-leaders");
  await leaders.getByLabel("E-mail de login da pessoa").fill(lia.email);
  await leaders.getByLabel("Território").selectOption(region!.id);
  await leaders.locator('select[name="casa"]').selectOption("atenas");
  await leaders.getByRole("button", { name: "Nomear líder de casa" }).click();
  await expect(page.getByTestId("house-leader-done")).toBeVisible();
  // Confere também na lista de nomeados, como pede o plano.
  await page.goto("/coordenacao/papeis");
  await expect(page.getByTestId("house-leader-row").filter({ hasText: lia.name }).filter({ hasText: regionName })).toContainText("Atenas");

  await page.goto("/coordenacao/equipes");
  await page.getByTestId("new-team").locator("summary").click();
  await page.getByLabel("Dentro de").selectOption(region!.id);
  await page.getByLabel(/^Nome da equipe/).fill(teamName);
  await page.getByRole("button", { name: "Criar equipe" }).click();
  await expect(page.getByRole("heading", { level: 1, name: teamName })).toBeVisible();
  teamId = page.url().split("/").pop()?.split("?")[0] ?? "";
  await addToTeam(page, cora);
  await member(page, cora).getByRole("button", { name: /^Tornar coordenador/ }).click();
  await expect(page.getByText("Coordenador definido.")).toBeVisible();
});

test("dias 1 a 3: os alunos entram pelo celular, escolhem a casa e as habilidades; entram na equipe com porta-voz", async ({ browser }) => {
  test.setTimeout(180_000);
  const here = { city, state: "Santa Catarina" };
  ana = await firstAccess(browser, ana, "Esparta", here, true);
  beto = await firstAccess(browser, beto, "Atenas", here, true);
  await ana.page.goto("/conta/habilidades");
  await ana.page.getByLabel("Buscar habilidade").fill("Falar em público");
  await ana.page.getByRole("checkbox").filter({ visible: true }).first().check();
  await ana.page.getByRole("button", { name: "Salvar habilidades" }).click();
  await expect(ana.page.getByText("Habilidades salvas.")).toBeVisible();
  await addToTeam(estadual.page, ana);
  await addToTeam(estadual.page, beto);
  await member(estadual.page, beto).getByRole("button", { name: /^Tornar porta-voz/ }).click();
  await expect(estadual.page.getByText("Porta-voz definido.")).toBeVisible();
});

test("dias 3 a 10: missão pelo modelo com prazos curtos, entrega, aprovação, proposta e cronograma no celular", async () => {
  test.setTimeout(180_000);
  const lead = cora.page;
  await lead.goto("/tarefas/modelos");
  await lead.getByRole("link", { name: `Usar este modelo: ${templateTitle}` }).click();
  await lead.getByRole("combobox", { name: "Equipe" }).selectOption({ label: teamName });
  await lead.getByLabel("Começo da missão").fill(isoDay(0));
  await lead.getByLabel("Prazo da missão").fill(isoDay(9));
  await lead.getByRole("button", { name: "Continuar" }).click();
  await lead.getByLabel("Título (3 a 120 letras)").fill(missionTitle);
  await lead.getByLabel("Responsável pela missão").selectOption({ label: cora.name });
  const place = lead.getByRole("group", { name: "Escolher o local" });
  await place.getByLabel("Quem fica responsável").selectOption({ label: ana.name });
  await lead.getByRole("group", { name: "Levantar pré-requisitos" }).getByLabel("Quem fica responsável").selectOption({ label: beto.name });
  // Os prazos do modelo vão ao dia +28: nenhum pode passar o da missão curta do piloto.
  const dues = lead.getByRole("group").getByLabel("Prazo", { exact: true });
  await expect(dues).toHaveCount(4);
  for (const field of await dues.all()) {
    expect((await field.inputValue()) <= isoDay(9)).toBe(true);
  }
  await lead.getByRole("button", { name: "Criar missão" }).click();
  await expect(lead.getByText("Missão criada a partir do modelo.", { exact: false })).toBeVisible();
  const board = lead.url().split("?")[0]!;

  // No celular, o cronograma vira uma linha do tempo.
  await ana.page.goto(new URL(board).pathname + "/cronograma");
  await expect(ana.page.getByTestId("schedule-line")).toBeVisible();
  await expect(ana.page.getByTestId("schedule-line")).toContainText("Escolher o local");
  expect(await ana.page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)).toBeLessThanOrEqual(0);

  await ana.page.goto("/tarefas");
  await myTask(ana.page, "Escolher o local").getByRole("button", { name: /^Iniciar/ }).click();
  await expect(ana.page.getByText("Tarefa iniciada.")).toBeVisible();
  await ana.page.goto(teamUrl());
  const task = heading(ana.page, "team-task", "Escolher o local");
  await task.getByTestId("checklist").getByRole("button", { name: "Combinar a data" }).click();
  await expect(ana.page.getByRole("status")).toHaveText("Subitem atualizado.");
  await task.getByRole("button", { name: /^Entregar/ }).click();
  await expect(ana.page.getByText(/^Tarefa entregue/)).toBeVisible();

  await beto.page.goto(teamUrl());
  const proposal = beto.page.getByTestId("new-proposal").first();
  await proposal.locator("summary").click();
  await proposal.getByLabel(/^Título/).fill("Preparar um lanche");
  await proposal.getByRole("button", { name: "Enviar proposta" }).click();
  await expect(beto.page.getByTestId("proposal").filter({ hasText: "Preparar um lanche" })).toBeVisible();

  await lead.goto(teamUrl());
  await heading(lead, "team-task", "Escolher o local").getByRole("button", { name: /^Aprovar/ }).click();
  await expect(lead.getByText("Tarefa aprovada.")).toBeVisible();
  const received = lead.getByTestId("proposal").filter({ hasText: "Preparar um lanche" });
  await received.getByLabel("Quem fica responsável").selectOption({ label: beto.name });
  await received.getByLabel("Prazo", { exact: true }).fill(isoDay(5));
  await received.getByRole("button", { name: "Aceitar" }).click();
  await expect(lead.getByText("Proposta aceita.")).toBeVisible();
  await beto.page.goto("/tarefas");
  await expect(myTask(beto.page, "Preparar um lanche")).toBeVisible();
});

test("semanas 1 e 2: a líder publica atividade e curso obrigatório; o aluno cumpre, ela confere e os pontos aparecem", async () => {
  test.setTimeout(180_000);
  await lia.page.goto("/casa");
  const courses = lia.page.locator("#cursos");
  await courses.getByText("Novo curso").click();
  const form = courses.getByTestId("new-course").getByTestId("course-form");
  await form.getByLabel("Título (3 a 120 letras)").fill(courseTitle);
  await form.getByLabel("Link", { exact: true }).fill("https://youtu.be/abc123");
  await form.getByLabel("Prazo para marcar como feito").fill(isoDay(7));
  await form.getByRole("radio", { name: "Só para esta casa" }).check();
  await form.getByLabel("Pontos ao cumprir").selectOption("20");
  await form.getByRole("button", { name: "Publicar curso" }).click();
  await expect(courses.getByRole("status")).toContainText("Curso publicado.");

  await lia.page.goto("/coordenacao/atividades");
  const audience = lia.page.getByLabel("Para quem");
  if (!(await audience.isVisible())) await lia.page.getByTestId("create").locator("summary").click();
  await lia.page.getByLabel("Título (3 a 120 letras)").fill(activityTitle);
  await lia.page.getByLabel("Prazo").fill(isoDay(7));
  await lia.page.getByLabel("Pontos ao cumprir").selectOption("5");
  await lia.page.getByRole("button", { name: "Publicar atividade" }).click();
  await expect(lia.page.getByRole("status")).toHaveText("Atividade publicada.");

  const student = beto.page;
  await student.goto("/casa");
  const card = student.locator("#cursos").getByTestId("course-card").filter({ hasText: courseTitle });
  await expect(card).toContainText("Obrigatório");
  await card.getByRole("button", { name: `Marcar como feito: ${courseTitle}` }).click();
  await expect(student.locator("#cursos").getByRole("status")).toContainText("Marcado como feito.");
  await student.goto("/tarefas");
  const activity = student.getByTestId("my-activity").filter({ hasText: activityTitle });
  await activity.getByRole("button", { name: `Iniciar: ${activityTitle}` }).click();
  await expect(student.getByRole("status")).toHaveText("Atividade iniciada.");
  await activity.getByRole("button", { name: `Entregar: ${activityTitle}` }).click();
  await expect(student.getByRole("status")).toHaveText("Entrega enviada. Falta a aprovação.");
  // Sem conferência, sem pontos.
  await student.goto("/pontos");
  await expect(student.getByTestId("point-entry")).toHaveCount(0);

  await lia.page.goto("/casa");
  await courses.getByTestId("course-card").filter({ hasText: courseTitle }).getByRole("link", { name: "Ver quem marcou feito e confirmar" }).click();
  await lia.page.getByRole("button", { name: `Aprovar: ${beto.name}` }).click();
  await expect(lia.page.getByRole("status")).toContainText("Entrega aprovada.");
  await lia.page.goto("/coordenacao/atividades");
  await lia.page.getByRole("link", { name: `Abrir: ${activityTitle}` }).click();
  await lia.page.getByRole("button", { name: `Aprovar: ${beto.name}` }).click();
  await expect(lia.page.getByRole("status")).toContainText("Entrega aprovada.");

  await student.goto("/pontos");
  await expect(student.getByTestId("points-by-house")).toContainText("Atenas: 25 pontos");
  // De Esparta, Ana não recebe o curso só de Atenas nem os pontos.
  await ana.page.goto("/casa");
  await expect(ana.page.getByText(courseTitle)).toHaveCount(0);
});

test("semana 2: pedido de contato entre colegas, novidades e busca por habilidade", async () => {
  test.setTimeout(120_000);
  await beto.page.goto(`/pessoas/${ana.id}`);
  await beto.page.getByRole("button", { name: "Pedir contato" }).click();
  await expect(beto.page.getByTestId("contact-request-card").getByRole("status")).toHaveText("Pronto! Seu pedido foi enviado.");
  await ana.page.goto("/conta/contato");
  const list = ana.page.getByTestId("received-contact-requests");
  const asked = list.getByRole("listitem").filter({ hasText: beto.name });
  await asked.getByRole("checkbox", { name: "WhatsApp" }).check();
  await asked.getByRole("button", { name: "Liberar" }).click();
  await expect(list.getByRole("status")).toHaveText("Pronto! O contato foi liberado.");
  await beto.page.goto(`/pessoas/${ana.id}`);
  await expect(beto.page.getByRole("button", { name: "Ver WhatsApp" })).toBeVisible();

  // Novidades ficam na página inicial: a líder publica para a casa, e só quem é da casa vê.
  const news = `Aviso do piloto ${stamp}`;
  await lia.page.goto("/coordenacao/novidades");
  if (!(await lia.page.getByLabel(/^Título/).isVisible())) await lia.page.getByTestId("create").locator("summary").click();
  const to = lia.page.getByLabel("Para quem");
  await to.selectOption((await to.locator('option[value$="|atenas"]').first().getAttribute("value"))!);
  await lia.page.getByLabel(/^Título/).fill(news);
  await lia.page.getByLabel(/^Texto/).fill("Encontro na quinta, às 19h.");
  await lia.page.getByRole("button", { name: "Publicar" }).click();
  await expect(lia.page.getByText("Novidade publicada.")).toBeVisible();
  await beto.page.goto("/inicio");
  await expect(beto.page.getByTestId("news").locator('[data-testid="news-item"]', { hasText: news })).toBeVisible();
  await ana.page.goto("/inicio");
  await expect(ana.page.getByText(news)).toHaveCount(0);

  const [skill] = await rows<{ id: string }>(`skills?name=eq.${encodeURIComponent("Falar em público")}&select=id`);
  await estadual.page.goto(`/coordenacao/pessoas?h=${skill!.id}&modo=qualquer`);
  await expect(estadual.page.locator(`[data-testid="person-result"][data-person-id="${ana.id}"]`)).toHaveCount(1);
});

test("último dia: o aluno baixa os dados com tarefas e pontos, e a conta de teste é excluída", async () => {
  test.setTimeout(120_000);
  await beto.page.goto("/conta");
  const [file] = await Promise.all([beto.page.waitForEvent("download"), beto.page.getByRole("button", { name: "Baixar meus dados" }).click()]);
  const chunks: Buffer[] = [];
  for await (const chunk of await file.createReadStream()) chunks.push(chunk as Buffer);
  const data = JSON.parse(Buffer.concat(chunks).toString("utf8")) as { pontos: { pontos: number }[]; tarefasDeEquipe: unknown };
  expect(data).toMatchObject({ conta: { emailDeLogin: beto.email }, perfil: { nome: beto.name } });
  expect(data.pontos.map((p) => p.pontos).sort((a, b) => a - b)).toEqual([5, 20]);
  expect(JSON.stringify(data.tarefasDeEquipe)).toContain("Preparar um lanche");
  // Nada de outra pessoa no arquivo.
  for (const other of [ana, cora, lia, estadual]) expect(JSON.stringify(data)).not.toContain(other.email);

  await ana.page.goto("/conta/excluir");
  await ana.page.getByLabel(/escreva EXCLUIR/).fill("EXCLUIR");
  await ana.page.getByRole("button", { name: "Excluir minha conta para sempre" }).click();
  await expect(ana.page).toHaveURL(/\/conta-excluida$/);
  expect((await admin(`/auth/v1/admin/users/${ana.id}`)).status).toBe(404);
  // A equipe continua de pé para quem coordena.
  expect((await cora.page.goto(teamUrl()))?.status()).toBe(200);
  await expect(heading(cora.page, "team-task", "Escolher o local")).toBeVisible();
});
