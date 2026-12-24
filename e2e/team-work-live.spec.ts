import { createCipheriv, randomBytes } from "node:crypto";
import AxeBuilder from "@axe-core/playwright";
import { expect, test, type Browser, type Page } from "@playwright/test";
import { closeMissions } from "./close-missions";
import { giveHouse } from "./give-house";
import { dateBr, day } from "./relative-date";
import { TERM_VERSION } from "./term-version";
import { uniqueEmail, uniqueLetters } from "./unique-email";

// "Minhas tarefas" e delegação (#431, ADR 0019), contra um Supabase local: a líder cria a missão e distribui; o membro
// inicia, entrega e cria tarefa só para si; a líder aprova; quem recusa devolve a tarefa para redistribuir. Fora da
// equipe: 404 na tela e recusa do banco na chamada direta. Como rodar: ver teams-admin-live.spec.ts.
const API = process.env.E2E_LIVE_SUPABASE_URL;
const ANON = process.env.E2E_LIVE_ANON_KEY;
const SERVICE = process.env.E2E_LIVE_SERVICE_ROLE_KEY;
test.skip(!API || !SERVICE, "precisa do Supabase local e da chave service_role");

const SAO_PAULO = 3550308;
const PARENT_PATH = "br.sp.abc";
/** Com CAPTURAS_DIR, guarda as telas que passaram no axe (capturas do PR). */
const CAPTURES = process.env.CAPTURAS_DIR;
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

/** Quem este arquivo criou: no fim, as missões abertas dessas pessoas são canceladas, para o banco local não acumular (#678). */
const createdPeople: string[] = [];
test.afterAll(() => closeMissions(admin, createdPeople));

async function unitId(path: string): Promise<string> {
  const [unit] = await (await admin(`/rest/v1/units?path=eq.${path}&select=id`)).json();
  return unit.id;
}

async function createPerson(tag: string, inUnit?: string, name?: string): Promise<{ id: string; email: string; password: string }> {
  const email = uniqueEmail(`tarefas.${tag}`);
  const password = `Tarefas-${tag}-${Date.now()}-teste-longa`;
  const user = await (await admin("/auth/v1/admin/users", { method: "POST", body: JSON.stringify({ email, password, email_confirm: true }) })).json();
  createdPeople.push(user.id);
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
    if (CAPTURES) await page.screenshot({ path: `${CAPTURES}/${where.replaceAll(" ", "-")}-${width}.png`, fullPage: true });
  }
}


type Person = { id: string; email: string; password: string };

/** Chama uma função do banco com a sessão da própria pessoa (sem service_role). */
async function rpcAs(person: Person, name: string, args: Record<string, unknown>): Promise<Response> {
  const login = await fetch(`${API}/auth/v1/token?grant_type=password`, {
    method: "POST",
    headers: { apikey: ANON!, "Content-Type": "application/json" },
    body: JSON.stringify({ email: person.email, password: person.password }),
  });
  const { access_token } = (await login.json()) as { access_token: string };
  return fetch(`${API}/rest/v1/rpc/${name}`, { method: "POST", headers: { apikey: ANON!, Authorization: `Bearer ${access_token}`, "Content-Type": "application/json" }, body: JSON.stringify(args) });
}

async function session(browser: Browser, person: Person): Promise<Page> {
  // O contexto criado à mão não herda o `use` do projeto: o idioma (pt-BR) vem aqui. O marcador do campo de data vazio
  // segue o sistema do navegador de teste, não a página; por isso a tela diz "Datas no formato dia/mês/ano."
  const page = await (await browser.newContext({ locale: "pt-BR" })).newPage();
  await signIn(page, person.email);
  return page;
}

const mission = (page: Page, title: string) => page.getByTestId("mission").filter({ hasText: title });
// Pelo título exato: o painel de dependências (ADR 0024) lista o título das outras tarefas dentro de cada cartão.
const task = (page: Page, title: string) => page.getByTestId("team-task").filter({ has: page.getByRole("heading", { name: title, exact: true }) });
const mine = (page: Page, title: string) => page.getByTestId("my-task").filter({ hasText: title });

async function newTask(page: Page, missionTitle: string, title: string, due: string, assignee?: string): Promise<void> {
  const form = mission(page, missionTitle).getByTestId("new-task");
  if ((await form.getAttribute("open")) === null) await form.locator("summary").click(); // recém-criada já vem aberta
  await form.getByLabel(/^Título/).fill(title);
  await form.getByLabel("Prazo", { exact: true }).fill(due);
  if (assignee) await form.getByLabel("Quem fica responsável").selectOption(assignee);
  await form.getByRole("button", { name: "Criar tarefa" }).click();
  await expect(page.getByText("Tarefa criada.")).toBeVisible();
}

test("a líder distribui, o membro entrega, a líder aprova; a recusa volta para redistribuir; fora da equipe é negado", async ({ browser }) => {
  test.setTimeout(240_000);
  const root = await createPerson("raiz");
  await makeManager(root.id, "br");
  const ana = await createPerson("ana", PARENT_PATH);
  const beto = await createPerson("beto", PARENT_PATH);
  const caio = await createPerson("caio", PARENT_PATH);
  const fora = await createPerson("fora", PARENT_PATH);
  const created = await rpcAs(root, "create_team", { p_parent: await unitId(PARENT_PATH), p_name: `Equipe das tarefas ${Date.now()}` });
  expect(created.ok).toBe(true);
  const teamId = (await created.json()) as string;
  expect((await rpcAs(root, "add_team_members", { p_team: teamId, p_profiles: [ana.id, beto.id, caio.id] })).ok).toBe(true);
  expect((await rpcAs(root, "set_team_lead", { p_team: teamId, p_profile: ana.id })).ok).toBe(true);
  const teamUrl = `/tarefas/equipes/${teamId}`;

  // A líder cria a missão e distribui uma tarefa com prazo depois do da missão (aviso).
  const lead = await session(browser, ana);
  await lead.goto(teamUrl);
  await expect(lead.getByText("Nenhuma missão ainda.")).toBeVisible();
  const create = lead.getByTestId("new-mission");
  // #666: o formulário de missão fica recolhido atrás do botão.
  await expect(create.getByLabel(/^Título/)).toBeHidden();
  await create.locator("summary").click();
  // Envio recusado (título curto depois de aparado): o formulário volta aberto, com o aviso.
  await create.getByLabel("Responsável pela missão").selectOption(ana.id);
  await create.getByLabel(/^Título/).fill("  a  ");
  await create.getByLabel("Prazo", { exact: true }).fill(day(35));
  await create.getByRole("button", { name: "Salvar missão" }).click();
  await expect(lead.getByText("Não deu para fazer: confira o título")).toBeVisible();
  await expect(create.getByLabel(/^Título/)).toBeVisible();
  await create.getByLabel(/^Título/).fill("Mutirão da praça");
  await create.getByLabel("Prazo", { exact: true }).fill(day(35));
  await create.getByLabel("Responsável pela missão").selectOption(ana.id);
  await create.getByRole("button", { name: "Salvar missão" }).click();
  await expect(lead.getByText("Missão criada.")).toBeVisible();
  // #666: a missão nova já mostra o formulário da primeira tarefa, na tela, e o de missão volta a recolher.
  const first = mission(lead, "Mutirão da praça");
  await expect(first.getByTestId("new-task").getByLabel(/^Título/)).toBeInViewport();
  await expect(first.getByText("Agora adicione a primeira tarefa desta missão.")).toBeVisible();
  await expect(create.getByLabel(/^Título/)).toBeHidden();
  // #671: o botão diz em qual missão cria, e só o salvar do formulário é a ação primária do cartão.
  const toggle = first.getByTestId("new-task").locator("summary");
  // Aberto, o botão diz que um toque fecha.
  await expect(toggle).toHaveAccessibleName("Fechar Nova tarefa em Mutirão da praça");
  await expect(toggle).not.toHaveClass(/bg-primary/);
  await expect(first.getByRole("button", { name: "Criar tarefa" })).toHaveClass(/bg-primary/);
  await expectAccessible(lead, "primeira tarefa aberta");
  await newTask(lead, "Mutirão da praça", "Levar os sacos", day(45), beto.id);
  await expect(task(lead, "Levar os sacos")).toContainText("passa o prazo da missão");
  await newTask(lead, "Mutirão da praça", "Avisar a vizinhança", day(30), caio.id);

  // O membro: vê em "Minhas tarefas", inicia e entrega; cria tarefa só para si e não conduz a missão.
  const member = await session(browser, beto);
  await member.goto("/inicio");
  await member.getByRole("navigation", { name: "Áreas" }).getByRole("link", { name: "Tarefas" }).click();
  await expect(mine(member, "Levar os sacos")).toContainText("A fazer");
  // A agenda (#719): a tarefa fica na faixa do prazo dela e, entregue, passa para "Esperando aprovação".
  await expect(member.getByTestId("band-later")).toContainText("Levar os sacos");
  await expectAccessible(member, "minhas tarefas");
  await mine(member, "Levar os sacos").getByRole("button", { name: /^Iniciar/ }).click();
  await expect(member.getByText("Tarefa iniciada.")).toBeVisible();
  await mine(member, "Levar os sacos").getByRole("button", { name: /^Entregar/ }).click();
  await expect(member.getByText("Tarefa entregue para aprovação.")).toBeVisible();
  await expect(member.getByTestId("band-delivered")).toContainText("Levar os sacos");
  await member.goto(teamUrl);
  await expect(member.getByTestId("new-mission")).toHaveCount(0);
  await expect(member.getByTestId("edit-mission")).toHaveCount(0);
  await expect(member.getByRole("button", { name: /^Aprovar/ })).toHaveCount(0);
  await expect(member.getByTestId("adjust-task")).toHaveCount(0);
  await newTask(member, "Mutirão da praça", "Minha anotação", day(33));
  await expect(task(member, "Minha anotação").getByTestId("adjust-task")).toHaveCount(1);
  const forOther = await rpcAs(beto, "create_team_task", { p_mission: await missionId(teamId), p_title: "Para outro", p_description: null, p_assignee: caio.id, p_due: day(33) });
  expect(forOther.status).toBe(403);

  // A líder aprova a entregue.
  await lead.goto(teamUrl);
  await expectAccessible(lead, "tarefas da equipe, líder");
  await task(lead, "Levar os sacos").getByRole("button", { name: /^Aprovar/ }).click();
  await expect(lead.getByText("Tarefa aprovada.")).toBeVisible();
  await expect(task(lead, "Levar os sacos")).toContainText("Aprovada");

  // Quem recusa devolve a tarefa; a líder reatribui.
  const other = await session(browser, caio);
  await other.goto("/tarefas");
  const refuse = mine(other, "Avisar a vizinhança").getByTestId("refuse");
  await refuse.locator("summary").click();
  await refuse.getByLabel("Motivo").selectOption({ label: "Sem tempo no prazo" });
  await refuse.getByRole("button", { name: /^Recusar tarefa/ }).click();
  await expect(other.getByText("Tarefa devolvida para quem distribuiu.")).toBeVisible();
  await expect(mine(other, "Avisar a vizinhança")).toHaveCount(0);
  // O membro comum não vê a lista "Para redistribuir" (ADR 0019 §4).
  await member.goto(teamUrl);
  await expect(task(member, "Avisar a vizinhança")).toContainText("Sem responsável");
  await expect(member.getByTestId("unassigned")).toHaveCount(0);
  await lead.goto(teamUrl);
  await expect(lead.getByTestId("unassigned")).toContainText("Avisar a vizinhança");
  const adjust = task(lead, "Avisar a vizinhança").getByTestId("adjust-task");
  await adjust.locator("summary").click();
  await adjust.getByLabel("Quem fica responsável").selectOption(beto.id);
  await adjust.getByRole("button", { name: "Reatribuir" }).click();
  await expect(lead.getByText("Tarefa reatribuída.")).toBeVisible();
  await expect(lead.getByTestId("unassigned")).toHaveCount(0);

  // Missão com tarefa em aberto não se conclui.
  const edit = mission(lead, "Mutirão da praça").getByTestId("edit-mission");
  await edit.locator("summary").click();
  await edit.getByRole("button", { name: /^Concluir missão/ }).click();
  await expect(lead.getByRole("alert").filter({ hasText: "A missão ainda tem tarefas em aberto" })).toBeVisible();

  // Fora da equipe: 404 na tela, lista vazia e recusa do banco.
  const outsider = await session(browser, fora);
  expect((await outsider.goto(teamUrl))?.status()).toBe(404);
  await outsider.goto("/tarefas");
  await expect(outsider.getByText("Você não tem tarefas agora.")).toBeVisible();
  const denied = await rpcAs(fora, "create_team_mission", { p_team: teamId, p_title: "Intrusa", p_description: null, p_owner: fora.id, p_due: day(35) });
  expect(denied.status).toBe(403);

  // Resolvidas as abertas, a líder conclui: quem teve tarefa aprovada ganha a medalha automática (#434), visível a
  // quem é de fora sem dizer a equipe nem a missão; quem recusou não ganha.
  const open = (await (await admin(`/rest/v1/team_tasks?unit_id=eq.${teamId}&status=in.(todo,doing,delivered)&select=id`)).json()) as { id: string }[];
  for (const { id } of open) expect((await rpcAs(ana, "cancel_team_task", { p_task: id })).ok).toBe(true);
  await lead.goto(teamUrl);
  await mission(lead, "Mutirão da praça").getByTestId("edit-mission").locator("summary").click();
  await mission(lead, "Mutirão da praça").getByRole("button", { name: /^Concluir missão/ }).click();
  await expect(lead).toHaveURL(/ok=/);
  await outsider.goto(`/pessoas/${beto.id}`);
  const medals = outsider.getByTestId("public-medals");
  await expect(medals).toContainText("Missão de equipe concluída");
  await expect(medals).not.toContainText("Mutirão");
  const image = medals.getByRole("img", { name: /^Missão de equipe concluída/ });
  await expect(image).toBeVisible();
  const served = await outsider.request.get((await image.getAttribute("src")) ?? "");
  expect([served.status(), served.headers()["content-type"]]).toEqual([200, "image/svg+xml"]);
  await expectAccessible(outsider, "perfil com a medalha de missão");
  expect(await (await admin(`/rest/v1/profile_badges?profile_id=eq.${caio.id}&select=id`)).json()).toEqual([]);

  // A coordenação, sem ser membro, conduz a equipe.
  const manager = await session(browser, root);
  await manager.goto(`/coordenacao/equipes/${teamId}`);
  await manager.getByRole("link", { name: "Missões e tarefas", exact: true }).click();
  await expect(manager.getByTestId("new-mission")).toBeVisible();
});

