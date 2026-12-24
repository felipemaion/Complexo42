import AxeBuilder from "@axe-core/playwright";
import { expect, test, type Browser, type Page } from "@playwright/test";
import { giveHouse } from "./give-house";
import { uniqueEmail } from "./unique-email";
import { TERM_VERSION } from "./term-version";

// Coordenação por escopo (#540, PR 5) com o Supabase local: o gestor nacional, o estadual e o regional caem
// cada um na sua tela; quem tem dois papéis vê o seletor; fora do escopo, 404. Sem Supabase (o CI sem banco)
// o teste pula. Para rodar (stack local de pé):
//   E2E_LIVE_SUPABASE_URL=<API_URL> E2E_LIVE_ANON_KEY=<ANON_KEY> \
//   E2E_LIVE_SERVICE_KEY=<SERVICE_ROLE_KEY do `supabase status`> npm run test:e2e -- e2e/coordination-screens-live.spec.ts
// A chave de serviço do stack LOCAL fica só neste processo de teste (R6).
const API = process.env.E2E_LIVE_SUPABASE_URL;
const SERVICE_KEY = process.env.E2E_LIVE_SERVICE_KEY ?? process.env.E2E_LIVE_SERVICE_ROLE_KEY;
const LIVE = Boolean(API && process.env.E2E_LIVE_ANON_KEY && SERVICE_KEY);
const SAO_PAULO = 3550308;
const WCAG_TAGS = ["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa"];

const admin = (path: string, init: RequestInit = {}) =>
  fetch(`${API}${path}`, {
    ...init,
    headers: { apikey: SERVICE_KEY!, Authorization: `Bearer ${SERVICE_KEY}`, "Content-Type": "application/json", ...init.headers },
  });

async function insert<T>(table: string, row: Record<string, unknown>): Promise<T> {
  const res = await admin(`/rest/v1/${table}`, { method: "POST", headers: { Prefer: "return=representation" }, body: JSON.stringify(row) });
  expect(res.status, `${table}: ${await res.clone().text()}`).toBe(201);
  const [created] = (await res.json()) as T[];
  return created!;
}

async function unitAt(path: string): Promise<string> {
  const [unit] = (await (await admin(`/rest/v1/units?path=eq.${path}&select=id`)).json()) as { id: string }[];
  return unit!.id;
}

/** O que o teste cria e o afterAll apaga, para o banco local compartilhado não acumular regiões de teste. */
const created: { personIds: string[]; unitIds: string[] } = { personIds: [], unitIds: [] };

/**
 * Pessoa ativa, com casa e termo, gestora em cada unidade de `units` (monitora nas de `monitorOf`, coordenadora
 * da casa Esparta nas de `houseOf`), já logada.
 */
async function managerOf(browser: Browser, units: readonly string[], monitorOf: readonly string[] = [], houseOf: readonly string[] = []): Promise<Page> {
  const email = uniqueEmail("telas-coord");
  const user = (await (await admin("/auth/v1/admin/users", { method: "POST", body: JSON.stringify({ email, email_confirm: true }) })).json()) as { id: string };
  created.personIds.push(user.id);
  await insert("profiles", {
    id: user.id,
    display_name_enc: "v1.AAAAAAAAAAAAAAAA.BBBBBBBBBBBBBBBBBBBBBB",
    municipality_code: SAO_PAULO,
    consent_version: "v1",
    access_status: "active",
    status: "active",
  });
  await giveHouse(admin, user.id);
  await insert("consent_acceptances", { user_id: user.id, version: TERM_VERSION });
  for (const unit of units) await insert("role_assignments", { profile_id: user.id, role: "manager", unit_id: unit });
  for (const unit of monitorOf) await insert("role_assignments", { profile_id: user.id, role: "monitor", unit_id: unit });
  for (const unit of houseOf) await insert("role_assignments", { profile_id: user.id, role: "house_coordinator", unit_id: unit, house_key: "esparta" });
  return loginAs(browser, email);
}

/** Entra como `email` pelo link mágico (gerado pela chave de serviço do stack local), numa janela nova. */
async function loginAs(browser: Browser, email: string): Promise<Page> {
  const link = await (await admin("/auth/v1/admin/generate_link", { method: "POST", body: JSON.stringify({ type: "magiclink", email }) })).json();
  const page = await (await browser.newContext()).newPage();
  await page.goto(`/auth/confirmar?token_hash=${link.hashed_token}&type=${link.verification_type}`);
  await page.getByRole("button", { name: "Entrar" }).click();
  await page.waitForURL((url) => !url.pathname.startsWith("/auth/"));
  return page;
}

