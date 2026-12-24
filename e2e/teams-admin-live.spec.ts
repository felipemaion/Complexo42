import AxeBuilder from "@axe-core/playwright";
import { expect, test, type Page } from "@playwright/test";
import { giveHouse } from "./give-house";
import { uniqueEmail } from "./unique-email";
import { TERM_VERSION } from "./term-version";

// Equipes na coordenação (#28, #29), contra um Supabase local: a gestora da raiz cria uma equipe, marca pessoas na busca
// por habilidade e as adiciona, define o líder, tira todo mundo e arquiva; o `member_moved` fica no audit_log e as
// pessoas voltam para a unidade do estado. Quem não tem papel recebe 404, e o gestor de outro estado não vê a equipe.
// Para rodar localmente, com o banco de pé:
//   E2E_LIVE_SUPABASE_URL=<API_URL> E2E_LIVE_ANON_KEY=<ANON_KEY> \
//   E2E_LIVE_SERVICE_ROLE_KEY=<SERVICE_ROLE_KEY> npm run test:e2e -- teams-admin-live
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

async function createPerson(tag: string, inUnit?: string, house = "esparta"): Promise<{ id: string; email: string; password: string }> {
  const email = uniqueEmail(`equipes.${tag}`);
  const password = `Equipes-${tag}-${Date.now()}-teste-longa`;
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
  await giveHouse(admin, user.id, house);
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

async function skillId(name: string): Promise<string> {
  const [skill] = await (await admin(`/rest/v1/skills?name=eq.${encodeURIComponent(name)}&select=id`)).json();
  return skill.id;
}

// Ninguém grava `profile_skills` direto (nem a service_role): a pessoa marca pela função `set_my_skills`, com a sessão dela.
async function giveSkills(person: { email: string; password: string }, ids: string[]): Promise<void> {
  const login = await fetch(`${API}/auth/v1/token?grant_type=password`, {
    method: "POST",
    headers: { apikey: process.env.E2E_LIVE_ANON_KEY!, "Content-Type": "application/json" },
    body: JSON.stringify({ email: person.email, password: person.password }),
  });
  expect(login.ok).toBe(true);
  const { access_token } = (await login.json()) as { access_token: string };
  const res = await fetch(`${API}/rest/v1/rpc/set_my_skills`, {
    method: "POST",
    headers: { apikey: process.env.E2E_LIVE_ANON_KEY!, Authorization: `Bearer ${access_token}`, "Content-Type": "application/json" },
    body: JSON.stringify({ p_skill_ids: ids }),
  });
  expect(res.ok).toBe(true);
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

const found = (page: Page, id: string) => page.locator(`[data-testid="person-result"][data-person-id="${id}"]`);
const member = (page: Page, id: string) => page.locator(`[data-testid="team-member"][data-person-id="${id}"]`);

async function openMemberships(profileId: string): Promise<{ unit_id: string }[]> {
  return (await admin(`/rest/v1/unit_members?profile_id=eq.${profileId}&left_at=is.null&select=unit_id`)).json();
}

test("a gestora cria a equipe, adiciona pessoas marcadas na busca, nomeia pela casa (#526), tira todos e arquiva", async ({ browser }) => {
  test.setTimeout(240_000);
  const teamName = `Equipe de teste ${Date.now()}`;
  const [parent, stateUnit, oratoria] = await Promise.all([unitId(PARENT_PATH), unitId("br.sp"), skillId("Falar em público")]);
  const root = await createPerson("raiz");
  await makeManager(root.id, "br");
  const ana = await createPerson("ana", PARENT_PATH);
  const beto = await createPerson("beto", PARENT_PATH);
  const caio = await createPerson("caio", PARENT_PATH, "atenas");
  await giveSkills(ana, [oratoria]);
  await giveSkills(beto, [oratoria]);
  await giveSkills(caio, [oratoria]);

  const context = await browser.newContext();
  const page = await context.newPage();
  await signIn(page, root.email);

  // Criar: a equipe nasce abaixo da unidade escolhida e abre na própria tela.
  await page.goto("/coordenacao/equipes");
  await page.getByTestId("new-team").locator("summary").click(); // #675: recolhido no fim
  await page.getByLabel("Dentro de").selectOption(parent);
  await page.getByLabel(/^Nome da equipe/).fill(teamName);
  await page.getByRole("button", { name: "Criar equipe" }).click();
  await expect(page.getByText("Equipe criada.")).toBeVisible();
  await expect(page.getByRole("heading", { level: 1, name: teamName })).toBeVisible();
  const teamId = page.url().split("/").pop()?.split("?")[0] ?? "";
  expect(teamId).toMatch(/^[0-9a-f-]{36}$/);
  await expect(page.getByText("Esta equipe ainda não tem membros.")).toBeVisible();

  // Selecionar a partir da busca: marcar as duas pessoas e adicionar.
  await page.goto(`/coordenacao/pessoas?h=${oratoria}&modo=qualquer`);
  await expect(found(page, ana.id)).toHaveCount(1);
  await expectAccessible(page, "busca com seleção de equipe");
  await found(page, ana.id).getByRole("checkbox").check();
  await found(page, beto.id).getByRole("checkbox").check();
  await found(page, caio.id).getByRole("checkbox").check();
  await page.getByLabel("Destino", { exact: true }).selectOption(teamId);
  await page.getByRole("button", { name: "Adicionar à equipe" }).click();
  await expect(page.getByText("Pessoas adicionadas: 3.")).toBeVisible();
  await expect(member(page, ana.id)).toHaveCount(1);
  await expect(member(page, beto.id)).toHaveCount(1);
  expect((await openMemberships(ana.id)).map((m) => m.unit_id)).toEqual([teamId]);
  await expectAccessible(page, "equipe com membros");

  // Papéis pela casa (#526): só quem é de Esparta pode ser coordenador, só quem é de Atenas pode ser porta-voz.
  const roleOf = (id: string) => member(page, id).getByTestId("member-role");
  await expect(page.getByTestId("team-roles")).toContainText("Sem coordenador. Escolha alguém de Esparta");
  await expect(roleOf(caio.id)).toContainText("Militante · Atenas");
  await expect(member(page, caio.id).getByRole("button", { name: /^(Tornar coordenador|Passar a coordenação)/ })).toHaveCount(0);
  await expect(member(page, ana.id).getByRole("button", { name: /^(Tornar porta-voz|Passar o porta-voz)/ })).toHaveCount(0);
  await member(page, caio.id).getByRole("button", { name: /^Tornar porta-voz/ }).click();
  await expect(page.getByText("Porta-voz definido.")).toBeVisible();
  await expect(roleOf(caio.id)).toHaveAttribute("data-role", "spokesperson");
  await expectAccessible(page, "equipe com papéis");

  // Coordenador: um só; trocar tira o anterior; tirar deixa a equipe sem coordenador.
  await member(page, ana.id).getByRole("button", { name: /^Tornar coordenador/ }).click();
  await expect(page.getByText("Coordenador definido.")).toBeVisible();
  await expect(roleOf(ana.id)).toHaveAttribute("data-role", "lead");
  await member(page, beto.id).getByRole("button", { name: /^Passar a coordenação/ }).click();
  await expect(roleOf(beto.id)).toHaveAttribute("data-role", "lead");
  await expect(roleOf(ana.id)).toHaveAttribute("data-role", "militant");
  await member(page, beto.id).getByRole("button", { name: /^Tirar o coordenador/ }).click();
  await expect(page.getByText("A equipe ficou sem coordenador.")).toBeVisible();
  await expect(page.locator('[data-testid="member-role"][data-role="lead"]')).toHaveCount(0);

  // Cargo de antes da regra (gravado por fora, como nos dados antigos): fica, marcado, até alguém trocar.
  await member(page, caio.id).getByRole("button", { name: /^Tirar o porta-voz/ }).click();
  await expect(page.getByText("A equipe ficou sem porta-voz.")).toBeVisible();
  const old = await admin(`/rest/v1/unit_members?unit_id=eq.${teamId}&profile_id=eq.${caio.id}&left_at=is.null`, {
    method: "PATCH",
    body: JSON.stringify({ member_role: "lead" }),
  });
  expect(old.ok).toBe(true);
  await page.reload();
  await expect(member(page, caio.id).getByTestId("off-rule")).toBeVisible();
  await expect(page.getByTestId("team-roles")).toContainText("Fora da regra da casa: o coordenador deve ser de Esparta");
  await expect(page.getByTestId("team-roles")).not.toContainText("{house}");
  await member(page, ana.id).getByRole("button", { name: /^Passar a coordenação/ }).click();
  await expect(roleOf(ana.id)).toHaveAttribute("data-role", "lead");
  await expect(page.getByTestId("off-rule")).toHaveCount(0);

  // Com membros não há botão de arquivar; tirar um a um devolve a pessoa à unidade do estado.
  await expect(page.getByRole("button", { name: "Arquivar equipe" })).toHaveCount(0);
  await member(page, ana.id).getByRole("button", { name: /^Tirar da equipe/ }).click();
  await expect(page.getByText("Pessoa tirada da equipe.")).toBeVisible();
  await expect(member(page, ana.id)).toHaveCount(0);
  expect((await openMemberships(ana.id)).map((m) => m.unit_id)).toEqual([stateUnit]);
  await member(page, beto.id).getByRole("button", { name: /^Tirar da equipe/ }).click();
  await expect(member(page, beto.id)).toHaveCount(0);
  await member(page, caio.id).getByRole("button", { name: /^Tirar da equipe/ }).click();
  await expect(member(page, caio.id)).toHaveCount(0);

  // O `member_moved` de entrada e de saída ficou no audit_log, só com ids.
  const moves = await (await admin(`/rest/v1/audit_log?event=eq.member_moved&target_id=eq.${ana.id}&select=from_unit_id,to_unit_id&order=created_at.asc`)).json();
  expect(moves.at(-2)).toEqual({ from_unit_id: parent, to_unit_id: teamId });
  expect(moves.at(-1)).toEqual({ from_unit_id: teamId, to_unit_id: stateUnit });

  // Arquivar a equipe vazia: sai da lista e a página dela vira 404.
  await page.getByRole("button", { name: "Arquivar equipe" }).click();
  await expect(page.getByText("Equipe arquivada.")).toBeVisible();
  // Pela busca: a lista é paginada, e a falta na primeira página não provaria nada.
  await page.goto(`/coordenacao/equipes?q=${encodeURIComponent(teamName)}`);
  await expect(page.locator('[data-testid="team-item"]', { hasText: teamName })).toHaveCount(0);
  expect((await page.goto(`/coordenacao/equipes/${teamId}`))?.status()).toBe(404);
  await context.close();
});

test("quem não tem papel recebe 404, e o gestor de outro estado não vê a equipe", async ({ browser }) => {
  test.setTimeout(150_000);
  const plain = await createPerson("comum");
  const other = await createPerson("rj");
  await makeManager(other.id, "br.rj");
  const [parent] = await Promise.all([unitId(PARENT_PATH)]);
  const root = await createPerson("raiz2");
  await makeManager(root.id, "br");

  const rootContext = await browser.newContext();
  const rootPage = await rootContext.newPage();
  await signIn(rootPage, root.email);
  await rootPage.goto("/coordenacao/equipes");
  await rootPage.getByTestId("new-team").locator("summary").click(); // #675: recolhido no fim
  await rootPage.getByLabel("Dentro de").selectOption(parent);
  await rootPage.getByLabel(/^Nome da equipe/).fill(`Equipe fechada ${Date.now()}`);
  await rootPage.getByRole("button", { name: "Criar equipe" }).click();
  await expect(rootPage.getByText("Equipe criada.")).toBeVisible();
  const teamUrl = rootPage.url().split("?")[0] ?? "";

  const plainContext = await browser.newContext();
  const plainPage = await plainContext.newPage();
  await signIn(plainPage, plain.email);
  expect((await plainPage.goto("/coordenacao/equipes"))?.status()).toBe(404);
  expect((await plainPage.goto(teamUrl))?.status()).toBe(404);

  const otherContext = await browser.newContext();
  const otherPage = await otherContext.newPage();
  await signIn(otherPage, other.email);
  expect((await otherPage.goto(teamUrl))?.status()).toBe(404);

  await Promise.all([rootContext.close(), plainContext.close(), otherContext.close()]);
});