// Colegas (#29, ADR 0010): a tela da equipe lista os colegas e leva ao perfil, onde "ver contato" mostra só o que cada um
// liberou para a equipe. Membro de outra equipe: 404 no quadro, nome nenhum e contato recusado na chamada direta.
test("colegas: o membro vê os colegas e só o contato liberado para a equipe; membro de outra equipe é recusado", async ({ browser }) => {
  test.setTimeout(240_000);
  const stamp = Date.now();
  const root = await createPerson("colegas.raiz");
  await makeManager(root.id, "br");
  const ana = await createPerson("colegas.ana", PARENT_PATH, "Ana Líder");
  const beto = await createPerson("colegas.beto", PARENT_PATH, "Beto Colega");
  const caio = await createPerson("colegas.caio", PARENT_PATH, "Caio Membro");
  const fora = await createPerson("colegas.fora", PARENT_PATH, "Fora Outra");
  const team = async (name: string, members: string[]): Promise<string> => {
    const created = await rpcAs(root, "create_team", { p_parent: await unitId(PARENT_PATH), p_name: `${name} ${stamp}` });
    expect(created.ok).toBe(true);
    const id = (await created.json()) as string;
    expect((await rpcAs(root, "add_team_members", { p_team: id, p_profiles: members })).ok).toBe(true);
    return id;
  };
  const teamId = await team("Equipe dos colegas", [ana.id, beto.id, caio.id]);
  await team("Outra equipe", [fora.id]);
  expect((await rpcAs(root, "set_team_lead", { p_team: teamId, p_profile: ana.id })).ok).toBe(true);
  // Beto libera o e-mail para a equipe; Ana não libera nada; Fora libera o e-mail para a equipe DELE.
  expect((await rpcAs(beto, "set_contact_visibility", { p_kind: "email", p_scope: "team" })).ok).toBe(true);
  expect((await rpcAs(fora, "set_contact_visibility", { p_kind: "email", p_scope: "team" })).ok).toBe(true);
  const teamUrl = `/tarefas/equipes/${teamId}`;
  // A1: uma tarefa do Caio com o prazo já vencido (o banco aceita prazo no passado só por fora da tela).
  const made = await rpcAs(ana, "create_team_mission", { p_team: teamId, p_title: "Feira do bairro", p_description: null, p_owner: ana.id, p_due: day(85) });
  expect(made.ok).toBe(true);
  const task = (await (await rpcAs(ana, "create_team_task", { p_mission: (await made.json()) as string, p_title: "Levar as mesas", p_description: null, p_assignee: caio.id, p_due: day(57) })).json()) as string;
  expect((await admin(`/rest/v1/team_tasks?id=eq.${task}`, { method: "PATCH", body: JSON.stringify({ due_on: "2026-01-10" }) })).ok).toBe(true);

  const member = await session(browser, caio);
  await member.goto(teamUrl);
  const list = member.getByTestId("colleagues");
  await expect(list.getByTestId("colleague")).toHaveText([/Ana Líder · líder/, /Beto Colega/]);
  await expect(list).not.toContainText("Caio Membro");
  // A12: o link do perfil fica na mesma linha do nome.
  const row = list.getByTestId("colleague").filter({ hasText: "Beto Colega" });
  const nameBox = (await row.getByText("Beto Colega", { exact: true }).boundingBox())!;
  const linkBox = (await row.getByRole("link").boundingBox())!;
  expect(linkBox.x).toBeGreaterThan(nameBox.x + nameBox.width);
  expect(Math.abs(linkBox.y + linkBox.height / 2 - (nameBox.y + nameBox.height / 2))).toBeLessThan(8);
  // A tela da equipe não carrega contato nenhum: só o link.
  expect(await member.content()).not.toContain(beto.email);
  await expectAccessible(member, "colegas da equipe");
  for (const url of [teamUrl, "/tarefas", "/inicio"]) {
    await member.goto(url);
    await expect(member.getByText("Atrasada", { exact: true })).toBeVisible();
    await expectAccessible(member, `atrasada em ${url}`);
  }
  await member.goto(teamUrl);

  await list.getByRole("link", { name: "Ver perfil e contato: Beto Colega" }).click();
  await expect(member).toHaveURL(new RegExp(`/pessoas/${beto.id}$`));
  await expect(member.getByRole("button", { name: "Ver e-mail" })).toBeVisible();
  await expect(member.getByRole("button", { name: "Ver WhatsApp" })).toHaveCount(0);
  await member.getByRole("button", { name: "Ver e-mail" }).click();
  await expect(member.getByText(beto.email)).toBeVisible();
  await member.goto(`/pessoas/${ana.id}`);
  await expect(member.getByRole("heading", { name: "Ana Líder" })).toBeVisible();
  await expect(member.getByRole("button", { name: /^Ver / })).toHaveCount(0);
  expect((await rpcAs(caio, "view_contact", { p_target: ana.id, p_kind: "email" })).status).toBe(403);

  // Membro de outra equipe: sem quadro, sem nomes e sem o contato liberado para a equipe 1; e vice-versa.
  const outsider = await session(browser, fora);
  expect((await outsider.goto(teamUrl))?.status()).toBe(404);
  expect(await (await rpcAs(fora, "team_roster", { p_team: teamId })).json()).toEqual([]);
  await outsider.goto(`/pessoas/${beto.id}`);
  await expect(outsider.getByRole("heading", { name: "Beto Colega" })).toBeVisible();
  await expect(outsider.getByRole("button", { name: /^Ver / })).toHaveCount(0);
  expect((await rpcAs(fora, "view_contact", { p_target: beto.id, p_kind: "email" })).status).toBe(403);
  expect((await rpcAs(caio, "view_contact", { p_target: fora.id, p_kind: "email" })).status).toBe(403);
});

const column = (page: Page, status: string) => page.getByTestId(`column-${status}`);
const card = (page: Page, status: string, title: string) => column(page, status).getByTestId("board-task").filter({ hasText: title });

test("o quadro: cada um move só o que pode, pelo teclado; resumo, filtros e contagem; fora da equipe é 404", async ({ browser }) => {
  test.setTimeout(240_000);
  const root = await createPerson("quadro.raiz");
  await makeManager(root.id, "br");
  const ana = await createPerson("quadro.ana", PARENT_PATH);
  const beto = await createPerson("quadro.beto", PARENT_PATH);
  const fora = await createPerson("quadro.fora", PARENT_PATH);
  const teamId = (await (await rpcAs(root, "create_team", { p_parent: await unitId(PARENT_PATH), p_name: `Equipe do quadro ${Date.now()}` })).json()) as string;
  expect((await rpcAs(root, "add_team_members", { p_team: teamId, p_profiles: [ana.id, beto.id] })).ok).toBe(true);
  expect((await rpcAs(root, "set_team_lead", { p_team: teamId, p_profile: ana.id })).ok).toBe(true);
  const missionUuid = (await (await rpcAs(ana, "create_team_mission", { p_team: teamId, p_title: "Feira do bairro", p_description: null, p_owner: ana.id, p_due: day(66) })).json()) as string;
  const make = async (title: string, assignee: string) => {
    const res = await rpcAs(ana, "create_team_task", { p_mission: missionUuid, p_title: title, p_description: null, p_assignee: assignee, p_due: day(57) });
    expect(res.ok).toBe(true);
    return (await res.json()) as string;
  };
  await make("Montar as bancas", beto.id);
  await make("Falar com a prefeitura", ana.id);
  const dropped = await make("Tarefa cancelada", beto.id);
  expect((await rpcAs(ana, "cancel_team_task", { p_task: dropped })).ok).toBe(true);
  const boardUrl = `/tarefas/equipes/${teamId}/missoes/${missionUuid}`;

  // O membro chega pelo link da missão, move a própria pelo teclado e não move a alheia.
  const member = await session(browser, beto);
  await member.goto(`/tarefas/equipes/${teamId}`);
  await member.getByRole("link", { name: "Ver o quadro: Feira do bairro" }).click();
  await expect(member).toHaveURL(new RegExp(`${boardUrl}$`));
  await expect(card(member, "todo", "Montar as bancas")).toHaveCount(1);
  await expect(member.getByText("Tarefa cancelada")).toHaveCount(0);
  await expect(card(member, "todo", "Falar com a prefeitura").getByRole("button")).toHaveCount(0);
  // Resumo e contagem por coluna (ADR 0024 §5); a cancelada não conta.
  await expect(member.getByTestId("mission-summary")).toContainText("0 de 2 tarefas aprovadas");
  await expect(member.getByRole("heading", { name: "A fazer (2)" })).toBeVisible();
  // Sem filtro ligado, os filtros vêm recolhidos; com filtro, abertos.
  await expect(member.getByTestId("filters")).not.toHaveAttribute("open", "");
  await member.getByTestId("filters").locator("summary").click();
  await member.getByLabel("Pessoa").selectOption({ label: "Só as minhas" });
  await member.getByRole("button", { name: "Filtrar" }).click();
  await expect(member.getByRole("heading", { name: "A fazer (1)" })).toBeVisible();
  await expect(member.getByText("Falar com a prefeitura")).toHaveCount(0);
  await card(member, "todo", "Montar as bancas").getByRole("button", { name: /^Iniciar/ }).press("Enter");
  await expect(card(member, "doing", "Montar as bancas")).toHaveCount(1);
  // O filtro continua depois de mover.
  await expect(member).toHaveURL(/pessoa=minhas/);
  await card(member, "doing", "Montar as bancas").getByRole("button", { name: /^Entregar/ }).press("Enter");
  await expect(card(member, "delivered", "Montar as bancas")).toHaveCount(1);
  await expect(card(member, "delivered", "Montar as bancas").getByRole("button")).toHaveCount(0);

  // A líder devolve e depois aprova.
  const lead = await session(browser, ana);
  await lead.goto(boardUrl);
  await card(lead, "delivered", "Montar as bancas").getByRole("button", { name: /^Devolver/ }).press("Enter");
  await expect(card(lead, "doing", "Montar as bancas")).toHaveCount(1);
  await member.reload();
  await card(member, "doing", "Montar as bancas").getByRole("button", { name: /^Entregar/ }).click();
  await expect(card(member, "delivered", "Montar as bancas")).toHaveCount(1);
  await lead.reload();
  await expectAccessible(lead, "quadro da missão");
  await card(lead, "delivered", "Montar as bancas").getByRole("button", { name: /^Aprovar/ }).click();
  await expect(card(lead, "approved", "Montar as bancas")).toHaveCount(1);

  // O filtro também passa no axe; a coordenação, sem ser membro, vê o quadro e conduz.
  await member.goto(`${boardUrl}?pessoa=minhas`);
  await expectAccessible(member, "quadro só com as minhas");
  const manager = await session(browser, root);
  await manager.goto(boardUrl);
  await expect(card(manager, "todo", "Falar com a prefeitura")).toHaveCount(1);
  await expect(card(manager, "todo", "Falar com a prefeitura").getByRole("button")).toHaveCount(0);
  await make("Pendurar a faixa", beto.id);
  expect((await rpcAs(beto, "start_team_task", { p_task: await taskId(missionUuid, "Pendurar a faixa") })).ok).toBe(true);
  expect((await rpcAs(beto, "deliver_team_task", { p_task: await taskId(missionUuid, "Pendurar a faixa") })).ok).toBe(true);
  await manager.reload();
  await card(manager, "delivered", "Pendurar a faixa").getByRole("button", { name: /^Aprovar/ }).click();
  await expect(card(manager, "approved", "Pendurar a faixa")).toHaveCount(1);

  // Filtro sem resultado diz o que houve e oferece limpar; missão sem tarefas chama a primeira.
  await lead.goto(`${boardUrl}?situacao=atrasadas`);
  await expect(lead.getByTestId("filters")).toHaveAttribute("open", "");
  await expect(lead.getByRole("status")).toHaveText("Nenhuma tarefa com esses filtros.");
  await lead.getByRole("link", { name: "Limpar filtros" }).click();
  await expect(lead).toHaveURL(new RegExp(`${boardUrl}$`));
  const emptyMission = (await (await rpcAs(ana, "create_team_mission", { p_team: teamId, p_title: "Missão vazia", p_description: null, p_owner: ana.id, p_due: day(78) })).json()) as string;
  await lead.goto(`/tarefas/equipes/${teamId}/missoes/${emptyMission}`);
  await expect(lead.getByTestId("mission-empty")).toContainText("Esta missão ainda não tem tarefas.");
  // Com 3 missões, as tarefas de cada uma vêm recolhidas na tela da equipe (revisão do #730).
  await rpcAs(ana, "create_team_mission", { p_team: teamId, p_title: "Missão extra", p_description: null, p_owner: ana.id, p_due: day(88) });
  await lead.getByRole("link", { name: "Criar a primeira tarefa" }).click();
  await expect(mission(lead, "Missão vazia").getByTestId("new-task")).toHaveAttribute("open", "");
  const feira = mission(lead, "Feira do bairro");
  await expect(feira.getByTestId("mission-summary")).toBeVisible();
  await expect(feira.getByTestId("mission-tasks")).not.toHaveAttribute("open", "");
  await feira.getByTestId("mission-tasks").locator("summary").first().click();
  await expect(feira.getByTestId("team-task").first()).toBeVisible();
  await expectAccessible(lead, "equipe com missões recolhidas");

  const outsider = await session(browser, fora);
  expect((await outsider.goto(boardUrl))?.status()).toBe(404);
});

/** O cartão pelo título (heading), não pelo texto: "Espera: …" e as opções do painel repetem títulos de outras tarefas. */
const byTitle = (page: Page, where: string, title: string) => {
  const heading = page.getByRole("heading", { name: title, exact: true });
  return where === "team-task" ? page.getByTestId("team-task").filter({ has: heading }) : page.getByTestId(where).getByTestId("board-task").filter({ has: heading });
};

test("dependências (ADR 0024): a líder liga e marca \"Requer aprovação\"; a seguinte espera a aprovação; risco em texto", async ({ browser }) => {
  test.setTimeout(240_000);
  const root = await createPerson("dep.raiz");
  await makeManager(root.id, "br");
  const ana = await createPerson("dep.ana", PARENT_PATH, "Ana Exemplo");
  const beto = await createPerson("dep.beto", PARENT_PATH, "Beto Exemplo");
  const teamId = (await (await rpcAs(root, "create_team", { p_parent: await unitId(PARENT_PATH), p_name: `Equipe das dependências ${Date.now()}` })).json()) as string;
  expect((await rpcAs(root, "add_team_members", { p_team: teamId, p_profiles: [ana.id, beto.id] })).ok).toBe(true);
  expect((await rpcAs(root, "set_team_lead", { p_team: teamId, p_profile: ana.id })).ok).toBe(true);
  const missionUuid = (await (await rpcAs(ana, "create_team_mission", { p_team: teamId, p_title: "Mutirão de limpeza", p_description: null, p_owner: ana.id, p_due: day(98) })).json()) as string;
  const teamUrl = `/tarefas/equipes/${teamId}`;
  const boardUrl = `${teamUrl}/missoes/${missionUuid}`;

  // A líder cria pela tela, com a caixa "Requer aprovação da entrega".
  const lead = await session(browser, ana);
  await lead.goto(teamUrl);
  const form = mission(lead, "Mutirão de limpeza").getByTestId("new-task");
  await form.locator("summary").click();
  await form.getByLabel("Título (3 a 120 letras)").fill("Escolher o local");
  await form.getByLabel("Prazo").fill(day(45));
  await form.getByLabel("Quem fica responsável").selectOption({ label: "Beto Exemplo" });
  await form.getByRole("checkbox", { name: "Requer aprovação da entrega" }).check();
  await expect(form.getByLabel("Pontos ao cumprir")).toHaveValue("0");
  await form.getByLabel("Pontos ao cumprir").selectOption("20");
  await expectAccessible(lead, "nova tarefa com pontos");
  await form.getByRole("button", { name: "Criar tarefa" }).click();
  await expect(byTitle(lead, "team-task", "Escolher o local").getByTestId("requires-approval")).toHaveText("Requer aprovação da entrega");
  await expect(byTitle(lead, "team-task", "Escolher o local").getByTestId("worth")).toHaveText("Vale 20 pontos");
  for (const [title, due] of [["Divulgar o mutirão", day(60)], ["Comprar material", day(55)], ["Montar as mesas", day(78)]] as const) {
    expect((await rpcAs(ana, "create_team_task", { p_mission: missionUuid, p_title: title, p_description: null, p_assignee: beto.id, p_due: due })).ok).toBe(true);
  }

  // Liga pelo painel, pelo teclado; a seguinte passa a dizer o que espera.
  await lead.reload();
  const panel = byTitle(lead, "team-task", "Divulgar o mutirão").getByTestId("dependencies");
  await panel.locator("summary").press("Enter");
  await panel.getByLabel("Passar a esperar").selectOption({ label: "Escolher o local" });
  await panel.getByRole("button", { name: "Ligar: Divulgar o mutirão" }).press("Enter");
  await expect(lead.getByRole("status")).toHaveText("Ligação feita: a tarefa passa a esperar a outra.");
  await expect(byTitle(lead, "team-task", "Divulgar o mutirão").getByTestId("waiting-on")).toHaveText("Espera: Escolher o local");
  // Risco: "Montar as mesas" começa antes do prazo de "Comprar material".
  const tables = await taskId(missionUuid, "Montar as mesas");
  expect((await rpcAs(ana, "add_team_task_dependency", { p_task: tables, p_depends_on: await taskId(missionUuid, "Comprar material") })).ok).toBe(true);
  expect((await rpcAs(ana, "set_team_task_start", { p_task: tables, p_start: day(50) })).ok).toBe(true);
  await lead.reload();
  await expect(byTitle(lead, "team-task", "Montar as mesas").getByTestId("at-risk")).toContainText("Em risco");
  await expect(byTitle(lead, "team-task", "Montar as mesas").getByTestId("at-risk")).toContainText("Pode atrasar: Comprar material só vence em ");
  await byTitle(lead, "team-task", "Divulgar o mutirão").getByTestId("dependencies").locator("summary").click();
  await expectAccessible(lead, "equipe com dependências");

  // O membro não vê "Iniciar" enquanto espera; entregar a anterior não basta, porque ela requer aprovação.
  const member = await session(browser, beto);
  await member.goto(boardUrl);
  await expect(byTitle(member, "column-todo", "Divulgar o mutirão").getByTestId("waiting-on")).toHaveText("Espera: Escolher o local");
  await expect(byTitle(member, "column-todo", "Divulgar o mutirão").getByRole("button", { name: /^Iniciar/ })).toHaveCount(0);
  await byTitle(member, "column-todo", "Escolher o local").getByRole("button", { name: /^Iniciar/ }).click();
  await byTitle(member, "column-doing", "Escolher o local").getByRole("button", { name: /^Entregar/ }).click();
  await expect(byTitle(member, "column-delivered", "Escolher o local")).toHaveCount(1);
  await expect(byTitle(member, "column-todo", "Divulgar o mutirão").getByRole("button", { name: /^Iniciar/ })).toHaveCount(0);
  await expectAccessible(member, "quadro com dependências");
  // "Minhas" segue o mesmo critério: diz o que espera, sem "Iniciar", e a recusa continua (#845).
  await member.goto("/tarefas");
  await expect(mine(member, "Divulgar o mutirão").getByTestId("waiting-on")).toHaveText("Espera: Escolher o local");
  await expect(mine(member, "Divulgar o mutirão").getByRole("button", { name: /^Iniciar/ })).toHaveCount(0);
  await expect(mine(member, "Divulgar o mutirão").getByTestId("refuse")).toHaveCount(1);
  await expectAccessible(member, "Minhas com tarefa em espera");
  expect((await rpcAs(beto, "start_team_task", { p_task: await taskId(missionUuid, "Divulgar o mutirão") })).ok).toBe(false);

  // Aprovada, libera; a líder muda a marca de outra tarefa e desliga uma ligação.
  await lead.goto(boardUrl);
  await byTitle(lead, "column-delivered", "Escolher o local").getByRole("button", { name: /^Aprovar/ }).click();
  await expect(byTitle(lead, "column-approved", "Escolher o local")).toHaveCount(1);
  // A aprovação lança os pontos: o responsável vê a tarefa no extrato dele.
  await member.goto("/pontos");
  await expect(member.getByTestId("point-entry")).toContainText("Escolher o local");
  await expect(member.getByTestId("point-entry")).toContainText("20 pontos");
  await expect(member.getByTestId("point-entry")).toContainText(/Tarefa de equipe · \d{2}\/\d{2}\/\d{4}/);
  await expectAccessible(member, "extrato com tarefa de equipe");
  await member.goto(boardUrl);
  await expect(byTitle(member, "column-todo", "Divulgar o mutirão").getByTestId("waiting-on")).toHaveCount(0);
  await expect(byTitle(member, "column-todo", "Divulgar o mutirão").getByRole("button", { name: /^Iniciar/ })).toHaveCount(1);
  await member.goto("/tarefas");
  await expect(mine(member, "Divulgar o mutirão").getByTestId("waiting-on")).toHaveCount(0);
  await expect(mine(member, "Divulgar o mutirão").getByRole("button", { name: /^Iniciar/ })).toHaveCount(1);
  await lead.goto(teamUrl);
  const material = byTitle(lead, "team-task", "Comprar material").getByTestId("dependencies");
  await material.locator("summary").click();
  await material.getByRole("button", { name: "Exigir aprovação da entrega: Comprar material" }).click();
  await expect(byTitle(lead, "team-task", "Comprar material").getByTestId("requires-approval")).toHaveCount(1);
  const mesas = byTitle(lead, "team-task", "Montar as mesas").getByTestId("dependencies");
  await mesas.locator("summary").click();
  await mesas.getByRole("button", { name: "Deixar de esperar: Comprar material → Montar as mesas" }).click();
  await expect(lead.getByRole("status")).toHaveText("A tarefa deixou de esperar a outra.");
  await expect(byTitle(lead, "team-task", "Montar as mesas").getByTestId("at-risk")).toHaveCount(0);
});