/** O e-mail de cada membro criado por `houseMember`, para entrar como ele. */
const memberEmails = new Map<string, string>();

/** Pessoa ativa, com termo e com a casa Esparta aceita (o cadastro já a põe no estado do município, SP). */
async function houseMember(): Promise<string> {
  const email = uniqueEmail("telas-membro");
  const user = (await (await admin("/auth/v1/admin/users", { method: "POST", body: JSON.stringify({ email, email_confirm: true }) })).json()) as { id: string };
  created.personIds.push(user.id);
  await insert("profiles", { id: user.id, display_name_enc: "v1.AAAAAAAAAAAAAAAA.BBBBBBBBBBBBBBBBBBBBBB", municipality_code: SAO_PAULO, consent_version: "v1", access_status: "active", status: "active" });
  await giveHouse(admin, user.id);
  await insert("consent_acceptances", { user_id: user.id, version: TERM_VERSION });
  memberEmails.set(user.id, email);
  return user.id;
}

async function expectAccessible(page: Page, where: string): Promise<void> {
  await page.emulateMedia({ colorScheme: "dark", reducedMotion: "reduce" });
  for (const width of [390, 1440]) {
    await page.setViewportSize({ width, height: 900 });
    const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
    expect(overflow, `rolagem horizontal em ${where} (${width}px)`).toBeLessThanOrEqual(0);
    const { violations } = await new AxeBuilder({ page }).withTags(WCAG_TAGS).exclude("iframe").analyze();
    expect(violations.map((v) => `${v.id}: ${v.nodes.map((n) => n.target.join(" ")).join(", ")}`), `${where} (${width}px)`).toEqual([]);
  }
}

const heading = (page: Page) => page.getByRole("main").getByRole("heading", { level: 1 });
// Só os comandos: os cartões de "Para fazer agora" também são links do main (#678).
const commands = (page: Page) => page.getByTestId("command-groups").getByRole("link");

test.describe("coordenação por escopo com o Supabase local", () => {
  test.skip(!LIVE, "precisa do Supabase local e das chaves locais (ver o topo do arquivo)");

  let region = { id: "", name: "" };
  test.beforeAll(async () => {
    if (!LIVE) return;
    const [regionType] = (await (await admin("/rest/v1/unit_types?key=eq.region&select=id")).json()) as { id: string }[];
    // Aleatório, não do relógio: com workers em paralelo, dois testes no mesmo milissegundo repetiam o slug.
    const suffix = crypto.randomUUID().replaceAll("-", "").slice(0, 12);
    const name = `Região Telas ${suffix}`;
    const row = await insert<{ id: string }>("units", { type_id: regionType!.id, parent_id: await unitAt("br.sp"), slug: `telas_${suffix}`, name, path: "x" });
    created.unitIds.push(row.id);
    region = { id: row.id, name };
  });

  // Os papéis primeiro: as unidades têm FK `on delete restrict` a partir deles.
  test.afterAll(async () => {
    if (!LIVE) return;
    const people = created.personIds.join(",");
    if (people) expect((await admin(`/rest/v1/role_assignments?profile_id=in.(${people})`, { method: "DELETE" })).ok).toBe(true);
    const units = created.unitIds.join(",");
    if (units) expect((await admin(`/rest/v1/units?id=in.(${units})`, { method: "DELETE" })).ok).toBe(true);
  });

  test("gestor nacional: a entrada leva direto à tela nacional, com os comandos da raiz", async ({ browser, baseURL }) => {
    test.setTimeout(120_000);
    const page = await managerOf(browser, [await unitAt("br")]);
    await page.goto("/coordenacao");
    await expect(page).toHaveURL(`${baseURL}/coordenacao/nacional`);
    await expect(heading(page)).toHaveText("Coordenação nacional");
    // Agrupada por tema (#667), com os rótulos que diziam pouco reescritos.
    await expect(page.getByRole("main").getByRole("heading", { level: 2 })).toHaveText(["Para fazer agora", "Pessoas", "Equipes", "Comunicação", "Administração"]); // #678
    const admin = page.getByRole("region", { name: "Administração" }).getByRole("link");
    await expect(admin.filter({ hasText: "Coordenação de cada estado" })).toHaveAttribute("href", "/coordenacao/estados");
    await expect(admin.filter({ hasText: "Papéis da coordenação" })).toHaveAttribute("href", "/coordenacao/papeis");
    await expect(admin.filter({ hasText: "Regiões do estado" })).toHaveAttribute("href", "/coordenacao/regioes");
    await expect(page.getByRole("region", { name: "Pessoas" }).getByRole("link", { name: "Lista de pessoas autorizadas" })).toBeVisible();
    await expect(page.getByRole("region", { name: "Comunicação" }).getByRole("link", { name: "Atividades abertas a todos" })).toBeVisible();
    // Um papel só: sem seletor, sem o submenu das coordenações (#660) e sem a trilha "Coordenação", que voltaria à mesma tela.
    await expect(page.getByTestId("scope-nav")).toHaveCount(0);
    await expect(page.getByTestId("trail")).toHaveCount(0);
    // Nas páginas de comando a trilha fica e volta à tela do escopo.
    await page.goto("/coordenacao/espera");
    await page.getByTestId("trail").getByRole("link", { name: "Coordenação" }).click();
    await expect(page).toHaveURL(`${baseURL}/coordenacao/nacional`);
    await expectAccessible(page, "/coordenacao/nacional");
  });

  test("gestor estadual: a tela de SP, sem os comandos da raiz; fora do escopo, 404", async ({ browser, baseURL }) => {
    test.setTimeout(120_000);
    const page = await managerOf(browser, [await unitAt("br.sp")]);
    await page.goto("/coordenacao");
    await expect(page).toHaveURL(`${baseURL}/coordenacao/estadual/sp`);
    await expect(heading(page)).toHaveText("Coordenação estadual · SP");
    await expect(page).toHaveTitle(/Coordenação estadual · SP/);
    // No estado, a tela de regiões é a dele: o rótulo diz "do estado".
    await expect(commands(page).filter({ hasText: "Regiões do estado" })).toBeVisible();
    await expect(commands(page).filter({ hasText: "Pessoas esperando liberação" })).toBeVisible();
    for (const root of ["Lista de pessoas autorizadas", "Coordenação de cada estado", "Resultados do questionário"]) {
      await expect(commands(page).filter({ hasText: root })).toHaveCount(0);
    }
    await expectAccessible(page, "/coordenacao/estadual/sp");
    for (const outside of ["/coordenacao/nacional", "/coordenacao/estadual/rj", "/coordenacao/estadual/SP", `/coordenacao/regional/${region.id}`]) {
      expect((await page.goto(outside))?.status(), outside).toBe(404);
      // O mesmo texto de uma página que não existe: nada diz que a tela existe para outra pessoa.
      await expect(heading(page)).toHaveText("Página não encontrada");
      await expect(page.getByRole("main")).toContainText("Esta página não existe ou não faz parte da sua coordenação.");
      await expect(page.getByRole("main")).not.toContainText("Coordenação nacional");
    }
    await expectAccessible(page, "404 da coordenação");
    await page.getByRole("main").getByRole("link", { name: "Voltar para a coordenação" }).click();
    await expect(page).toHaveURL(`${baseURL}/coordenacao/estadual/sp`);
  });

  test("gestor regional: a tela da região, só com os comandos de todo gestor", async ({ browser, baseURL }) => {
    test.setTimeout(120_000);
    const page = await managerOf(browser, [region.id]);
    await page.goto("/coordenacao");
    await expect(page).toHaveURL(`${baseURL}/coordenacao/regional/${region.id}`);
    await expect(heading(page)).toHaveText(`Incubadora regional · ${region.name}`);
    await expect(page.getByRole("main").getByRole("link", { name: "Equipes, missões e tarefas", exact: true })).toBeVisible();
    await expect(commands(page).filter({ hasText: /^Regiões/ })).toHaveCount(0);
    // O gestor regional publica atividade da própria região (#704): o atalho aparece.
    await expect(commands(page).filter({ hasText: "Atividades abertas a todos" })).toHaveCount(1);
    expect((await page.goto("/coordenacao/estadual/sp"))?.status()).toBe(404);
  });

  test("dois papéis: o seletor leva a cada tela, e o submenu troca de coordenação em toda a área (#660)", async ({ browser, baseURL }) => {
    test.setTimeout(120_000);
    const page = await managerOf(browser, [await unitAt("br.sp"), region.id]);
    await page.goto("/coordenacao");
    await expect(page).toHaveURL(`${baseURL}/coordenacao`);
    const picker = page.getByTestId("coordination-picker").getByRole("link");
    await expect(picker).toHaveText(["Coordenação estadual · SP", `Incubadora regional · ${region.name}`]);
    await expectAccessible(page, "seletor da coordenação");
    await picker.filter({ hasText: "Incubadora regional" }).click();
    await expect(page).toHaveURL(`${baseURL}/coordenacao/regional/${region.id}`);
    // Com o seletor, a trilha fica: "Coordenação" leva a ele.
    await expect(page.getByTestId("trail").getByRole("link", { name: "Coordenação" })).toBeVisible();
    // O submenu, logo abaixo do menu principal: uma coordenação por item, a atual com aria-current.
    const nav = page.getByRole("navigation", { name: "Suas coordenações" }).getByRole("link");
    await expect(nav).toHaveText(["Coordenação estadual · SP", `Incubadora regional · ${region.name}`]);
    await expect(nav.filter({ hasText: "Incubadora regional" })).toHaveAttribute("aria-current", "page");
    await expect(nav.filter({ hasText: "Coordenação estadual" })).not.toHaveAttribute("aria-current");
    await expect(page.getByTestId("scope-nav-all")).toHaveCount(0);
    await expectAccessible(page, "submenu na tela regional");
    // Pelo teclado: o foco no item e Enter trocam de coordenação.
    await nav.filter({ hasText: "Coordenação estadual" }).focus();
    await page.keyboard.press("Enter");
    await expect(page).toHaveURL(`${baseURL}/coordenacao/estadual/sp`);
    await expect(heading(page)).toHaveText("Coordenação estadual · SP");
    await expect(nav.filter({ hasText: "Coordenação estadual" })).toHaveAttribute("aria-current", "page");
    await expect(nav.filter({ hasText: "Incubadora regional" })).not.toHaveAttribute("aria-current");
    // Nas telas de comando, que mostram a união das coordenações (#661), nenhum item fica ativo, e a tela diz isso.
    await page.goto("/coordenacao/espera");
    await expect(nav).toHaveCount(2);
    await expect(page.locator('[data-testid="scope-nav"] [aria-current]')).toHaveCount(0);
    await expect(page.getByTestId("scope-nav-all")).toHaveText("Mostrando todas as suas coordenações");
    await expectAccessible(page, "submenu numa tela de comando");
    // No 404 da área (um escopo que não é da pessoa), o submenu fica para sair dali, mas sem a frase.
    expect((await page.goto("/coordenacao/estadual/rj"))?.status()).toBe(404);
    await expect(nav).toHaveCount(2);
    await expect(page.getByTestId("scope-nav-all")).toHaveCount(0);
    // Na entrada o seletor já é a mesma lista: o submenu não se repete.
    await page.goto("/coordenacao");
    await expect(page.getByTestId("scope-nav")).toHaveCount(0);
  });

  test("dois papéis em 390 px: o submenu rola de lado, sem alargar a página, e mostra o item atual", async ({ browser }) => {
    test.setTimeout(120_000);
    const page = await managerOf(browser, [await unitAt("br.sp"), region.id]);
    await page.setViewportSize({ width: 390, height: 844 });
    await page.goto(`/coordenacao/regional/${region.id}`);
    const current = page.getByRole("navigation", { name: "Suas coordenações" }).locator('[aria-current="page"]');
    await expect(current).toHaveText(`Incubadora regional · ${region.name}`);
    await expect(current).toBeInViewport({ ratio: 1 });
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(390);
  });

  test("monitor: a aba aparece e leva à monitoria, só com equipes, medalhas e o mapa; fora do escopo, 404", async ({ browser, baseURL }) => {
    test.setTimeout(120_000);
    const page = await managerOf(browser, [], [region.id]);
    await page.getByRole("navigation", { name: "Áreas" }).getByRole("link", { name: "Coordenação" }).click();
    await expect(page).toHaveURL(`${baseURL}/coordenacao/monitoria/${region.id}`);
    await expect(heading(page)).toHaveText(`Monitoria · ${region.name}`);
    await expect(commands(page)).toHaveText(["Mapa dos membros", "Equipes, missões e tarefas", "Missões abertas das equipes", "Medalhas"]);
    // #671: cada linha tem a seta de "abre outra tela", só visual (o nome do link não muda).
    await expect(commands(page).locator('svg[aria-hidden="true"]')).toHaveCount(4);
    await expect(page.getByTestId("trail")).toHaveCount(0);
    await expectAccessible(page, "/coordenacao/monitoria");
    // Os atalhos abrem: o banco aceita o monitor nessas telas.
    await commands(page).filter({ hasText: "Equipes, missões e tarefas" }).click();
    await expect(page).toHaveURL(`${baseURL}/coordenacao/equipes`);
    for (const outside of ["/coordenacao/monitoria/outra", `/coordenacao/regional/${region.id}`, "/coordenacao/estadual/sp"]) {
      expect((await page.goto(outside))?.status(), outside).toBe(404);
    }
  });

  test("coordenador de casa da região: o seletor mostra a casa e a monitoria; na monitoria, os 3 comandos abrem (#582)", async ({ browser, baseURL }) => {
    test.setTimeout(120_000);
    const page = await managerOf(browser, [], [], [region.id]);
    await page.getByRole("navigation", { name: "Áreas" }).getByRole("link", { name: "Coordenação" }).click();
    await expect(page).toHaveURL(`${baseURL}/coordenacao`);
    const picker = page.getByTestId("coordination-picker").getByRole("link");
    // Na ordem dos escopos: a monitoria (papel derivado da região) antes da casa.
    await expect(picker).toHaveText([`Monitoria · ${region.name}`, `Coordenação da casa · Esparta · ${region.name}`]);
    await picker.filter({ hasText: "Monitoria" }).click();
    await expect(page).toHaveURL(`${baseURL}/coordenacao/monitoria/${region.id}`);
    await expect(heading(page)).toHaveText(`Monitoria · ${region.name}`);
    // Com duas telas, a troca é pelo submenu (#660): os comandos são só os da monitoria.
    await expect(commands(page)).toHaveText(["Mapa dos membros", "Equipes, missões e tarefas", "Missões abertas das equipes", "Medalhas"]);
    // Cada comando abre a tela dele, sem a recusa do banco.
    const hrefs = (await commands(page).evaluateAll((links) => links.map((link) => link.getAttribute("href") ?? ""))).filter((href) => href !== "/coordenacao");
    for (const href of hrefs) {
      expect((await page.goto(href))?.status(), href).toBe(200);
      await expect(page.getByRole("main").getByText(/sem permissão/i)).toHaveCount(0);
    }
    for (const outside of [`/coordenacao/regional/${region.id}`, "/coordenacao/estadual/sp"]) {
      expect((await page.goto(outside))?.status(), outside).toBe(404);
    }
  });

  test("coordenador de casa do estado: a tela da casa, com a busca sem nome e os membros; fora do escopo, 404 (PR 7b)", async ({ browser, baseURL }) => {
    test.setTimeout(120_000);
    const sp = await unitAt("br.sp");
    const member = await houseMember();
    const page = await managerOf(browser, [], [], [sp]);
    const screen = `/coordenacao/casa/esparta/${sp}`;
    await page.getByRole("navigation", { name: "Áreas" }).getByRole("link", { name: "Coordenação" }).click();
    await expect(page).toHaveURL(`${baseURL}${screen}`);
    await expect(heading(page)).toHaveText(/^Coordenação da casa · Esparta · /);
    // Dois grupos (#667): pessoas da casa e o que a casa publica.
    await expect(page.getByRole("main").getByRole("heading", { level: 2 })).toHaveText(["Pessoas", "Comunicação"]);
    await expect(commands(page)).toHaveText(["Buscar pessoas", "Membros da casa", "Novidades da página inicial", "Atividades abertas a todos"]);
    await expectAccessible(page, "tela da casa");

    await commands(page).filter({ hasText: "Membros da casa" }).click();
    await expect(page).toHaveURL(`${baseURL}${screen}/membros`);
    await expect(heading(page)).toHaveText("Membros da casa");
    await expect(page.locator(`a[href="/pessoas/${member}"]`)).toBeVisible();
    await expectAccessible(page, "membros da casa");

    // A busca abre, por habilidade e turma, sem o campo de nome e sem o histórico.
    expect((await page.goto("/coordenacao/pessoas"))?.status()).toBe(200);
    await expect(heading(page)).toHaveText("Buscar pessoas");
    await expect(page.getByLabel("Nome ou e-mail")).toHaveCount(0);
    // Habilidades e o modo que as combina ficam à vista, fora de "Mais filtros": nada vale escondido (revisão do #714).
    const more = page.getByTestId("people-more-filters");
    await expect(page.getByRole("combobox", { name: "Buscar habilidade" })).toBeVisible();
    await expect(page.getByRole("radio", { name: "Basta ter uma delas" })).toBeVisible();
    await expect(more.getByRole("radio")).toHaveCount(0);
    await expectAccessible(page, "busca do coordenador de casa");

    for (const outside of [`/coordenacao/casa/esparta/${region.id}`, `/coordenacao/casa/atenas/${sp}`, `/coordenacao/casa/esparta/${region.id}/membros`, "/coordenacao/estadual/sp"]) {
      expect((await page.goto(outside))?.status(), outside).toBe(404);
    }
  });

  test("coordenador de casa encerra o vínculo de um membro: confirma, avisa do papel, registra; a pessoa escolhe outra casa (#702)", async ({ browser }) => {
    test.setTimeout(180_000);
    const sp = await unitAt("br.sp");
    const member = await houseMember();
    // Com papel ativo (porta-voz na região, abaixo do coordenador da casa no estado, que o alcança): a confirmação
    // avisa que ele perde a coordenação até ter casa.
    await insert("role_assignments", { profile_id: member, role: "spokesperson", unit_id: region.id });
    const page = await managerOf(browser, [], [], [sp]);
    const screen = `/coordenacao/casa/esparta/${sp}/membros`;
    await page.goto(screen);
    const row = page.getByRole("listitem").filter({ has: page.locator(`a[href="/pessoas/${member}"]`) });
    // O próprio vínculo não tem a ação (o banco também recusa).
    const own = page.getByRole("listitem").filter({ hasText: "(você)" });
    await expect(own.getByText("Encerrar vínculo")).toHaveCount(0);

    await row.getByText("Encerrar vínculo").click();
    const confirm = row.getByTestId("house-member-end");
    await expect(confirm).toBeVisible();
    await expect(confirm.getByTestId("house-member-end-role")).toHaveText("Esta pessoa perde a coordenação até ter casa.");
    await expectAccessible(page, "confirmação de encerrar vínculo");
    // Cancelar fecha sem encerrar.
    await confirm.getByRole("button", { name: "Cancelar" }).click();
    await expect(confirm).toBeHidden();
    await row.getByText("Encerrar vínculo").click();
    await confirm.getByRole("button", { name: /^Encerrar o vínculo de / }).click();

    await expect(page.getByTestId("house-member-ended")).toHaveText("Vínculo encerrado. A pessoa já pode escolher outra casa.");
    await expect(page.locator(`a[href="/pessoas/${member}"]`)).toHaveCount(0);
    // O encerramento fica no audit_log, com quem fez, de quem e de qual casa.
    const audit = (await (await admin(`/rest/v1/audit_log?event=eq.house_ended&target_id=eq.${member}&select=house_key,actor_id`)).json()) as { house_key: string; actor_id: string }[];
    expect(audit).toHaveLength(1);
    expect(audit[0]!.house_key).toBe("esparta");

    // A pessoa entra e cai na escolha da casa, com o aviso de qual casa a coordenação encerrou.
    const person = await loginAs(browser, memberEmails.get(member)!);
    await person.goto("/inicio");
    await expect(person).toHaveURL(/\/casa$/);
    await expect(person.getByTestId("house-ended-notice")).toContainText("A coordenação encerrou o seu vínculo com a casa Esparta.");
    await expectAccessible(person, "escolha da casa depois do encerramento");
  });

  test("gestor estadual que também é monitor: o seletor mostra as duas telas", async ({ browser, baseURL }) => {
    test.setTimeout(120_000);
    const page = await managerOf(browser, [await unitAt("br.sp")], [region.id]);
    await page.goto("/coordenacao");
    await expect(page).toHaveURL(`${baseURL}/coordenacao`);
    const picker = page.getByTestId("coordination-picker").getByRole("link");
    await expect(picker).toHaveText(["Coordenação estadual · SP", `Monitoria · ${region.name}`]);
    await picker.filter({ hasText: "Monitoria" }).click();
    await expect(page).toHaveURL(`${baseURL}/coordenacao/monitoria/${region.id}`);
    await expect(page.getByRole("navigation", { name: "Suas coordenações" }).locator('[aria-current="page"]')).toHaveText(`Monitoria · ${region.name}`);
  });
});