test("cronograma (ADR 0024): Gantt com barras que são links no desktop e linha do tempo no celular", async ({ browser }) => {
  test.setTimeout(240_000);
  const day = (offset: number) => new Date(Date.now() + offset * 86_400_000).toLocaleDateString("en-CA", { timeZone: "America/Sao_Paulo" });
  const root = await createPerson("crono.raiz");
  await makeManager(root.id, "br");
  const ana = await createPerson("crono.ana", PARENT_PATH, "Ana Exemplo");
  const beto = await createPerson("crono.beto", PARENT_PATH, "Beto Exemplo");
  const teamId = (await (await rpcAs(root, "create_team", { p_parent: await unitId(PARENT_PATH), p_name: `Equipe do cronograma ${Date.now()}` })).json()) as string;
  expect((await rpcAs(root, "add_team_members", { p_team: teamId, p_profiles: [ana.id, beto.id] })).ok).toBe(true);
  expect((await rpcAs(root, "set_team_lead", { p_team: teamId, p_profile: ana.id })).ok).toBe(true);
  const missionUuid = (await (await rpcAs(ana, "create_team_mission", { p_team: teamId, p_title: "Reunião de moradores", p_description: null, p_owner: ana.id, p_due: day(20) })).json()) as string;
  const make = async (title: string, due: string) => {
    const res = await rpcAs(ana, "create_team_task", { p_mission: missionUuid, p_title: title, p_description: null, p_assignee: beto.id, p_due: due });
    expect(res.ok).toBe(true);
    return (await res.json()) as string;
  };
  const room = await make("Reservar a sala", day(-2));
  const invite = await make("Convidar os vizinhos", day(5));
  await make("Fazer a ata", day(12));
  await make("Confirmar o som", day(0));
  const signup = await make("Abrir a inscrição", day(-5));
  expect((await rpcAs(ana, "add_team_task_dependency", { p_task: invite, p_depends_on: room })).ok).toBe(true);
  for (const step of ["start_team_task", "deliver_team_task"]) expect((await rpcAs(beto, step, { p_task: signup })).ok).toBe(true);
  expect((await rpcAs(ana, "approve_team_task", { p_task: signup })).ok).toBe(true);

  // Do quadro, a aba leva ao cronograma; a aba atual fica marcada.
  const member = await session(browser, beto);
  await member.setViewportSize({ width: 1440, height: 900 });
  await member.goto(`/tarefas/equipes/${teamId}/missoes/${missionUuid}`);
  await member.getByRole("navigation", { name: "Vistas da missão" }).getByRole("link", { name: "Cronograma" }).click();
  await expect(member).toHaveURL(new RegExp(`/missoes/${missionUuid}/cronograma$`));
  await expect(member.getByRole("link", { name: "Cronograma" })).toHaveAttribute("aria-current", "page");

  // Desktop: uma barra por tarefa, cada uma um link que diz a situação, as datas e o que espera.
  await expect(member.getByTestId("gantt-bar")).toHaveCount(5);
  await expect(member.getByRole("link", { name: /^Reservar a sala: a fazer · atrasada, de / })).toHaveCount(1);
  await expect(member.getByRole("link", { name: /^Convidar os vizinhos: a fazer · espera outra tarefa · em risco, de .*\. Espera: Reservar a sala$/ })).toHaveCount(1);
  await expect(member.getByTestId("schedule-line")).toBeHidden();
  await expectAccessible(member, "cronograma");

  // Celular: a linha do tempo, sem Gantt; por prazo, com hoje e o prazo da missão no lugar deles, e uma frase por tarefa.
  await member.setViewportSize({ width: 390, height: 900 });
  await expect(member.getByTestId("gantt")).toBeHidden();
  const line = member.getByTestId("schedule-line");
  await expect(line.getByRole("listitem")).toHaveText([/^1 aprovada antes de hoje/, /Reservar a sala/, /^Hoje, /, /Confirmar o som/, /Convidar os vizinhos/, /Fazer a ata/, /Prazo da missão/]);
  const step = (title: string) => line.getByTestId("line-task").filter({ has: member.getByRole("heading", { name: title, exact: true }) });
  await expect(step("Reservar a sala")).toContainText("Não começou, atrasada há 2 dias · Beto Exemplo");
  await expect(step("Convidar os vizinhos")).toContainText("Só começa depois de: Reservar a sala");
  await expect(step("Convidar os vizinhos").getByTestId("at-risk")).toContainText("Em risco");
  // Quem espera outra não tem botão; a ação volta para o próprio cronograma.
  await expect(step("Convidar os vizinhos").getByRole("button")).toHaveCount(0);
  await expectAccessible(member, "cronograma no celular");
  await member.setViewportSize({ width: 390, height: 900 });
  await step("Confirmar o som").getByRole("button", { name: "Iniciar: Confirmar o som" }).click();
  await expect(member.getByRole("status")).toHaveText("Tarefa iniciada.");
  await expect(member).toHaveURL(new RegExp(`/missoes/${missionUuid}/cronograma\\?ok=start$`));
  await expect(step("Confirmar o som")).toContainText("Fazendo, vence hoje");

  // Quem lidera decide a entrega ali mesmo, com Aprovar e Devolver.
  await step("Reservar a sala").getByRole("button", { name: "Iniciar: Reservar a sala" }).click();
  await expect(step("Reservar a sala")).toContainText("Fazendo, atrasada há 2 dias");
  await step("Confirmar o som").getByRole("button", { name: "Entregar: Confirmar o som" }).click();
  await expect(step("Confirmar o som")).toContainText("Entregue, falta aprovar");
  const leader = await session(browser, ana);
  await leader.setViewportSize({ width: 390, height: 900 });
  await leader.goto(`/tarefas/equipes/${teamId}/missoes/${missionUuid}/cronograma`);
  const delivered = leader.getByTestId("line-task").filter({ has: leader.getByRole("heading", { name: "Confirmar o som", exact: true }) });
  await expect(delivered.getByRole("button", { name: "Devolver: Confirmar o som" })).toBeVisible();
  await expectAccessible(leader, "cronograma de quem lidera");
  await leader.setViewportSize({ width: 390, height: 900 });
  await delivered.getByRole("button", { name: "Aprovar: Confirmar o som" }).click();
  await expect(delivered).toContainText("Aprovada");

  // A barra leva ao cartão da tarefa na tela da equipe.
  await member.setViewportSize({ width: 1440, height: 900 });
  await member.getByRole("link", { name: /^Fazer a ata:/ }).click();
  await expect(member).toHaveURL(new RegExp(`/tarefas/equipes/${teamId}#tarefa-`));
  // A líder define "Começa em" em "Ajustar tarefa"; a lista mostra o início.
  const lead = await session(browser, ana);
  await lead.setViewportSize({ width: 1440, height: 900 });
  await lead.goto(`/tarefas/equipes/${teamId}`);
  // Fatia 7: cada missão mostra o resumo na tela da equipe.
  await expect(mission(lead, "Reunião de moradores").getByTestId("mission-summary")).toContainText("2 de 5 tarefas aprovadas");
  await expect(mission(lead, "Reunião de moradores").getByTestId("mission-summary")).toContainText("Atrasadas: 1 · Esperando outra: 1");
  const adjust = byTitle(lead, "team-task", "Fazer a ata").getByTestId("adjust-task");
  await adjust.locator("summary").click();
  await adjust.getByLabel("Começa em (opcional)").fill(day(8));
  await adjust.getByRole("button", { name: "Salvar início: Fazer a ata" }).click();
  await expect(lead.getByRole("status")).toHaveText("Início atualizado.");

  // Lista (fatia 6b): tabela no desktop, na ordem do cronograma, com "Espera por" e os mesmos filtros.
  await member.goto(`/tarefas/equipes/${teamId}/missoes/${missionUuid}/lista`);
  await expect(member.getByRole("link", { name: "Lista" })).toHaveAttribute("aria-current", "page");
  const rows = member.getByTestId("task-row");
  await expect(rows).toHaveCount(5);
  const order = await rows.locator("th").allInnerTexts();
  expect(order.indexOf("Reservar a sala")).toBeLessThan(order.indexOf("Convidar os vizinhos"));
  await expect(rows.filter({ hasText: "Convidar os vizinhos" }).locator("td").last()).toHaveText("Reservar a sala");
  const [y, m, d] = day(8).split("-");
  await expect(rows.filter({ hasText: "Fazer a ata" }).locator("td").nth(1)).toHaveText(`${d}/${m}/${y}`);
  await expect(rows.filter({ hasText: "Confirmar o som" }).locator("td").nth(1)).toContainText("(previsto)");
  await expect(rows.filter({ hasText: "Confirmar o som" }).locator("td").last()).toHaveText("—nenhuma");
  await expectAccessible(member, "lista da missão");
  await member.setViewportSize({ width: 1440, height: 900 });
  await member.getByTestId("filters").locator("summary").click();
  await member.getByLabel("Situação").selectOption({ label: "Esperando outra" });
  await member.getByRole("button", { name: "Filtrar" }).click();
  await expect(rows).toHaveCount(1);
  await member.setViewportSize({ width: 390, height: 900 });
  await expect(member.getByTestId("task-table")).toBeHidden();
  await expect(member.getByTestId("task-cards").getByRole("heading", { name: "Convidar os vizinhos" })).toBeVisible();
});

async function taskId(mission: string, title: string): Promise<string> {
  const [row] = await (await admin(`/rest/v1/team_tasks?mission_id=eq.${mission}&title=eq.${encodeURIComponent(title)}&select=id`)).json();
  return row.id;
}

const entry = (page: Page, label: string) => page.getByTestId("timeline-item").filter({ hasText: label });

test("a linha do tempo: a líder vê a recusa e o motivo; o membro só vê que voltou para redistribuir", async ({ browser }) => {
  test.setTimeout(240_000);
  const root = await createPerson("tempo.raiz");
  await makeManager(root.id, "br");
  const ana = await createPerson("tempo.ana", PARENT_PATH);
  const beto = await createPerson("tempo.beto", PARENT_PATH);
  const recusador = "Caio Recusador Ficticio";
  const caio = await createPerson("tempo.caio", PARENT_PATH, recusador);
  const fora = await createPerson("tempo.fora", PARENT_PATH);
  const teamId = (await (await rpcAs(root, "create_team", { p_parent: await unitId(PARENT_PATH), p_name: `Equipe do tempo ${Date.now()}` })).json()) as string;
  expect((await rpcAs(root, "add_team_members", { p_team: teamId, p_profiles: [ana.id, beto.id, caio.id] })).ok).toBe(true);
  expect((await rpcAs(root, "set_team_lead", { p_team: teamId, p_profile: ana.id })).ok).toBe(true);
  const missionUuid = (await (await rpcAs(ana, "create_team_mission", { p_team: teamId, p_title: "Sarau", p_description: null, p_owner: ana.id, p_due: day(94) })).json()) as string;
  const task = (await (await rpcAs(ana, "create_team_task", { p_mission: missionUuid, p_title: "Chamar músicos", p_description: null, p_assignee: caio.id, p_due: day(85) })).json()) as string;
  expect((await rpcAs(ana, "set_team_task_due", { p_task: task, p_due: day(89) })).ok).toBe(true);
  expect((await rpcAs(caio, "refuse_team_task", { p_task: task, p_reason: "no_time" })).ok).toBe(true);
  const url = `/tarefas/equipes/${teamId}/linha-do-tempo`;

  const lead = await session(browser, ana);
  await lead.goto(`/tarefas/equipes/${teamId}`);
  await lead.getByRole("link", { name: "Linha do tempo" }).click();
  await expect(entry(lead, "Tarefa recusada")).toContainText("Motivo: Sem tempo no prazo");
  // Controle: o nome decifra e aparece para quem pode ver; sem isto a ausência abaixo não provaria nada.
  await expect(entry(lead, "Tarefa recusada")).toContainText(recusador);
  await expect(entry(lead, "Prazo da tarefa mudou")).toContainText(`de ${dateBr(day(85))} para ${dateBr(day(89))}`);
  // B3: criar já distribuindo é uma linha só.
  await expect(entry(lead, "Tarefa criada e distribuída")).toHaveCount(1);
  await expect(entry(lead, "Tarefa criada e distribuída")).toContainText("Chamar músicos");
  await expect(entry(lead, "Tarefa criada e distribuída")).toContainText(`Para ${recusador}`);
  await expect(entry(lead, "Tarefa criada e distribuída")).not.toContainText("Sobre ");
  await expect(lead.getByText("Tarefa distribuída", { exact: true })).toHaveCount(0);
  await expectAccessible(lead, "linha do tempo, líder");

  const member = await session(browser, beto);
  await member.goto(`${url}?missao=${missionUuid}`);
  await expect(entry(member, "Voltou para redistribuir")).toHaveCount(1);
  await expect(entry(member, "Voltou para redistribuir")).not.toContainText(/Por |Sobre |Motivo/);
  await expect(member.getByText("Tarefa recusada")).toHaveCount(0);
  await expect(member.getByText("Sem tempo no prazo")).toHaveCount(0);
  // O nome de quem recusou não chega ao HTML do membro, nem fora do que se vê.
  expect(await member.content()).not.toContain(recusador);
  await expectAccessible(member, "linha do tempo, membro");

  const outsider = await session(browser, fora);
  expect((await outsider.goto(url))?.status()).toBe(404);
});

test("a aba Tarefas: quem coordena vê \"Coordeno\" sem ser membro; o membro cria tarefa para si e não vê a de coordenação (#673); o cronograma junta as missões (#719)", async ({ browser }) => {
  test.setTimeout(240_000);
  const root = await createPerson("aba.raiz");
  await makeManager(root.id, "br");
  const ana = await createPerson("aba.ana", PARENT_PATH);
  const beto = await createPerson("aba.beto", PARENT_PATH, "Beto Exemplo");
  const fora = await createPerson("aba.fora", PARENT_PATH);
  const name = `Equipe da aba ${Date.now()}`;
  const teamId = (await (await rpcAs(root, "create_team", { p_parent: await unitId(PARENT_PATH), p_name: name })).json()) as string;
  expect((await rpcAs(root, "add_team_members", { p_team: teamId, p_profiles: [ana.id, beto.id] })).ok).toBe(true);
  expect((await rpcAs(root, "set_team_lead", { p_team: teamId, p_profile: ana.id })).ok).toBe(true);
  const tabs = (page: Page) => page.getByRole("navigation", { name: "Suas tarefas" });
  const row = (page: Page) => page.getByTestId("run-team").filter({ hasText: name });

  // Sem missão aberta, o membro lê a explicação no lugar de um seletor vazio.
  const member = await session(browser, beto);
  await member.goto("/tarefas");
  await expect(member.getByTestId("task-for-me")).toHaveCount(0);
  await expect(member.getByText("Ainda não há missão aberta nas suas equipes.")).toBeVisible();

  const missionUuid = (await (await rpcAs(ana, "create_team_mission", { p_team: teamId, p_title: "Horta comunitária", p_description: null, p_owner: ana.id, p_due: day(155) })).json()) as string;
  await expect(tabs(member)).toHaveCount(0);
  await member.reload();
  await expect(tabs(member).getByRole("link")).toHaveText([/^Minhas/, "Cronograma"]);
  const mineForm = member.getByTestId("task-for-me");
  await mineForm.locator("summary").click();
  await mineForm.getByLabel("Missão").selectOption(missionUuid);
  await mineForm.getByLabel(/^Título/).fill("Levar as mudas");
  await mineForm.getByLabel("Prazo", { exact: true }).fill(day(146));
  await mineForm.getByRole("button", { name: "Criar tarefa" }).click();
  await expect(member.getByText("Tarefa criada.")).toBeVisible();
  await expect(mine(member, "Levar as mudas")).toContainText("Horta comunitária");
  // As missões ao lado (#719): o andamento, o cronograma em um toque e o filtro, que a ação mantém.
  const other = (await (await rpcAs(ana, "create_team_mission", { p_team: teamId, p_title: "Mutirão da praça", p_description: null, p_owner: ana.id, p_due: day(160) })).json()) as string;
  expect((await rpcAs(ana, "create_team_task", { p_mission: other, p_title: "Pintar os bancos", p_description: null, p_assignee: beto.id, p_due: day(3) })).ok).toBe(true);
  await member.goto("/tarefas");
  const card = (title: string) => member.getByTestId("mission-card").filter({ has: member.getByRole("heading", { name: title }) });
  await expect(member.getByTestId("mission-card")).toHaveCount(2);
  await expect(card("Horta comunitária")).toContainText("0 de 1 tarefa aprovada");
  await expectAccessible(member, "aba minhas");
  await card("Horta comunitária").getByRole("link", { name: "Ver no cronograma: Horta comunitária" }).click();
  await expect(member).toHaveURL(new RegExp(`/missoes/${missionUuid}/cronograma$`));
  await member.goto("/tarefas");
  await card("Horta comunitária").getByRole("link", { name: "Horta comunitária", exact: true }).click();
  await expect(member).toHaveURL(new RegExp(`/tarefas\\?missao=${missionUuid}$`));
  await expect(mine(member, "Levar as mudas")).toBeVisible();
  await expect(mine(member, "Pintar os bancos")).toHaveCount(0);
  await expectAccessible(member, "aba minhas de uma missão");
  await mine(member, "Levar as mudas").getByRole("button", { name: /^Iniciar/ }).click();
  await expect(member).toHaveURL(new RegExp(`/tarefas\\?ok=start&missao=${missionUuid}$`));
  await mine(member, "Levar as mudas").getByRole("button", { name: /^Entregar/ }).click();
  // O membro que força a aba não vê equipe de coordenação nenhuma.
  await member.goto("/tarefas?aba=coordeno");
  await expect(member.getByTestId("run-team")).toHaveCount(0);

  // A coordenação, fora da equipe: a aba mostra o que espera por ela e leva à equipe; não cria tarefa para si.
  const manager = await session(browser, root);
  await manager.goto("/tarefas");
  await expect(manager.getByTestId("task-for-me")).toHaveCount(0);
  await tabs(manager).getByRole("link", { name: /^Coordeno \(\d+\)$/ }).click();
  // No celular mais estreito, as três abas ficam em uma linha só; o número some, para o tamanho dele não importar.
  await manager.setViewportSize({ width: 360, height: 800 });
  const links = tabs(manager).getByRole("link");
  await expect(links).toHaveCount(3);
  for (const [index, name] of ["Minhas", "Coordeno", "Cronograma"].entries()) await expect(links.nth(index)).toHaveAccessibleName(name);
  const boxes = await links.evaluateAll((all) => all.map((link) => link.getBoundingClientRect()).map(({ top, right }) => ({ top: Math.round(top), right })));
  expect(new Set(boxes.map((box) => box.top)).size).toBe(1);
  expect(Math.max(...boxes.map((box) => box.right))).toBeLessThanOrEqual(360);
  if (process.env.CAPTURAS_DIR) await manager.screenshot({ path: `${process.env.CAPTURAS_DIR}/abas-360.png` });
  await manager.setViewportSize({ width: 1280, height: 720 });
  await expect(tabs(manager).getByRole("link", { name: /^Coordeno/ })).toHaveAttribute("aria-current", "page");
  // A coordenação nacional vê as entregas de todas as equipes do banco: aqui só a tela; a decisão, com a líder.
  await expect(manager.getByTestId("run-band-pinned")).toBeVisible();
  await expectAccessible(manager, "aba que eu coordeno");

  // O título da missão entra no rótulo como foi escrito (um "$&" não é marcador).
  expect((await rpcAs(ana, "create_team_mission", { p_team: teamId, p_title: "Rifa $& $$", p_description: null, p_owner: ana.id, p_due: day(186) })).ok).toBe(true);
  const author = await session(browser, ana);
  await author.goto(`/tarefas/equipes/${teamId}`);
  await expect(mission(author, "Rifa $& $$").getByTestId("new-task").locator("summary")).toHaveAccessibleName("Nova tarefa em Rifa $& $$");

  // A líder coordena só a própria equipe.
  expect((await rpcAs(ana, "create_team_task", { p_mission: other, p_title: "Avisar os vizinhos", p_description: null, p_assignee: beto.id, p_due: day(-3) })).ok).toBe(true);
  // O cronograma de todas as missões (#719), em um toque: por prazo, a primeira aberta, e o teclado abre as outras.
  await member.goto("/tarefas");
  await tabs(member).getByRole("link", { name: "Cronograma" }).click();
  await expect(member).toHaveURL(/\/tarefas\?aba=cronograma$/);
  await expect(tabs(member).getByRole("link", { name: "Cronograma" })).toHaveAttribute("aria-current", "page");
  const plan = member.getByTestId("plan-mission");
  await expect(plan.getByRole("heading", { level: 2 })).toHaveText(["Horta comunitária", "Mutirão da praça", "Rifa $& $$"]);
  const planTask = (title: string) => plan.getByTestId("plan-task").filter({ hasText: title });
  await expect(planTask("Levar as mudas")).toContainText("Entregue, falta aprovar · Beto Exemplo");
  await expect(planTask("Avisar os vizinhos")).toBeHidden();
  await plan.nth(1).locator("summary").first().focus();
  await member.keyboard.press("Enter");
  await expect(planTask("Avisar os vizinhos")).toContainText("Não começou, atrasada há 3 dias · Beto Exemplo");
  await expect(plan.nth(1)).toContainText("Atrasadas: 1");
  // As barras cabem na tela: a página não rola para o lado. No celular, só o texto.
  await member.setViewportSize({ width: 1440, height: 900 });
  await expect(planTask("Avisar os vizinhos").getByTestId("plan-bar")).toBeVisible();
  await expectAccessible(member, "cronograma de todas as missões");
  await member.setViewportSize({ width: 390, height: 900 });
  await expect(planTask("Avisar os vizinhos").getByTestId("plan-bar")).toBeHidden();
  await expect(plan.nth(1).getByTestId("plan-today")).toBeVisible();
  // A linha do tempo (#844): o ponto de cada tarefa e o andamento da missão, também fechada.
  await expect(planTask("Avisar os vizinhos").getByTestId("moment-dot")).toBeVisible();
  await expect(plan.nth(0).getByTestId("plan-progress")).toBeVisible();
  await expect(plan.nth(1).getByTestId("plan-progress")).toBeVisible();
  await member.setViewportSize({ width: 1280, height: 720 });
  await expect(planTask("Avisar os vizinhos").getByTestId("moment-dot")).toBeHidden();
  await planTask("Pintar os bancos").getByRole("link", { name: "Pintar os bancos" }).click();
  await expect(member).toHaveURL(new RegExp(`/tarefas/equipes/${teamId}#tarefa-`));
  const lead = await session(browser, ana);
  await lead.goto("/tarefas?aba=coordeno");
  await expect(tabs(lead).getByRole("link", { name: "Coordeno (1)" })).toBeVisible();
  await expect(lead.getByTestId("run-team")).toHaveCount(1);
  await expect(row(lead)).toContainText("Missões abertas: 3 · Tarefas ainda não aprovadas: 3");
  await expect(row(lead)).toContainText("Entregas esperando sua aprovação: 1");
  // A agenda de quem coordena (#719): a entrega vem primeiro, se decide no cartão, e a pessoa continua na aba.
  const runTasks = lead.getByTestId("run-task");
  await expect(runTasks.getByRole("heading")).toHaveText(["Levar as mudas", "Avisar os vizinhos", "Pintar os bancos"]);
  await expect(lead.getByTestId("run-band-pinned")).toContainText("Para aprovar (1)");
  await expect(runTasks.first().getByRole("button", { name: "Devolver: Levar as mudas" })).toBeVisible();
  await expect(runTasks.nth(1).getByRole("button")).toHaveCount(0);
  await expectAccessible(lead, "aba que eu coordeno, líder");
  // Os contadores (#719): um toque mostra só as que pedem aquilo, e a ação volta com o filtro.
  const counters = lead.getByRole("navigation", { name: "Mostrar só" });
  await expect(counters).toHaveText(/^1 atrasada\s*1 para aprovar$/);
  await counters.getByRole("link", { name: "1 atrasada" }).click();
  await expect(runTasks.getByRole("heading")).toHaveText(["Avisar os vizinhos"]);
  await counters.getByRole("link", { name: "1 para aprovar" }).click();
  await expect(lead).toHaveURL(/\/tarefas\?aba=coordeno&so=aprovar$/);
  await expect(counters.getByRole("link", { name: "1 para aprovar" })).toHaveAttribute("aria-current", "true");
  await expectAccessible(lead, "aba coordeno, só para aprovar");
  await runTasks.first().getByRole("button", { name: "Aprovar: Levar as mudas" }).click();
  await expect(lead).toHaveURL(/\/tarefas\?ok=approve&aba=coordeno&so=aprovar$/);
  await expect(lead.getByText("Tarefa aprovada.")).toBeVisible();
  await expect(lead.getByText("Nenhuma tarefa com este filtro.")).toBeVisible();
  await counters.getByRole("link", { name: "Mostrar todas" }).click();
  await expect(runTasks).toHaveCount(2);
  // O painel da tarefa (#719): abre ao lado da lista, com o foco no título, e os ajustes voltam com ele aberto.
  await lead.setViewportSize({ width: 1440, height: 900 });
  await runTasks.first().getByRole("link", { name: "Avisar os vizinhos" }).click();
  const panel = lead.getByTestId("task-panel");
  await expect(panel.getByRole("heading", { name: "Avisar os vizinhos" })).toBeFocused();
  await expect(panel).toContainText("Mutirão da praça");
  await expect(runTasks).toHaveCount(2);
  // O que foi digitado em uma tarefa, sem salvar, não passa para a outra.
  await panel.getByLabel("Prazo", { exact: true }).fill(day(9));
  await runTasks.getByRole("link", { name: "Pintar os bancos" }).click();
  await expect(panel.getByRole("heading", { name: "Pintar os bancos" })).toBeFocused();
  await expect(panel.getByLabel("Prazo", { exact: true })).toHaveValue(day(3));
  // Fechar devolve o foco ao cartão de onde a pessoa saiu.
  await panel.getByRole("link", { name: "Fechar" }).click();
  await expect(panel).toHaveCount(0);
  await expect(runTasks.getByRole("link", { name: "Pintar os bancos" })).toBeFocused();
  await runTasks.getByRole("link", { name: "Avisar os vizinhos" }).click();
  await expect(panel.getByRole("heading", { name: "Avisar os vizinhos" })).toBeFocused();
  await panel.getByLabel("Prazo", { exact: true }).fill(day(5));
  await panel.getByRole("button", { name: "Mudar prazo" }).click();
  await expect(lead).toHaveURL(/\/tarefas\?ok=due&aba=coordeno&tarefa=[0-9a-f-]{36}$/);
  await expect(panel).toContainText(day(5).split("-").toReversed().join("/"));
  await expect(panel.getByText("Atrasada", { exact: true })).toHaveCount(0);
  await panel.getByText("Mais ajustes").click();
  await panel.getByLabel("Novo subitem").fill("Imprimir o aviso");
  await panel.getByRole("button", { name: "Acrescentar subitem: Avisar os vizinhos" }).click();
  await expect(panel.getByTestId("checklist")).toContainText("0 de 1");
  await expectAccessible(lead, "painel da tarefa em coordeno");
  // No celular, a tarefa é a tela; voltar traz a lista.
  await lead.setViewportSize({ width: 390, height: 900 });
  await expect(panel).toBeVisible();
  await expect(runTasks.first()).toBeHidden();
  await panel.getByRole("link", { name: "Voltar para a lista" }).click();
  await expect(panel).toHaveCount(0);
  await expect(runTasks.first()).toBeVisible();
  await expect(runTasks.getByRole("link", { name: "Avisar os vizinhos" })).toBeFocused();
  // Sem o cartão na lista (o filtro o esconde), o foco vai para o título da tela.
  const cardHref = await runTasks.getByRole("link", { name: "Avisar os vizinhos" }).getAttribute("href");
  await lead.goto(`${cardHref}&so=atrasadas`);
  await expect(panel.getByRole("heading", { name: "Avisar os vizinhos" })).toBeFocused();
  await expect(runTasks).toHaveCount(0);
  await panel.getByRole("link", { name: "Voltar para a lista" }).click();
  await expect(lead.getByRole("heading", { level: 1 })).toBeFocused();
  // O responsável marca o subitem e inicia pelo painel, em Minhas.
  await member.setViewportSize({ width: 1440, height: 900 });
  await member.goto("/tarefas");
  // Os contadores em Minhas, no celular mais estreito.
  await rpcAs(ana, "create_team_task", { p_mission: other, p_title: "Buscar a tinta", p_description: null, p_assignee: beto.id, p_due: day(-1) });
  await member.setViewportSize({ width: 360, height: 800 });
  await member.reload();
  // Em 390, a primeira tarefa aparece sem rolar a página, com as missões em uma fila baixa (#846).
  await member.setViewportSize({ width: 390, height: 844 });
  const firstTask = member.getByTestId("my-task").first().getByRole("heading");
  await expect(firstTask).toHaveText("Buscar a tinta");
  await expect(firstTask).toBeInViewport({ ratio: 1 });
  await expect(card("Mutirão da praça").getByRole("link", { name: /^Ver no cronograma/ })).toBeHidden();
  await expectAccessible(member, "minhas primeira tela");
  // Em 360, um pedaço da segunda missão aparece: a fila mostra que continua para o lado.
  await member.setViewportSize({ width: 360, height: 800 });
  await expect(member.getByTestId("mission-card").nth(1)).toBeInViewport({ ratio: 0.1 });
  if (process.env.CAPTURAS_DIR) await member.screenshot({ path: `${process.env.CAPTURAS_DIR}/minhas-primeira-tela-360.png` });
  await member.getByRole("navigation", { name: "Mostrar só" }).getByRole("link", { name: "1 atrasada" }).click();
  await expect(member.getByTestId("my-task").getByRole("heading")).toHaveText(["Buscar a tinta"]);
  expect(await member.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(360);
  if (process.env.CAPTURAS_DIR) await member.screenshot({ path: `${process.env.CAPTURAS_DIR}/minhas-filtrada-360.png`, fullPage: true });
  await member.setViewportSize({ width: 1440, height: 900 });
  await member.goto("/tarefas");
  await mine(member, "Avisar os vizinhos").getByRole("link", { name: "Avisar os vizinhos" }).click();
  const own = member.getByTestId("task-panel");
  await expect(own.getByRole("heading", { name: "Avisar os vizinhos" })).toBeFocused();
  // Ao lado da lista, nunca embaixo dela: com as missões à esquerda (1440) e sem elas (1100).
  for (const width of [1440, 1100]) {
    await member.setViewportSize({ width, height: 900 });
    const [list, side] = [await mine(member, "Avisar os vizinhos").boundingBox(), await own.boundingBox()];
    expect(side!.x, `painel à direita em ${width}`).toBeGreaterThanOrEqual(list!.x + list!.width);
    expect(list!.width, `cartão legível em ${width}`).toBeGreaterThan(450);
  }
  await member.setViewportSize({ width: 1440, height: 900 });
  await own.getByRole("button", { name: "Imprimir o aviso" }).click();
  await expect(own.getByTestId("checklist")).toContainText("1 de 1");
  await own.getByRole("button", { name: "Iniciar: Avisar os vizinhos" }).click();
  await expect(own).toContainText("Fazendo");
  // O botão usado saiu da tela: o foco volta ao título do painel.
  await expect(own.getByRole("heading", { name: "Avisar os vizinhos" })).toBeFocused();
  await expect(own.getByRole("button", { name: "Mudar prazo" })).toHaveCount(0);
  await expectAccessible(member, "painel da tarefa em minhas");

  // "+ Nova tarefa" (#719): a missão, depois o formulário; a tarefa criada abre no painel.
  await lead.setViewportSize({ width: 1440, height: 900 });
  await lead.goto("/tarefas?aba=coordeno");
  await lead.getByRole("link", { name: "Nova tarefa", exact: true }).click();
  const creating = lead.getByTestId("new-task-panel");
  await expect(creating.getByRole("heading", { name: "Nova tarefa" })).toBeFocused();
  await expectAccessible(lead, "nova tarefa em coordeno missao");
  await creating.getByRole("link", { name: "Fechar" }).click();
  await expect(creating).toHaveCount(0);
  await expect(lead.getByRole("link", { name: "Nova tarefa", exact: true })).toBeFocused();
  await lead.getByRole("link", { name: "Nova tarefa", exact: true }).click();
  await creating.getByLabel("Missão").selectOption({ label: "Mutirão da praça" });
  await creating.getByRole("button", { name: "Continuar" }).click();
  await expect(creating).toContainText("Mutirão da praça");
  // Só os dois membros da equipe da missão; a líder deste cenário não tem nome legível.
  await expect(creating.getByLabel("Quem fica responsável").locator("option")).toHaveCount(3);
  await expect(creating.getByLabel("Quem fica responsável").locator("option", { hasText: "Beto Exemplo" })).toHaveCount(1);
  await expectAccessible(lead, "nova tarefa em coordeno formulario");
  await creating.getByLabel("Título").fill("Comprar luvas");
  await creating.getByLabel("Prazo", { exact: true }).fill(day(6));
  await creating.getByLabel("Quem fica responsável").selectOption({ label: "Beto Exemplo" });
  await creating.getByRole("button", { name: "Criar tarefa" }).click();
  await expect(lead).toHaveURL(/\/tarefas\?ok=create_task&aba=coordeno&tarefa=[0-9a-f-]{36}$/);
  await expect(panel.getByRole("heading", { name: "Comprar luvas" })).toBeFocused();
  await expect(panel).toContainText("Beto Exemplo");
  await expect(runTasks.getByRole("link", { name: "Comprar luvas" })).toBeVisible();
  // No celular, com um contador ligado: a criada volta sem ele, e o cartão dela está na lista.
  await lead.setViewportSize({ width: 390, height: 844 });
  await lead.goto("/tarefas?aba=coordeno&so=atrasadas");
  await lead.getByRole("link", { name: "Nova tarefa", exact: true }).click();
  await creating.getByLabel("Missão").selectOption({ label: "Mutirão da praça" });
  await creating.getByRole("button", { name: "Continuar" }).click();
  await creating.getByLabel("Título").fill("Comprar cola");
  await creating.getByLabel("Prazo", { exact: true }).fill(day(6));
  await creating.getByLabel("Quem fica responsável").selectOption({ label: "Beto Exemplo" });
  await creating.getByRole("button", { name: "Criar tarefa" }).click();
  await expect(panel.getByRole("heading", { name: "Comprar cola" })).toBeFocused();
  await panel.getByRole("link", { name: "Voltar para a lista" }).click();
  await expect(runTasks.getByRole("link", { name: "Comprar cola" })).toBeFocused();

  // Fora de qualquer equipe: nem aba, nem botão, nem nome da equipe.
  const outsider = await session(browser, fora);
  await outsider.goto("/tarefas?aba=coordeno");
  await expect(tabs(outsider)).toHaveCount(0);
  await expect(outsider.getByTestId("task-for-me")).toHaveCount(0);
  await expect(outsider.getByText(name)).toHaveCount(0);
});

test("a lista de equipes é compacta e tem busca; na equipe, as missões vêm primeiro (#675)", async ({ browser }) => {
  test.setTimeout(240_000);
  // Não é a hora: dois testes em paralelo no mesmo milissegundo achariam as equipes um do outro na busca.
  const stamp = crypto.randomUUID().slice(0, 8);
  const root = await createPerson("lista.raiz");
  await makeManager(root.id, "br");
  const ana = await createPerson("lista.ana", PARENT_PATH);
  const team = async (name: string) => (await (await rpcAs(root, "create_team", { p_parent: await unitId(PARENT_PATH), p_name: name })).json()) as string;
  const praca = await team(`Praça ${stamp}`);
  await team(`Feira ${stamp}`);
  expect((await rpcAs(root, "add_team_members", { p_team: praca, p_profiles: [ana.id] })).ok).toBe(true);
  expect((await rpcAs(root, "create_team_mission", { p_team: praca, p_title: "Limpeza", p_description: null, p_owner: ana.id, p_due: day(216) })).ok).toBe(true);

  const manager = await session(browser, root);
  await manager.goto("/coordenacao/equipes");
  const rows = manager.getByTestId("team-item");
  await expect(manager.getByTestId("new-team").getByLabel(/^Nome da equipe/)).toBeHidden();
  // Sem acento e sem caixa, sem JavaScript.
  await manager.getByLabel("Buscar equipe (nome ou unidade)").fill(`PRACA ${stamp}`);
  await manager.getByRole("button", { name: "Buscar" }).click();
  await expect(rows).toHaveCount(1);
  await expect(rows).toContainText("Missões abertas: 1");
  await expect(manager.getByText("Equipes encontradas: 1")).toBeVisible();
  await expectAccessible(manager, "lista de equipes");
  await manager.getByLabel("Buscar equipe (nome ou unidade)").fill("zzzz");
  await manager.getByRole("button", { name: "Buscar" }).click();
  await expect(manager.getByText("Nenhuma equipe encontrada.")).toBeVisible();
  await manager.getByRole("link", { name: "Limpar busca" }).click();
  await expect(manager).toHaveURL(/\/coordenacao\/equipes$/);
  await expectAccessible(manager, "lista completa de equipes");
  // A lista é paginada e o banco da suíte, compartilhado: as duas equipes daqui vêm pela busca.
  await manager.goto(`/coordenacao/equipes?q=${stamp}`);
  await expect(rows.filter({ hasText: `Feira ${stamp}` })).toHaveCount(1);
  await rows.filter({ hasText: `Praça ${stamp}` }).getByRole("link", { name: `Missões e tarefas: Praça ${stamp}` }).click();
  await expect(manager).toHaveURL(new RegExp(`/tarefas/equipes/${praca}$`));

  const member = await session(browser, ana);
  await member.goto(`/tarefas/equipes/${praca}`);
  const headings = await member.locator("main h2").allTextContents();
  expect(headings.indexOf("Missões")).toBeGreaterThanOrEqual(0);
  expect(headings.indexOf("Missões")).toBeLessThan(headings.indexOf("Colegas da equipe"));
  const sections = member.getByRole("navigation", { name: "Nesta equipe" });
  await expect(sections.getByRole("link")).toHaveText(["Missões", "Pessoas", "Linha do tempo"]);
  await expectAccessible(member, "lista: equipe por dentro");
});

test("para fazer agora: o cartão conta a entrega, leva às missões entre equipes e zera depois de aprovar (#678)", async ({ browser }) => {
  test.setTimeout(240_000);
  const stamp = Date.now();
  const root = await createPerson("agora.raiz");
  await makeManager(root.id, "br");
  const ana = await createPerson("agora.ana", PARENT_PATH);
  const beto = await createPerson("agora.beto", PARENT_PATH);
  const teamId = (await (await rpcAs(root, "create_team", { p_parent: await unitId(PARENT_PATH), p_name: `Equipe do agora ${stamp}` })).json()) as string;
  expect((await rpcAs(root, "add_team_members", { p_team: teamId, p_profiles: [ana.id, beto.id] })).ok).toBe(true);
  expect((await rpcAs(root, "set_team_lead", { p_team: teamId, p_profile: ana.id })).ok).toBe(true);
  const missionUuid = (await (await rpcAs(ana, "create_team_mission", { p_team: teamId, p_title: `Coleta ${stamp}`, p_description: null, p_owner: ana.id, p_due: day(247) })).json()) as string;
  const taskUuid = (await (await rpcAs(ana, "create_team_task", { p_mission: missionUuid, p_title: "Separar o lixo", p_description: null, p_assignee: beto.id, p_due: day(238) })).json()) as string;
  expect((await rpcAs(beto, "start_team_task", { p_task: taskUuid })).ok).toBe(true);
  expect((await rpcAs(beto, "deliver_team_task", { p_task: taskUuid })).ok).toBe(true);

  const manager = await session(browser, root);
  await manager.goto("/coordenacao/nacional");
  const pending = manager.getByTestId("pending");
  const card = pending.getByRole("link", { name: /^\d+ tarefas? entregues? para aprovar$/ });
  await expect(card).toBeVisible();
  await expectAccessible(manager, "agora: nacional");
  await card.click();
  await expect(manager).toHaveURL(/\/coordenacao\/missoes\?aprovar=1$/);
  // Com a busca: são 20 por página (#812), e a gestão nacional vê também as missões dos outros testes.
  await manager.goto(`/coordenacao/missoes?aprovar=1&q=${stamp}`);
  const row = manager.getByTestId("open-mission").filter({ hasText: `Coleta ${stamp}` });
  await expect(row).toContainText("Para aprovar: 1");
  await expect(row).toContainText(`Equipe do agora ${stamp}`);
  await expectAccessible(manager, "agora: missoes para aprovar");
  await row.getByRole("link", { name: `Coleta ${stamp}` }).click();
  await task(manager, "Separar o lixo").getByRole("button", { name: /^Aprovar/ }).click();
  await expect(manager.getByText("Tarefa aprovada.")).toBeVisible();
  await manager.goto(`/coordenacao/missoes?aprovar=1&q=${stamp}`);
  await expect(manager.getByTestId("open-mission").filter({ hasText: `Coleta ${stamp}` })).toHaveCount(0);
  await manager.goto(`/coordenacao/missoes?q=${stamp}`);
  const settled = manager.getByTestId("open-mission").filter({ hasText: `Coleta ${stamp}` });
  await expect(settled).toBeVisible();
  await expect(settled).not.toContainText("não aprovadas"); // sem tarefa pendente, a linha não traz número (#815)

  // A líder, sem papel de coordenação, chega lá pela aba Tarefas.
  const lead = await session(browser, ana);
  await lead.goto("/tarefas?aba=coordeno");
  await lead.getByRole("link", { name: "Ver as missões abertas de todas as equipes" }).click();
  await expect(lead.getByTestId("open-mission").filter({ hasText: `Coleta ${stamp}` })).toBeVisible();

  // Quem não coordena equipe nenhuma: a tela não existe.
  const plain = await session(browser, beto);
  expect((await plain.goto("/coordenacao/missoes"))?.status()).toBe(404);
});

test("tela da equipe: o botão aberto diz Fechar, o envio recusado guarda o digitado e equipe sem membros explica (#671)", async ({ browser }) => {
  test.setTimeout(240_000);
  const root = await createPerson("aberto.raiz", undefined, "Clara Coordena");
  await makeManager(root.id, "br");
  const ana = await createPerson("aberto.ana", PARENT_PATH);
  const teamId = (await (await rpcAs(root, "create_team", { p_parent: await unitId(PARENT_PATH), p_name: `Equipe vazia ${Date.now()}` })).json()) as string;
  const teamUrl = `/tarefas/equipes/${teamId}`;
  const empty = "Esta equipe ainda não tem membros.";

  // Sem ninguém na equipe, quem coordena pode ser o responsável pela missão (ADR 0019 §2, #684).
  const manager = await session(browser, root);
  await manager.goto(teamUrl);
  const newMission = manager.getByTestId("new-mission");
  await newMission.locator("summary").click();
  await expect(newMission).not.toContainText(empty);
  await expect(newMission.getByLabel("Responsável pela missão").locator("option")).toHaveText(["Escolha", "Eu (coordenação)"]);
  await newMission.getByLabel(/^Título/).fill("Abrir a equipe");
  await newMission.getByLabel("Prazo", { exact: true }).fill(day(35));
  await newMission.getByLabel("Responsável pela missão").selectOption({ label: "Eu (coordenação)" });
  await newMission.getByRole("button", { name: "Salvar missão" }).click();
  await expect(manager.getByText("Missão criada.")).toBeVisible();
  await expect(mission(manager, "Abrir a equipe")).toContainText("Responsável: Você (coordenação)");
  // A tarefa precisa de um membro: no lugar do seletor vazio, a explicação e o caminho para resolver.
  const firstTask = mission(manager, "Abrir a equipe").getByTestId("new-task");
  await expect(firstTask).toContainText(empty);
  await expect(firstTask.getByRole("link", { name: "Adicionar pessoas" })).toHaveAttribute("href", `/coordenacao/equipes/${teamId}`);
  await expect(firstTask.getByLabel("Quem fica responsável")).toHaveCount(0);
  await expectAccessible(manager, "equipe sem membros");

  // O envio recusado não apaga o que foi digitado; o mesmo envio completo passa e limpa o formulário e o aviso.
  expect((await rpcAs(root, "add_team_members", { p_team: teamId, p_profiles: [ana.id] })).ok).toBe(true);
  await manager.reload();
  await newMission.locator("summary").click();
  await newMission.getByLabel(/^Título/).fill("  a  ");
  await newMission.getByLabel("Descrição (opcional)").fill("Levar tinta e rolo.");
  await newMission.getByLabel("Prazo", { exact: true }).fill(day(35));
  await newMission.getByLabel("Responsável pela missão").selectOption(ana.id);
  await newMission.getByRole("button", { name: "Salvar missão" }).click();
  await expect(newMission.getByRole("alert")).toContainText("Não deu para fazer");
  await expect(newMission.getByLabel(/^Título/)).toHaveValue("  a  ");
  await expect(newMission.getByLabel("Descrição (opcional)")).toHaveValue("Levar tinta e rolo.");
  await expect(newMission.getByLabel("Prazo", { exact: true })).toHaveValue(day(35));
  // Sem responsável o navegador nem envia (#684).
  await expect(newMission.getByLabel("Responsável pela missão")).toHaveAttribute("required", "");
  await newMission.getByLabel("Responsável pela missão").selectOption(ana.id);
  await newMission.getByLabel(/^Título/).fill("Pintar a quadra");
  await newMission.getByRole("button", { name: "Salvar missão" }).click();
  await expect(manager.getByText("Missão criada.")).toBeVisible();
  await expect(manager.getByText("Não deu para fazer")).toHaveCount(0);
  // Quem é membro vê o nome de quem coordena: o `team_roster` inclui o responsável por missão.
  const member = await session(browser, ana);
  await member.goto(teamUrl);
  await expect(mission(member, "Abrir a equipe")).toContainText("Responsável: Clara Coordena");

  const card = mission(manager, "Pintar a quadra");
  const toggle = card.getByTestId("new-task").locator("summary");
  await expect(toggle).toHaveAccessibleName("Fechar Nova tarefa em Pintar a quadra");
  await expect(toggle).toHaveText(/× Fechar/, { useInnerText: true });
  const form = card.getByTestId("new-task");
  await expect(form.getByLabel("Quem fica responsável")).toHaveAttribute("required", "");
  await form.getByLabel("Quem fica responsável").selectOption(ana.id);
  await form.getByLabel(/^Título/).fill("  a  ");
  await form.getByLabel("Prazo", { exact: true }).fill(day(30));
  await form.getByRole("button", { name: "Criar tarefa" }).click();
  await expect(form.getByRole("alert")).toContainText("Não deu para fazer");
  await expect(form.getByLabel(/^Título/)).toHaveValue("  a  ");
  await form.getByLabel(/^Título/).fill("Comprar tinta");
  await form.getByRole("button", { name: "Criar tarefa" }).click();
  await expect(manager.getByText("Tarefa criada.")).toBeVisible();
  await expect(manager.getByText("Não deu para fazer")).toHaveCount(0);
  await expect(form.getByLabel(/^Título/)).toHaveValue("");
  // Criada a tarefa, o formulário volta recolhido, como antes.
  await expect(toggle).toHaveAccessibleName("Nova tarefa em Pintar a quadra");
  await expect(toggle).not.toHaveText(/Fechar/, { useInnerText: true });

  // A missão fica e a equipe esvazia: o formulário de tarefa também explica.
  expect((await rpcAs(root, "remove_team_member", { p_team: teamId, p_profile: ana.id })).ok).toBe(true);
  await manager.reload();
  await toggle.click();
  await expect(form).toContainText(empty);
  await expect(form.getByLabel("Quem fica responsável")).toHaveCount(0);
});

/** Uma missão aberta numa equipe com a pessoa como membro e líder. */
async function teamWithMission(tag: string): Promise<{ ana: Person; teamId: string }> {
  const root = await createPerson(`${tag}.raiz`);
  await makeManager(root.id, "br");
  const ana = await createPerson(`${tag}.ana`, PARENT_PATH);
  const teamId = (await (await rpcAs(root, "create_team", { p_parent: await unitId(PARENT_PATH), p_name: `Equipe ${tag} ${Date.now()}` })).json()) as string;
  expect((await rpcAs(root, "add_team_members", { p_team: teamId, p_profiles: [ana.id] })).ok).toBe(true);
  expect((await rpcAs(root, "set_team_lead", { p_team: teamId, p_profile: ana.id })).ok).toBe(true);
  expect((await rpcAs(ana, "create_team_mission", { p_team: teamId, p_title: "Mural", p_description: null, p_owner: ana.id, p_due: day(278) })).ok).toBe(true);
  return { ana, teamId };
}

test("Tarefa para mim: a recusa guarda o digitado, a falha de rede também, e dois toques criam uma tarefa só (#684)", async ({ browser }) => {
  test.setTimeout(240_000);
  const { ana } = await teamWithMission("paramim");
  const page = await session(browser, ana);
  await page.goto("/tarefas");
  const form = page.getByTestId("task-for-me");
  await form.locator("summary").click();
  const title = form.getByLabel(/^Título/);
  const save = form.locator('button[type="submit"]');
  await title.fill("  a  ");
  await form.getByLabel("Prazo", { exact: true }).fill(day(269));
  await save.click();
  await expect(form.getByRole("alert")).toContainText("Não deu para fazer");
  await expect(title).toHaveValue("  a  ");
  await expect(form.getByLabel("Prazo", { exact: true })).toHaveValue(day(269));

  // Sem rede: avisa e não perde nada.
  await title.fill("Separar os pincéis");
  await page.route("**/tarefas", (route) => (route.request().method() === "POST" ? route.abort() : route.continue()));
  await save.click();
  await expect(form.getByRole("alert")).toContainText("Não deu certo agora");
  await expect(title).toHaveValue("Separar os pincéis");
  await page.unroute("**/tarefas");

  // Conexão lenta: o botão trava, e insistir não cria a segunda tarefa.
  let posts = 0;
  await page.route("**/tarefas", async (route) => {
    if (route.request().method() === "POST") {
      posts += 1;
      await new Promise((resolve) => setTimeout(resolve, 1500));
    }
    await route.continue();
  });
  await save.click();
  await expect(save).toBeDisabled();
  await save.click({ force: true });
  await expect(page.getByText("Tarefa criada.")).toBeVisible();
  expect(posts).toBe(1);
  await expect(mine(page, "Separar os pincéis")).toHaveCount(1);
  await expect(title).toHaveValue("");
});

test("o título só com espaços para no navegador, e o formulário zera mesmo se outra tarefa sai da lista no mesmo envio (#684)", async ({ browser }) => {
  test.setTimeout(240_000);
  const { ana, teamId } = await teamWithMission("chave");
  const missionUuid = await missionId(teamId);
  const old = (await (await rpcAs(ana, "create_team_task", { p_mission: missionUuid, p_title: "Sai da lista", p_description: null, p_assignee: ana.id, p_due: day(269) })).json()) as string;
  const page = await session(browser, ana);
  await page.goto("/tarefas");
  await expect(mine(page, "Sai da lista")).toHaveCount(1);
  const form = page.getByTestId("task-for-me");
  await form.locator("summary").click();
  const title = form.getByLabel(/^Título/);
  await title.fill("   ");
  expect(await title.evaluate((el: HTMLInputElement) => el.validity.patternMismatch)).toBe(true);
  await title.fill("Entra na lista");
  await form.getByLabel("Prazo", { exact: true }).fill(day(269));
  expect((await rpcAs(ana, "cancel_team_task", { p_task: old })).ok).toBe(true);
  await form.getByRole("button", { name: "Criar tarefa" }).click();
  await expect(mine(page, "Entra na lista")).toHaveCount(1);
  await expect(mine(page, "Sai da lista")).toHaveCount(0);
  await expect(title).toHaveValue("");

  // O mesmo atributo na tela da equipe.
  await page.goto(`/tarefas/equipes/${teamId}`);
  await expect(mission(page, "Mural").getByTestId("new-task").locator('input[name="titulo"]')).toHaveAttribute("pattern", ".*\\S.*");
});

test("sem JavaScript: a recusa volta com o aviso e o formulário aberto, e o envio certo cria a tarefa (#684)", async ({ browser }) => {
  test.setTimeout(240_000);
  const { ana, teamId } = await teamWithMission("semjs");
  const signedIn = await session(browser, ana);
  const context = await browser.newContext({ javaScriptEnabled: false, storageState: await signedIn.context().storageState() });
  const page = await context.newPage();
  await page.goto(`/tarefas/equipes/${teamId}`);
  const form = mission(page, "Mural").getByTestId("new-task");
  await form.locator("summary").click();
  await form.getByLabel("Quem fica responsável").selectOption(ana.id);
  await form.getByLabel(/^Título/).fill("  a  ");
  await form.getByLabel("Prazo", { exact: true }).fill(day(269));
  await form.getByRole("button", { name: "Criar tarefa" }).click();
  await expect(page).toHaveURL(/\?erro=text/);
  await expect(page.getByRole("alert").filter({ hasText: "Não deu para fazer" })).toBeVisible();
  await form.getByLabel("Quem fica responsável").selectOption(ana.id);
  await form.getByLabel(/^Título/).fill("Lixar o muro");
  await form.getByLabel("Prazo", { exact: true }).fill(day(269));
  await form.getByRole("button", { name: "Criar tarefa" }).click();
  await expect(page).toHaveURL(/\?ok=create_task/);
  await expect(task(page, "Lixar o muro")).toHaveCount(1);

  await page.goto("/tarefas");
  const forMe = page.getByTestId("task-for-me");
  await forMe.locator("summary").click();
  await forMe.getByLabel(/^Título/).fill("Buscar as tintas");
  await forMe.getByLabel("Prazo", { exact: true }).fill(day(269));
  await forMe.getByRole("button", { name: "Criar tarefa" }).click();
  await expect(page.getByText("Tarefa criada.")).toBeVisible();
  await expect(mine(page, "Buscar as tintas")).toHaveCount(1);
});

test("duas coordenações: equipes e novidades abrem no escopo de onde se veio, com o submenu e a trilha (#661)", async ({ browser, baseURL }) => {
  test.setTimeout(240_000);
  const stamp = Date.now();
  const two = await createPerson("escopo.duas");
  await makeManager(two.id, "br.sp");
  await makeManager(two.id, "br.rj");
  const create = async (path: string, name: string) => {
    const res = await rpcAs(two, "create_team", { p_parent: await unitId(path), p_name: name });
    expect(res.ok, name).toBe(true);
  };
  await create("br.sp", `Recorte SP ${stamp}`);
  await create("br.rj", `Recorte RJ ${stamp}`);

  const page = await session(browser, two);
  const current = page.getByTestId("scope-nav").locator("[aria-current]");
  await page.goto("/coordenacao/estadual/sp");
  await page.getByTestId("command-groups").getByRole("link", { name: "Equipes, missões e tarefas" }).click();
  await expect(page).toHaveURL(`${baseURL}/coordenacao/equipes?escopo=estadual/sp`);
  await expect(current).toHaveText("Coordenação estadual · SP");
  await expect(page.getByTestId("scope-nav-all")).toHaveCount(0);
  await expectAccessible(page, "escopo: equipes SP");

  // A busca fica no recorte. É por ela que o teste acha a equipe: a lista é paginada e o banco da suíte, compartilhado.
  await page.getByRole("searchbox").fill(`${stamp}`);
  await page.getByRole("search").getByRole("button").click();
  await expect(page).toHaveURL(/escopo=estadual(%2F|\/)sp/);
  await expect(page.getByTestId("team-item")).toHaveCount(1);
  await expect(page.getByTestId("team-item").filter({ hasText: `Recorte SP ${stamp}` })).toBeVisible();

  // A trilha volta à tela do escopo.
  await page.getByTestId("trail").getByRole("link", { name: "Coordenação" }).click();
  await expect(page).toHaveURL(`${baseURL}/coordenacao/estadual/sp`);

  // Sem escopo, ou com um que não é da pessoa: a união, como antes.
  for (const url of [`/coordenacao/equipes?q=${stamp}`, `/coordenacao/equipes?escopo=estadual/mg&q=${stamp}`]) {
    await page.goto(url);
    for (const uf of ["SP", "RJ"]) await expect(page.getByTestId("team-item").filter({ hasText: `Recorte ${uf} ${stamp}` })).toBeVisible();
    await expect(current).toHaveCount(0);
    await expect(page.getByTestId("scope-nav-all")).toBeVisible();
  }

  // Espera: só quem está na coordenação escolhida, e a confirmação continua no recorte.
  for (const [tag, path, uf] of [["escopo.sp", "br.sp", "SP"], ["escopo.rj", "br.rj", "RJ"]] as const) {
    const person = await createPerson(tag, path, `Espera ${uf} ${stamp}`);
    const res = await admin(`/rest/v1/profiles?id=eq.${person.id}`, { method: "PATCH", headers: { Prefer: "return=minimal" }, body: JSON.stringify({ access_status: "waitlisted" }) });
    expect(res.ok).toBe(true);
  }
  await page.goto("/coordenacao/estadual/sp");
  await page.getByTestId("command-groups").getByRole("link", { name: "Pessoas esperando liberação" }).click();
  await expect(page).toHaveURL(`${baseURL}/coordenacao/espera?escopo=estadual/sp`);
  await expect(current).toHaveText("Coordenação estadual · SP");
  const waiting = page.getByTestId("waitlist-entry");
  await expect(waiting.filter({ hasText: `Espera SP ${stamp}` })).toBeVisible();
  await expect(waiting.filter({ hasText: `Espera RJ ${stamp}` })).toHaveCount(0);
  await expectAccessible(page, "escopo: espera SP");
  await page.getByRole("link", { name: `Bloquear: Espera SP ${stamp}` }).click();
  await expect(page).toHaveURL(/escopo=estadual(%2F|\/)sp/);
  await waiting.filter({ hasText: `Espera SP ${stamp}` }).getByRole("button").click();
  await expect(page).toHaveURL(/feito=bloqueado&escopo=estadual(%2F|\/)sp/);

  await page.goto("/coordenacao/mapa?escopo=estadual/rj");
  await expect(current).toHaveText("Coordenação estadual · RJ");
  await expectAccessible(page, "escopo: mapa RJ");
  await expect(page.getByTestId("trail")).toContainText("Mapa");
  await page.getByRole("link", { name: "Ver de todas as coordenações" }).click();
  await expect(page).toHaveURL(`${baseURL}/coordenacao/mapa`);
  await expect(page.getByRole("link", { name: "Ver de todas as coordenações" })).toHaveCount(0);

  // Uma pessoa ativa em cada estado, para a busca por nome.
  for (const [tag, path, uf] of [["escopo.ativo.sp", "br.sp", "SP"], ["escopo.ativo.rj", "br.rj", "RJ"]] as const) await createPerson(tag, path, `Ativa ${uf} ${stamp}`);
  // Pessoas: a busca por nome fica no recorte; o mapa de um estado sem área desenhada avisa em vez de mostrar "< 5".
  await page.goto("/coordenacao/estadual/rj");
  await page.getByTestId("command-groups").getByRole("link", { name: "Buscar pessoas" }).click();
  await expect(page).toHaveURL(`${baseURL}/coordenacao/pessoas?escopo=estadual/rj`);
  // No recorte, a tela avisa que o e-mail exato não segue o recorte (sugestão do #691).
  await expect(page.locator("#people-query-help")).toContainText("Ela também cobre todas as suas coordenações.");
  await page.locator("#people-query").fill(`${stamp}`);
  await page.getByRole("button", { name: "Buscar pessoas" }).click();
  const results = page.getByTestId("person-result");
  await expect(results.filter({ hasText: `Ativa RJ ${stamp}` })).toBeVisible();
  await expect(results.filter({ hasText: `Ativa SP ${stamp}` })).toHaveCount(0);
  await expectAccessible(page, "escopo: pessoas RJ");
  await page.goto("/coordenacao/pessoas");
  await expect(page.locator("#people-query-help")).not.toContainText("cobre todas as suas coordenações");
  await page.goto("/coordenacao/mapa?escopo=estadual/rj");
  await expect(page.getByText("O mapa por enquanto cobre só")).toBeVisible();
  await expect(page.getByTestId("map-rmsp")).toHaveCount(0);

  // Novidades: publica dentro do recorte e continua nele.
  await page.goto("/coordenacao/estadual/sp");
  await page.getByTestId("command-groups").getByRole("link", { name: "Novidades da página inicial" }).click();
  await expect(page).toHaveURL(`${baseURL}/coordenacao/novidades?escopo=estadual/sp`);
  await expect(page.locator("#news-unit option").filter({ hasText: "Rio de Janeiro" })).toHaveCount(0);
  await page.getByTestId("create").locator("summary").click(); // B4: recolhido
  await page.locator("#news-title").fill(`Aviso ${stamp}`);
  await page.locator("#news-body").fill("Texto do aviso fictício.");
  await page.getByRole("button", { name: "Publicar" }).click();
  await expect(page).toHaveURL(/ok=publicada&escopo=estadual(%2F|\/)sp/);
  const item = page.getByTestId("news-admin-item").filter({ hasText: `Aviso ${stamp}` });
  await expect(item).toBeVisible();
  await expect(page.getByTestId("trail")).toContainText("Novidades");
  // No celular, a coordenação ativa aparece inteira no submenu, ao abrir e ao estreitar a janela.
  await page.setViewportSize({ width: 390, height: 844 });
  await expect(current).toBeInViewport({ ratio: 1 });
  await page.reload();
  await expect(current).toBeInViewport({ ratio: 1 });
  await page.setViewportSize({ width: 1280, height: 720 });
  await expectAccessible(page, "escopo: novidades SP");
  await page.goto("/coordenacao/novidades?escopo=estadual/rj");
  await expect(item).toHaveCount(0);
  await page.goto("/coordenacao/novidades");
  await expect(item).toBeVisible();
});

test("lista de equipes paginada: 20 por página, a que tem entrega para aprovar na primeira, busca volta ao começo (#677)", async ({ browser, baseURL }) => {
  test.setTimeout(240_000);
  const stamp = Date.now();
  const root = await createPerson("pagina.raiz");
  await makeManager(root.id, "br.rj");
  const parent = await unitId("br.rj");
  for (let n = 1; n <= 32; n += 1) {
    expect((await rpcAs(root, "create_team", { p_parent: parent, p_name: `Pag ${stamp} ${String(n).padStart(2, "0")}` })).ok).toBe(true);
  }
  const page = await session(browser, root);
  await page.goto(`/coordenacao/equipes?q=${stamp}`);
  const items = page.getByTestId("team-item");
  await expect(items).toHaveCount(20);
  await expect(page.getByText(`Equipes encontradas: 32`)).toBeVisible();
  const pager = page.getByRole("navigation", { name: "Páginas de equipes", exact: true });
  await expect(pager).toContainText("Página 1 de 2");
  // No topo também: no celular o fim da lista fica longe (#677).
  await expect(page.getByRole("navigation", { name: "Páginas de equipes, no topo" }).getByRole("link", { name: "Próxima" })).toBeVisible();
  await expectAccessible(page, "escopo: equipes paginadas");
  await pager.getByRole("link", { name: "Próxima" }).click();
  await expect(page).toHaveURL(`${baseURL}/coordenacao/equipes?q=${stamp}&pagina=2`);
  await expect(items).toHaveCount(12);
  await expect(items.filter({ hasText: `Pag ${stamp} 32` })).toBeVisible();
  await pager.getByRole("link", { name: "Anterior" }).click();
  await expect(items).toHaveCount(20);
});

test("missões abertas paginadas: 20 por página, busca por missão e por equipe, e o filtro das entregas guarda a busca (#812)", async ({ browser, baseURL }) => {
  test.setTimeout(240_000);
  // Em letras: a busca por "05" casava com a hora em milissegundos, e o teste falhava em certos horários.
  const stamp = uniqueLetters(10);
  const root = await createPerson("missoes.raiz");
  await makeManager(root.id, "br");
  const ana = await createPerson("missoes.ana", PARENT_PATH);
  const teamName = `Equipe das páginas ${stamp}`;
  const teamId = (await (await rpcAs(root, "create_team", { p_parent: await unitId(PARENT_PATH), p_name: teamName })).json()) as string;
  expect((await rpcAs(root, "add_team_members", { p_team: teamId, p_profiles: [ana.id] })).ok).toBe(true);
  let last = "";
  for (let n = 1; n <= 23; n += 1) {
    const made = await rpcAs(root, "create_team_mission", { p_team: teamId, p_title: `Mutirão ${String(n).padStart(2, "0")}`, p_description: null, p_owner: ana.id, p_due: day(100 + n) });
    expect(made.ok).toBe(true);
    last = (await made.json()) as string;
  }
  // A de prazo mais distante tem uma entrega: sobe para o começo da lista.
  const taskUuid = (await (await rpcAs(root, "create_team_task", { p_mission: last, p_title: "Levar as luvas", p_description: null, p_assignee: ana.id, p_due: day(90) })).json()) as string;
  for (const step of ["start_team_task", "deliver_team_task"]) expect((await rpcAs(ana, step, { p_task: taskUuid })).ok).toBe(true);

  const page = await session(browser, root);
  await page.goto("/coordenacao/missoes");
  await page.getByLabel("Buscar missão, equipe ou unidade").fill(`paginas ${stamp}`);
  await page.getByRole("button", { name: "Buscar" }).click();
  const items = page.getByTestId("open-mission");
  await expect(items).toHaveCount(20);
  await expect(page.getByText("Missões encontradas: 23")).toBeVisible();
  await expect(items.first()).toContainText("Mutirão 23");
  await expect(items.first()).toContainText("Para aprovar: 1");
  const pager = page.getByRole("navigation", { name: "Páginas de missões", exact: true });
  await expect(pager).toContainText("Página 1 de 2");
  // Altura da lista de 20 no celular (#815): hoje perto de 2.200 px, contra 4.540 nos cartões antigos. A folga é para uma linha que quebre.
  await page.setViewportSize({ width: 390, height: 900 });
  const list = page.getByRole("list").filter({ has: items.first() });
  expect((await list.boundingBox())!.height).toBeLessThan(2700);
  await expectAccessible(page, "missoes paginadas");
  await pager.getByRole("link", { name: "Próxima" }).click();
  await expect(page).toHaveURL(`${baseURL}/coordenacao/missoes?q=paginas+${stamp}&pagina=2`);
  await expect(items).toHaveCount(3);
  await expectAccessible(page, "missoes segunda pagina");

  // O filtro guarda a busca e volta ao começo; limpar a busca guarda o filtro.
  await page.getByRole("link", { name: "Só com entrega para aprovar" }).click();
  await expect(page).toHaveURL(`${baseURL}/coordenacao/missoes?aprovar=1&q=paginas+${stamp}`);
  await expect(items).toHaveCount(1);
  await expectAccessible(page, "missoes busca e filtro");
  await page.getByLabel("Buscar missão, equipe ou unidade").fill(`mutirao 05 ${stamp}`);
  await page.getByRole("button", { name: "Buscar" }).click();
  await expect(page.getByText("Nenhuma missão com entrega para aprovar nesta busca.")).toBeVisible();
  await expectAccessible(page, "missoes sem resultado");
  await page.getByRole("link", { name: "Todas", exact: true }).click();
  await expect(items).toHaveCount(1);
  await expect(items).toContainText("Mutirão 05");
});

async function missionId(teamId: string): Promise<string> {
  const [row] = await (await admin(`/rest/v1/team_missions?unit_id=eq.${teamId}&select=id`)).json();
  return row.id;
}

test("o Início mostra as equipes com as tarefas abertas e leva à tarefa em um clique; sem equipe, uma frase (#540)", async ({ browser }) => {
  test.setTimeout(180_000);
  const root = await createPerson("raiz-inicio");
  await makeManager(root.id, "br");
  const ana = await createPerson("ana-inicio", PARENT_PATH);
  const sozinha = await createPerson("sozinha-inicio", PARENT_PATH);
  const name = `Equipe do início ${Date.now()}`;
  const teamId = (await (await rpcAs(root, "create_team", { p_parent: await unitId(PARENT_PATH), p_name: name })).json()) as string;
  expect((await rpcAs(root, "add_team_members", { p_team: teamId, p_profiles: [ana.id] })).ok).toBe(true);
  const missionUuid = (await (await rpcAs(root, "create_team_mission", { p_team: teamId, p_title: "Feira", p_description: null, p_owner: root.id, p_due: day(125) })).json()) as string;
  for (const [title, due] of [["Montar a banca", day(118)], ["Trazer as mesas", day(116)], ["Fazer os cartazes", day(120)], ["Guardar o troco", day(123)]]) {
    expect((await rpcAs(root, "create_team_task", { p_mission: missionUuid, p_title: title, p_description: null, p_assignee: ana.id, p_due: due })).ok).toBe(true);
  }

  const page = await session(browser, ana);
  await page.goto("/inicio");
  const block = page.getByTestId("home-teams");
  await expect(block.getByRole("heading", { name: "Minha equipe", exact: true })).toBeVisible();
  await expect(block.getByRole("heading", { name })).toBeVisible();
  await expect(block).toContainText("4 tarefas abertas com você");
  // As três mais próximas pelo prazo; a quarta fica no link da equipe.
  await expect(block.getByTestId("home-task")).toHaveText([/Trazer as mesas/, /Montar a banca/, /Fazer os cartazes/]);
  await expect(block.getByRole("link", { name: "Ver as 4 tarefas na equipe" })).toBeVisible();
  await expectAccessible(page, "início com equipe");
  await block.getByRole("link", { name: "Trazer as mesas" }).click();
  // Cai no cartão da própria tarefa, pela âncora.
  await expect(page).toHaveURL(new RegExp(`/tarefas/equipes/${teamId}#tarefa-[0-9a-f-]+$`));
  const anchor = new URL(page.url()).hash.slice(1);
  await expect(page.locator(`[id="${anchor}"]`)).toContainText("Trazer as mesas");
  await expect(page.locator(`[id="${anchor}"]`)).toBeInViewport();

  const alone = await session(browser, sozinha);
  await alone.goto("/inicio");
  // Sem equipe, o título fica no singular, como o de quem tem uma.
  await expect(alone.getByTestId("home-teams").getByRole("heading", { name: "Minha equipe", exact: true })).toBeVisible();
  await expect(alone.getByTestId("home-teams")).toContainText("Você ainda não está em uma equipe.");
  await expect(alone.getByTestId("home-teams").getByRole("link")).toHaveCount(0);
});

test("proposta de tarefa: o membro propõe, a líder aceita com responsável e prazo ou recusa; o colega não vê (#704)", async ({ browser }) => {
  test.setTimeout(240_000);
  const stamp = Date.now();
  const root = await createPerson("proposta.raiz");
  await makeManager(root.id, "br");
  const ana = await createPerson("proposta.ana", PARENT_PATH, `Ana Fictícia ${stamp}`);
  const beto = await createPerson("proposta.beto", PARENT_PATH, `Beto Fictício ${stamp}`);
  const caio = await createPerson("proposta.caio", PARENT_PATH, `Caio Fictício ${stamp}`);
  const created = await rpcAs(root, "create_team", { p_parent: await unitId(PARENT_PATH), p_name: `Equipe das propostas ${stamp}` });
  expect(created.ok).toBe(true);
  const teamId = (await created.json()) as string;
  expect((await rpcAs(root, "add_team_members", { p_team: teamId, p_profiles: [ana.id, beto.id, caio.id] })).ok).toBe(true);
  expect((await rpcAs(root, "set_team_lead", { p_team: teamId, p_profile: ana.id })).ok).toBe(true);
  expect((await rpcAs(ana, "create_team_mission", { p_team: teamId, p_title: "Mapa do bairro", p_description: null, p_owner: ana.id, p_due: day(19) })).ok).toBe(true);
  const teamUrl = `/tarefas/equipes/${teamId}`;

  const shot = async (page: Page, name: string) => {
    await expectAccessible(page, name);
    const dir = process.env.CAPTURAS_DIR;
    if (!dir) return;
    for (const width of [390, 1440]) {
      await page.setViewportSize({ width, height: 900 });
      await page.screenshot({ path: `${dir}/${name}-${width}.png`, fullPage: true });
    }
    await page.setViewportSize({ width: 390, height: 900 });
  };
  const propose = async (page: Page, title: string) => {
    const form = mission(page, "Mapa do bairro").getByTestId("new-proposal");
    if ((await form.getAttribute("open")) === null) await form.locator("summary").click();
    await form.getByLabel(/^Título/).fill(title);
    await form.getByRole("button", { name: "Enviar proposta" }).click();
    await expect(page.getByTestId("proposal").filter({ hasText: title })).toBeVisible();
  };

  const member = await session(browser, beto);
  await member.setViewportSize({ width: 390, height: 900 });
  await member.goto(teamUrl);
  await mission(member, "Mapa do bairro").getByTestId("new-proposal").locator("summary").click();
  await shot(member, "20-propor");
  await propose(member, "Mapear escolas");
  await propose(member, "Mapear praças");
  await expect(member.getByTestId("proposal").first()).toContainText("Aguardando a coordenação.");
  await expect(member.getByRole("button", { name: /^Recusar/ })).toHaveCount(0);
  await shot(member, "21-autor-esperando");
  // Com proposta pendente, o andamento continua aparecendo (#719), para quem propôs e para quem conduz.
  for (const person of [beto, ana]) {
    const tasksPage = await session(browser, person);
    await tasksPage.goto("/tarefas");
    await expect(tasksPage.getByTestId("mission-card").filter({ hasText: "Mapa do bairro" })).toContainText("Ainda sem tarefas");
    await expect(tasksPage.getByText("Não foi possível carregar o andamento.")).toHaveCount(0);
  }

  const colleague = await session(browser, caio);
  await colleague.goto(teamUrl);
  await expect(mission(colleague, "Mapa do bairro")).toBeVisible();
  await expect(colleague.getByTestId("proposal")).toHaveCount(0);

  const lead = await session(browser, ana);
  await lead.setViewportSize({ width: 390, height: 900 });
  await lead.goto(teamUrl);
  await expect(mission(lead, "Mapa do bairro").getByTestId("new-proposal")).toHaveCount(0);
  await shot(lead, "22-lider-decide");
  const schools = lead.getByTestId("proposal").filter({ hasText: "Mapear escolas" });
  await schools.getByLabel("Quem fica responsável").selectOption(beto.id);
  await schools.getByLabel("Prazo", { exact: true }).fill(day(14));
  await schools.getByRole("button", { name: "Aceitar" }).click();
  await expect(lead.getByText("Proposta aceita.")).toBeVisible();
  await expect(task(lead, "Mapear escolas")).toContainText("A fazer");
  await lead.getByTestId("proposal").filter({ hasText: "Mapear praças" }).getByRole("button", { name: /^Recusar/ }).click();
  await expect(lead.getByText("Proposta recusada.")).toBeVisible();
  await expect(lead.getByTestId("proposal")).toHaveCount(0);

  await member.goto(teamUrl);
  await expect(task(member, "Mapear escolas")).toContainText("A fazer");
  await expect(member.getByTestId("proposal")).toHaveCount(0);
  await member.goto(`${teamUrl}/linha-do-tempo`);
  await expect(member.getByText("Proposta recusada").first()).toBeVisible();
  await shot(member, "23-linha-do-tempo");
  // O colega não fica sabendo quem propôs nem quem teve a proposta recusada.
  await colleague.goto(`${teamUrl}/linha-do-tempo`);
  await expect(colleague.getByText("Proposta aceita").first()).toBeVisible();
  await expect(colleague.getByText("Tarefa proposta")).toHaveCount(0);
  await expect(colleague.getByText("Proposta recusada")).toHaveCount(0);
});

test("subitens (ADR 0025): a líder monta a lista, o responsável marca, o quadro mostra 2/3 e entregar pede confirmação", async ({ browser }) => {
  test.setTimeout(240_000);
  const root = await createPerson("sub.raiz");
  await makeManager(root.id, "br");
  const ana = await createPerson("sub.ana", PARENT_PATH, "Ana Exemplo");
  const beto = await createPerson("sub.beto", PARENT_PATH, "Beto Exemplo");
  const teamId = (await (await rpcAs(root, "create_team", { p_parent: await unitId(PARENT_PATH), p_name: `Equipe dos subitens ${Date.now()}` })).json()) as string;
  expect((await rpcAs(root, "add_team_members", { p_team: teamId, p_profiles: [ana.id, beto.id] })).ok).toBe(true);
  expect((await rpcAs(root, "set_team_lead", { p_team: teamId, p_profile: ana.id })).ok).toBe(true);
  const missionUuid = (await (await rpcAs(ana, "create_team_mission", { p_team: teamId, p_title: "Campanha de doação", p_description: null, p_owner: ana.id, p_due: day(98) })).json()) as string;
  expect((await rpcAs(ana, "create_team_task", { p_mission: missionUuid, p_title: "Divulgar nas redes", p_description: null, p_assignee: beto.id, p_due: day(69) })).ok).toBe(true);
  const teamUrl = `/tarefas/equipes/${teamId}`;

  // A líder acrescenta três subitens em "Ajustar tarefa".
  const lead = await session(browser, ana);
  await lead.goto(teamUrl);
  for (const title of ["Instagram", "Facebook", "WhatsApp"]) {
    const adjust = byTitle(lead, "team-task", "Divulgar nas redes").getByTestId("adjust-task");
    if ((await adjust.getAttribute("open")) === null) await adjust.locator("summary").first().click();
    await adjust.getByLabel("Novo subitem (1 a 120 letras)").fill(title);
    await adjust.getByRole("button", { name: "Acrescentar subitem: Divulgar nas redes" }).click();
    await expect(lead.getByRole("status")).toHaveText("Subitem acrescentado.");
  }
  await expect(byTitle(lead, "team-task", "Divulgar nas redes").getByTestId("checklist")).toContainText("0 de 3 subitens feitos");

  // O responsável marca dois, pelo teclado; o estado vai em aria-pressed e em texto.
  const member = await session(browser, beto);
  await member.goto(teamUrl);
  for (const title of ["Instagram", "WhatsApp"]) {
    const box = byTitle(member, "team-task", "Divulgar nas redes").getByTestId("checklist").getByRole("button", { name: title });
    await box.focus();
    await member.keyboard.press("Enter");
    await expect(member.getByRole("status")).toHaveText("Subitem atualizado.");
  }
  const list = byTitle(member, "team-task", "Divulgar nas redes").getByTestId("checklist");
  await expect(list).toContainText("2 de 3 subitens feitos");
  await expect(list.getByRole("button", { name: "Instagram" })).toHaveAttribute("aria-pressed", "true");
  await expect(list.getByRole("button", { name: "Facebook" })).toHaveAttribute("aria-pressed", "false");
  await expectAccessible(member, "subitens na equipe");

  // O quadro mostra o progresso curto, com a frase para leitor de tela.
  await member.goto(`${teamUrl}/missoes/${missionUuid}`);
  await expect(byTitle(member, "column-todo", "Divulgar nas redes").getByTestId("items-badge")).toContainText("2/3");
  await expect(byTitle(member, "column-todo", "Divulgar nas redes").getByTestId("items-badge")).toContainText("2 de 3 subitens feitos");

  // Entregar com um subitem aberto pede confirmação, mas não bloqueia (T4).
  await member.goto(teamUrl);
  await byTitle(member, "team-task", "Divulgar nas redes").getByRole("button", { name: "Iniciar: Divulgar nas redes" }).click();
  const confirm = byTitle(member, "team-task", "Divulgar nas redes").getByTestId("deliver-confirm");
  await confirm.locator("summary").click();
  await expect(confirm).toContainText("Subitens abertos: 1.");
  await expectAccessible(member, "entregar com subitem aberto");
  await confirm.getByRole("button", { name: "Entregar mesmo assim: Divulgar nas redes" }).click();
  await expect(member.getByRole("status")).toHaveText("Tarefa entregue para aprovação.");

  // A linha do tempo registra as marcas (T3).
  await lead.goto(`${teamUrl}/linha-do-tempo`);
  await expect(lead.getByText("Subitem marcado como feito").first()).toBeVisible();
  await expect(lead.getByText("Subitem: WhatsApp")).toBeVisible();
});

const templateTask = (page: Page, title: string) => page.getByTestId("template-task").filter({ has: page.getByRole("heading", { name: title, exact: true }) });

test("modelos de missão (ADR 0025): a gestão estadual monta e compartilha; a líder abaixo só lê; outro estado não vê; arquivar tira da lista", async ({ browser }) => {
  test.setTimeout(240_000);
  const root = await createPerson("mod.raiz");
  await makeManager(root.id, "br");
  const est = await createPerson("mod.est");
  await makeManager(est.id, "br.sp");
  const other = await createPerson("mod.mg");
  await makeManager(other.id, "br.mg");
  const ana = await createPerson("mod.ana", PARENT_PATH, "Ana Exemplo");
  const teamId = (await (await rpcAs(root, "create_team", { p_parent: await unitId(PARENT_PATH), p_name: `Equipe dos modelos ${Date.now()}` })).json()) as string;
  expect((await rpcAs(root, "add_team_members", { p_team: teamId, p_profiles: [ana.id] })).ok).toBe(true);
  expect((await rpcAs(root, "set_team_lead", { p_team: teamId, p_profile: ana.id })).ok).toBe(true);
  const title = `Mutirão do bairro ${Date.now()}`;

  // A gestão estadual cria o modelo: nasce "Só eu" e abre no editor.
  const manager = await session(browser, est);
  await manager.goto("/tarefas/modelos");
  await manager.getByTestId("new-template").locator("summary").click();
  await manager.getByTestId("new-template").getByLabel("Título (3 a 120 letras)").fill(title);
  await manager.getByRole("button", { name: "Criar modelo" }).click();
  await expect(manager.getByRole("status")).toHaveText("Modelo criado. Agora acrescente as tarefas e escolha quem pode usar.");
  await expect(manager.getByRole("heading", { level: 1 })).toHaveText(title);
  await expect(manager.getByText("Quem pode usar: Só eu")).toBeVisible();

  // Duas tarefas com "dia +N"; o formulário da primeira já vem aberto.
  const newTask = manager.getByTestId("new-template-task");
  await newTask.getByLabel("Título (3 a 120 letras)").fill("Escolher o local");
  await newTask.getByLabel("Prazo no dia (opcional)").fill("7");
  await newTask.getByRole("button", { name: "Acrescentar tarefa" }).click();
  await expect(manager.getByRole("status")).toHaveText("Tarefa acrescentada ao modelo.");
  await newTask.locator("summary").click();
  await newTask.getByLabel("Título (3 a 120 letras)").fill("Divulgar nas redes");
  await newTask.getByLabel("Começa no dia (opcional)").fill("8");
  await newTask.getByLabel("Prazo no dia (opcional)").fill("14");
  await newTask.getByRole("button", { name: "Acrescentar tarefa" }).click();
  await expect(manager.getByRole("status")).toHaveText("Tarefa acrescentada ao modelo.");
  await expect(templateTask(manager, "Escolher o local")).toContainText("Prazo no dia +7");
  await expect(templateTask(manager, "Divulgar nas redes")).toContainText("Dia +8 a +14");

  // "Depois de" e um subitem, em "Ajustar tarefa".
  const adjust = () => templateTask(manager, "Divulgar nas redes").getByTestId("adjust-template-task");
  // Depois do envio com JavaScript o painel continua aberto: só abre se estiver fechado.
  const openAdjust = async () => {
    if ((await adjust().getAttribute("open")) === null) await adjust().locator("summary").click();
  };
  await openAdjust();
  await adjust().getByLabel("Passar a esperar").selectOption({ label: "Escolher o local" });
  await adjust().getByRole("button", { name: "Ligar" }).click();
  await expect(manager.getByRole("status")).toHaveText("Ligação feita: a tarefa passa a esperar a outra.");
  await openAdjust();
  await adjust().getByLabel("Novo subitem (1 a 120 letras)").fill("Cartaz");
  await adjust().getByRole("button", { name: "Acrescentar subitem" }).click();
  await expect(manager.getByRole("status")).toHaveText("Subitem acrescentado.");
  await expect(templateTask(manager, "Divulgar nas redes")).toContainText("Depois de: Escolher o local");
  await expect(templateTask(manager, "Divulgar nas redes")).toContainText("Cartaz");

  // Compartilha com quem conduz as equipes do estado. Não há como oferecer à gestão nacional, acima.
  await manager.getByTestId("template-data").locator("summary").click();
  await expect(manager.getByLabel("Gestão nacional")).toHaveCount(0);
  await expect(manager.getByLabel("Líderes de equipe")).toBeVisible();
  await expectAccessible(manager, "quem pode usar, coordenação estadual");
  await manager.getByLabel("Coordenações de equipe").check();
  await manager.getByRole("button", { name: "Salvar modelo" }).click();
  await expect(manager.getByRole("status")).toHaveText("Modelo salvo.");
  await expect(manager.getByText("Quem pode usar: Coordenações de equipe")).toBeVisible();
  await expectAccessible(manager, "editor do modelo");

  // A líder de uma equipe abaixo chega pela aba "Coordeno", vê em "Disponíveis para mim" e só lê.
  const lead = await session(browser, ana);
  await lead.goto("/tarefas?aba=coordeno");
  await lead.getByTestId("templates-link").click();
  const available = lead.getByRole("region", { name: "Disponíveis para mim" });
  await expect(available.getByTestId("template").filter({ hasText: title })).toBeVisible();
  await expectAccessible(lead, "lista de modelos");
  await available.getByRole("link", { name: title, exact: true }).click();
  await expect(lead.getByRole("heading", { level: 1 })).toHaveText(title);
  await expect(lead.getByText("Só quem criou o modelo pode mudá-lo", { exact: false })).toBeVisible();
  await expect(lead.getByTestId("template-data")).toHaveCount(0);
  await expect(lead.getByTestId("adjust-template-task")).toHaveCount(0);

  // O cartão resume as esferas; a líder também cria, só para a própria equipe e só para quem a conduz (T5).
  await lead.goto("/tarefas/modelos");
  await lead.getByTestId("new-template").locator("summary").click();
  await lead.getByTestId("new-template").getByLabel("Título (3 a 120 letras)").fill(`Da equipe ${Date.now()}`);
  await lead.getByRole("button", { name: "Criar modelo" }).click();
  await expect(lead.getByRole("status")).toHaveText("Modelo criado. Agora acrescente as tarefas e escolha quem pode usar.");
  await lead.getByTestId("template-data").locator("summary").click();
  await expect(lead.getByTestId("template-data").getByRole("checkbox")).toHaveCount(1);
  await expect(lead.getByLabel("Coordenações de equipe")).toBeVisible();
  await expectAccessible(lead, "quem pode usar, líder");

  // A busca ignora acento e caixa.
  await lead.goto(`/tarefas/modelos?busca=${encodeURIComponent("MUTIRAO DO BAIRRO")}`);
  await expect(lead.getByTestId("template").filter({ hasText: title })).toBeVisible();

  // A gestão de outro estado não vê.
  const outside = await session(browser, other);
  await outside.goto("/tarefas/modelos");
  await expect(outside.getByTestId("template").filter({ hasText: title })).toHaveCount(0);

  // Arquivar tira da lista de quem usa.
  await manager.getByTestId("archive-template").locator("summary").click();
  await manager.getByRole("button", { name: `Arquivar: ${title}` }).click();
  await expect(manager.getByRole("status")).toHaveText("Modelo arquivado.");
  await lead.goto("/tarefas/modelos");
  await expect(lead.getByTestId("template").filter({ hasText: title })).toHaveCount(0);
});

test("modelos de missão (fatia 12): a líder usa o modelo; o dia +N vira data e não passa do prazo da missão; prazo à mão depois do da missão só avisa", async ({ browser }) => {
  test.setTimeout(240_000);
  const root = await createPerson("uso.raiz");
  await makeManager(root.id, "br");
  const est = await createPerson("uso.est");
  await makeManager(est.id, "br.sp");
  const ana = await createPerson("uso.ana", PARENT_PATH, "Ana Exemplo");
  const bia = await createPerson("uso.bia", PARENT_PATH, "Bia Exemplo");
  const teamName = `Equipe do uso ${Date.now()}`;
  const teamId = (await (await rpcAs(root, "create_team", { p_parent: await unitId(PARENT_PATH), p_name: teamName })).json()) as string;
  expect((await rpcAs(root, "add_team_members", { p_team: teamId, p_profiles: [ana.id, bia.id] })).ok).toBe(true);
  expect((await rpcAs(root, "set_team_lead", { p_team: teamId, p_profile: ana.id })).ok).toBe(true);

  // O modelo da gestão estadual, compartilhado com quem conduz as equipes: duas tarefas, uma espera a outra, um subitem.
  const title = `Mutirão de uso ${Date.now()}`;
  const templateId = (await (await rpcAs(est, "create_mission_template", { p_anchor: await unitId("br.sp"), p_title: title, p_description: null, p_spheres: ["team"] })).json()) as string;
  const addTask = async (name: string, start: number | null, due: number) =>
    (await (await rpcAs(est, "add_mission_template_task", { p_template: templateId, p_title: name, p_description: null, p_requires_approval: false, p_start_offset: start, p_due_offset: due })).json()) as string;
  const place = await addTask("Escolher o local", null, 7);
  const spread = await addTask("Divulgar nas redes", 8, 14);
  expect((await rpcAs(est, "add_mission_template_dependency", { p_task: spread, p_depends_on: place })).ok).toBe(true);
  expect((await rpcAs(est, "add_mission_template_item", { p_task: spread, p_title: "Cartaz" })).ok).toBe(true);

  // Tirar uma tarefa de que outra depende avisa antes.
  const manager = await session(browser, est);
  await manager.goto(`/tarefas/modelos/${templateId}`);
  await templateTask(manager, "Escolher o local").getByTestId("adjust-template-task").locator("summary").click();
  await expect(templateTask(manager, "Escolher o local")).toContainText("Divulgar nas redes deixa de esperar esta tarefa se ela sair do modelo.");

  // A líder parte do cartão: primeiro a equipe e o período.
  const lead = await session(browser, ana);
  await lead.goto("/tarefas/modelos");
  await lead.getByRole("link", { name: `Usar este modelo: ${title}` }).click();
  await expect(lead.getByRole("heading", { level: 1 })).toHaveText("Nova missão a partir do modelo");
  await lead.getByRole("combobox", { name: "Equipe" }).selectOption({ label: teamName });
  await lead.getByLabel("Começo da missão").fill("2030-03-01");
  await lead.getByLabel("Prazo da missão").fill("2030-03-10");
  await expectAccessible(lead, "usar modelo, equipe e período");
  await lead.getByRole("button", { name: "Continuar" }).click();

  // Depois as tarefas, com as datas já calculadas: o dia +14 fica no prazo da missão.
  const placeGroup = lead.getByRole("group", { name: "Escolher o local" });
  const spreadGroup = lead.getByRole("group", { name: "Divulgar nas redes" });
  await expect(placeGroup.getByLabel("Prazo")).toHaveValue("2030-03-08");
  await expect(spreadGroup.getByLabel("Começa em")).toHaveValue("2030-03-09");
  await expect(spreadGroup.getByLabel("Prazo")).toHaveValue("2030-03-10");
  await expect(lead.getByLabel("Título (3 a 120 letras)")).toHaveValue(title);
  await lead.getByLabel("Responsável pela missão").selectOption({ label: "Ana Exemplo" });
  await placeGroup.getByLabel("Quem fica responsável").selectOption({ label: "Bia Exemplo" });
  // As datas falam pt-BR (dia/mês/ano), também no campo vazio.
  await expect(lead.getByTestId("use-tasks-step")).toContainText("Datas no formato dia/mês/ano.");
  expect(await lead.evaluate(() => navigator.language)).toBe("pt-BR");
  // O prazo à mão depois do da missão avisa já no formulário, sem bloquear.
  await expect(spreadGroup).not.toContainText("O prazo desta tarefa passa o prazo da missão.");
  await spreadGroup.getByLabel("Prazo").fill("2030-03-20");
  await expect(spreadGroup.getByRole("status")).toHaveText("O prazo desta tarefa passa o prazo da missão.");
  await expect(placeGroup).not.toContainText("O prazo desta tarefa passa o prazo da missão.");
  await expectAccessible(lead, "usar modelo, tarefas");
  await lead.getByRole("button", { name: "Criar missão" }).click();
  // O formulário tem um aviso por tarefa (role status): a mensagem de sucesso só vale já no quadro da missão.
  await lead.waitForURL(/\/missoes\//);
  await expect(lead.getByRole("status")).toHaveText("Missão criada a partir do modelo. Confira quem faz cada tarefa.");
  await expect(lead.getByRole("heading", { level: 1 })).toContainText(title);
  const boardUrl = new URL(lead.url()).pathname;

  // Na equipe: a tarefa distribuída, a que espera, o subitem copiado e o aviso do prazo depois do da missão.
  await lead.goto(`/tarefas/equipes/${teamId}`);
  await expect(task(lead, "Escolher o local")).toContainText("Bia Exemplo");
  await expect(task(lead, "Divulgar nas redes")).toContainText("Cartaz");
  await expect(task(lead, "Divulgar nas redes")).toContainText("O prazo desta tarefa passa o prazo da missão.");
  await expect(task(lead, "Escolher o local")).not.toContainText("O prazo desta tarefa passa o prazo da missão.");

  // Fatia 13: a missão volta a ser modelo, "Só eu", sem pessoa, com a ordem e os subitens.
  await lead.goto(boardUrl);
  const save = lead.getByTestId("save-as-template");
  await save.locator("summary").click();
  await expect(save.getByLabel("Título (3 a 120 letras)")).toHaveValue(title);
  await expect(save).toContainText("O modelo pode ir para outras equipes: não cite pessoas no título nem nas descrições.");
  await save.getByLabel("Título (3 a 120 letras)").fill(`${title} (cópia)`);
  await expectAccessible(lead, "salvar missão como modelo");
  await save.getByRole("button", { name: "Salvar como modelo" }).click();
  await expect(lead.getByRole("status")).toHaveText("Modelo salvo a partir da missão. Só você o vê até escolher quem pode usar.");
  await expect(lead.getByRole("heading", { level: 1 })).toHaveText(`${title} (cópia)`);
  await expect(lead.getByText("Quem pode usar: Só eu")).toBeVisible();
  await expect(templateTask(lead, "Divulgar nas redes")).toContainText("Depois de: Escolher o local");
  await expect(templateTask(lead, "Divulgar nas redes")).toContainText("Cartaz");
  await expect(templateTask(lead, "Escolher o local")).not.toContainText("Bia Exemplo");
});

test("o cronograma de todas as missões começa nesta semana e traz mais com um toque (#836)", async ({ browser }) => {
  test.setTimeout(240_000);
  const root = await createPerson("corte.raiz");
  await makeManager(root.id, "br");
  const ana = await createPerson("corte.ana", PARENT_PATH);
  const teamId = (await (await rpcAs(root, "create_team", { p_parent: await unitId(PARENT_PATH), p_name: `Equipe do corte ${Date.now()}` })).json()) as string;
  expect((await rpcAs(root, "add_team_members", { p_team: teamId, p_profiles: [ana.id] })).ok).toBe(true);
  expect((await rpcAs(root, "set_team_lead", { p_team: teamId, p_profile: ana.id })).ok).toBe(true);
  const mission = async (title: string, due: number) => expect((await rpcAs(ana, "create_team_mission", { p_team: teamId, p_title: title, p_description: null, p_owner: ana.id, p_due: day(due) })).ok).toBe(true);
  for (let i = 1; i <= 22; i += 1) await mission(`Missão ${String(i).padStart(2, "0")}`, 6 + i);
  await mission("Antiga primeira", -30);
  await mission("Antiga segunda", -20);

  const page = await session(browser, ana);
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto("/tarefas?aba=cronograma");
  const plan = page.getByTestId("plan-mission");
  const row = (title: string) => plan.filter({ has: page.getByRole("heading", { name: title }) });
  await expect(plan).toHaveCount(20);
  await expect(plan.first()).toContainText("Missão 01");
  await expect(page.getByText("2 missões com prazo antes desta semana ainda estão abertas.")).toBeVisible();
  await expectAccessible(page, "cronograma cortado");

  // As próximas entram embaixo, e o foco vai para a primeira delas.
  await page.getByRole("link", { name: "Ver mais missões" }).click();
  await expect(plan).toHaveCount(22);
  await expect(plan.first()).toContainText("Missão 01");
  await expect(row("Missão 21").locator("summary")).toBeFocused();
  await expect(page.getByTestId("more-missions")).toHaveCount(0);

  // As de antes entram em cima; o que a pessoa já via continua, com a mesma missão aberta.
  await page.getByRole("link", { name: "Mostrar as missões de antes" }).click();
  await expect(plan).toHaveCount(24);
  await expect(plan.first()).toContainText("Antiga primeira");
  await expect(row("Antiga primeira").locator("summary")).toBeFocused();
  await expect(row("Missão 01").locator("details")).toHaveAttribute("open", "");
  await expectAccessible(page, "cronograma com as de antes");
  await page.getByRole("link", { name: "Esconder as missões de antes" }).click();
  await expect(plan).toHaveCount(22);
  await expect(page.getByRole("link", { name: "Mostrar as missões de antes" })).toBeFocused();
});

test("Coordeno traz mais vinte tarefas com um toque, e a ação não as perde (#847)", async ({ browser }) => {
  test.setTimeout(240_000);
  const root = await createPerson("mais.raiz");
  await makeManager(root.id, "br");
  const [ana, beto] = [await createPerson("mais.ana", PARENT_PATH), await createPerson("mais.beto", PARENT_PATH)];
  const teamId = (await (await rpcAs(root, "create_team", { p_parent: await unitId(PARENT_PATH), p_name: `Equipe com muitas ${Date.now()}` })).json()) as string;
  expect((await rpcAs(root, "add_team_members", { p_team: teamId, p_profiles: [ana.id, beto.id] })).ok).toBe(true);
  expect((await rpcAs(root, "set_team_lead", { p_team: teamId, p_profile: ana.id })).ok).toBe(true);
  const mission = (await (await rpcAs(ana, "create_team_mission", { p_team: teamId, p_title: "Feira do bairro", p_description: null, p_owner: ana.id, p_due: day(60) })).json()) as string;
  const add = async (title: string, due: number) => {
    const response = await rpcAs(ana, "create_team_task", { p_mission: mission, p_title: title, p_description: null, p_assignee: beto.id, p_due: day(due) });
    expect(response.ok).toBe(true);
    return (await response.json()) as string;
  };
  for (let i = 1; i <= 22; i += 1) await add(`Tarefa ${String(i).padStart(2, "0")}`, 10 + i);
  const delivered = await add("Entregar o mapa", 50);
  expect((await rpcAs(beto, "start_team_task", { p_task: delivered })).ok).toBe(true);
  expect((await rpcAs(beto, "deliver_team_task", { p_task: delivered })).ok).toBe(true);

  const page = await session(browser, ana);
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto("/tarefas?aba=coordeno");
  const tasks = page.getByTestId("run-task");
  await expect(tasks).toHaveCount(20);
  await expect(page.getByTestId("more-tasks")).toContainText("Mostrando 20 de 23 tarefas.");
  await expectAccessible(page, "coordeno com mais tarefas");
  await page.setViewportSize({ width: 390, height: 844 });
  await page.getByRole("link", { name: "Ver mais tarefas" }).click();
  await expect(tasks).toHaveCount(23);
  await expect(page).toHaveURL(/ver=40/);
  // As vinte primeiras: a entregue e as de 01 a 19. O foco vai para a que chegou.
  await expect(page.getByRole("link", { name: "Tarefa 20", exact: true })).toBeFocused();
  await expect(page.getByTestId("more-tasks")).toHaveCount(0);

  await page.getByRole("button", { name: "Aprovar: Entregar o mapa" }).click();
  await expect(page.getByRole("status")).toBeVisible();
  await expect(page).toHaveURL(/ver=40/);
  await expect(tasks).toHaveCount(22);
});
