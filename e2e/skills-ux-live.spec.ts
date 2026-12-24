import AxeBuilder from "@axe-core/playwright";
import { expect, test, type Browser, type Page } from "@playwright/test";
import { giveHouse } from "./give-house";
import { uniqueEmail } from "./unique-email";
import { TERM_VERSION } from "./term-version";

// Seleção e visualização de habilidades (#406), contra o Supabase local:
// - busca por sinônimo, com o termo destacado e os grupos com resultado abertos;
// - escolhidas em chips no topo, removíveis com um toque, e aviso de alteração não salva;
// - chips por grupo no perfil e na página da pessoa, só para quem a RLS libera (a coordenação vê; outro membro não);
// - sem rolagem horizontal a 390 px, com capturas a 390 px e 1280 px (em test-results/, e anexadas ao relatório).
// Para rodar, ver o topo de e2e/skills-live.spec.ts.
const API = process.env.E2E_LIVE_SUPABASE_URL;
const SERVICE = process.env.E2E_LIVE_SERVICE_KEY ?? process.env.E2E_LIVE_SERVICE_ROLE_KEY;
test.skip(!API || !SERVICE || !process.env.E2E_LIVE_ANON_KEY, "precisa do Supabase local e das chaves locais");
test.describe.configure({ mode: "serial" });

const SAO_PAULO = 3550308;
const PHONE = { width: 390, height: 844 };
const DESKTOP = { width: 1280, height: 900 };

const admin = (path: string, init: RequestInit = {}) =>
  fetch(`${API}${path}`, {
    ...init,
    headers: { apikey: SERVICE!, Authorization: `Bearer ${SERVICE}`, "Content-Type": "application/json", ...init.headers },
  });

const WCAG_TAGS = ["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa"];

const savedSkills = async (profileId: string): Promise<string[]> =>
  ((await (await admin(`/rest/v1/profile_skills?profile_id=eq.${profileId}&select=skill_id`)).json()) as { skill_id: string }[]).map((r) => r.skill_id);

const norm = (value: string) => value.normalize("NFD").replace(/\p{M}/gu, "").toLowerCase();

async function createPerson(tag: string): Promise<{ id: string; email: string }> {
  const email = uniqueEmail(`habux.${tag}`);
  const user = await (await admin("/auth/v1/admin/users", { method: "POST", body: JSON.stringify({ email, email_confirm: true }) })).json();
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
  return { id: user.id, email };
}

async function signIn(browser: Browser, email: string, viewport = PHONE): Promise<Page> {
  const page = await (await browser.newContext({ viewport })).newPage();
  const link = await (await admin("/auth/v1/admin/generate_link", { method: "POST", body: JSON.stringify({ type: "magiclink", email }) })).json();
  await page.goto(`/auth/confirmar?token_hash=${link.hashed_token ?? link.properties?.hashed_token}&type=email`);
  await page.getByRole("button", { name: "Entrar" }).click();
  await expect(page).toHaveURL(/\/(inicio|casa)$/);
  return page;
}

type Skill = { id: string; name: string; category: string; aliases: string[] };

async function catalog(): Promise<Skill[]> {
  return (await admin("/rest/v1/skills?active=eq.true&select=id,name,category,aliases&order=category,name")).json();
}

/** Marca as habilidades pelo mesmo caminho do produto: entra como a pessoa (JWT) e chama `set_my_skills`. */
async function setSkills(email: string, skillIds: string[]): Promise<void> {
  const anon = process.env.E2E_LIVE_ANON_KEY!;
  const link = await (await admin("/auth/v1/admin/generate_link", { method: "POST", body: JSON.stringify({ type: "magiclink", email }) })).json();
  const session = await fetch(`${API}/auth/v1/verify`, {
    method: "POST",
    headers: { apikey: anon, "Content-Type": "application/json" },
    body: JSON.stringify({ type: link.verification_type ?? "magiclink", token_hash: link.hashed_token }),
  });
  const { access_token: token } = (await session.json()) as { access_token: string };
  const res = await fetch(`${API}/rest/v1/rpc/set_my_skills`, {
    method: "POST",
    headers: { apikey: anon, Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
    body: JSON.stringify({ p_skill_ids: skillIds }),
  });
  expect(res.status, await res.clone().text()).toBeLessThan(300);
}

async function noHorizontalScroll(page: Page): Promise<void> {
  const widths = await page.evaluate(() => ({ scroll: document.documentElement.scrollWidth, client: document.documentElement.clientWidth }));
  expect(widths.scroll).toBeLessThanOrEqual(widths.client);
}

async function capture(page: Page, name: string, fullPage = true): Promise<void> {
  const path = test.info().outputPath(`${name}.png`);
  await page.screenshot({ path, fullPage });
  await test.info().attach(name, { path, contentType: "image/png" });
}

test("acha por sinônimo, destaca o termo, tira com um toque e avisa o que não foi salvo", async ({ browser }) => {
  const skills = await catalog();
  // Um sinônimo que não aparece no nome nem no grupo: a busca só acha por ele.
  const bySynonym = skills.find((s) => s.aliases.some((a) => a.length >= 4 && !norm(`${s.name} ${s.category}`).includes(a)));
  expect(bySynonym, "o catálogo precisa de uma habilidade com sinônimo").toBeTruthy();
  const alias = bySynonym!.aliases.find((a) => a.length >= 4 && !norm(`${bySynonym!.name} ${bySynonym!.category}`).includes(a))!;
  const person = await createPerson("seleciona");
  const page = await signIn(browser, person.email);
  await page.goto("/conta/habilidades");
  await expect(page.getByTestId("skills-counter")).toContainText("0 de 10 escolhidas");
  await noHorizontalScroll(page);

  await page.getByLabel("Buscar habilidade").fill(alias.toUpperCase());
  const option = page.getByRole("checkbox", { name: new RegExp(bySynonym!.name) });
  await expect(option).toBeVisible();
  const label = page.locator("label").filter({ has: option });
  await expect(label).toContainText("achada por:");
  await expect(label.locator("mark")).toHaveText(new RegExp(alias, "i"));
  await option.check();
  await expect(page.getByTestId("skills-counter")).toContainText("1 de 10 escolhidas");
  await expect(page.getByTestId("skills-unsaved")).toBeVisible();

  // Tirar pelo chip, com um toque: desmarca a caixa e o aviso some (voltou ao salvo).
  await page.getByRole("button", { name: `Tirar ${bySynonym!.name}` }).click();
  await expect(option).not.toBeChecked();
  await expect(page.getByTestId("skills-unsaved")).toHaveCount(0);

  // Busca sem resultado oferece sugerir o termo, que vai para o campo de sugestão.
  await page.getByLabel("Buscar habilidade").fill("zzqx habilidade inexistente");
  await page.getByRole("button", { name: /Sugerir “zzqx habilidade inexistente”/ }).click();
  await expect(page.getByLabel("Nome da habilidade")).toHaveValue("zzqx habilidade inexistente");
  await expect(page.getByLabel("Nome da habilidade")).toBeFocused();

  // Seis de grupos diferentes: no celular, 3 chips e "+3"; salvar no rodapé fixo.
  await page.getByLabel("Buscar habilidade").fill("");
  const six = skills.filter((s, i, all) => all.findIndex((o) => o.category === s.category) === i).slice(0, 6);
  for (const skill of six) {
    await page.getByLabel("Buscar habilidade").fill(skill.name);
    await page.getByRole("checkbox", { name: skill.name, exact: true }).check();
  }
  await page.getByLabel("Buscar habilidade").fill("");
  await expect(page.getByTestId("skills-counter")).toContainText("6 de 10 escolhidas");
  await expect(page.getByTestId("chosen-skill").filter({ visible: true })).toHaveCount(3);
  await expect(page.getByRole("button", { name: "+3" })).toBeVisible();
  await noHorizontalScroll(page);
  // Captura da tela do celular como a pessoa a vê: um grupo aberto no meio, a barra no topo e "Salvar" no rodapé.
  const openGroup = page.getByTestId("skill-group").nth(2);
  await openGroup.locator("summary").click();
  await openGroup.locator("label").first().scrollIntoViewIfNeeded();
  await capture(page, "habilidades-escolha-390", false);
  await page.getByRole("button", { name: "+3" }).click();
  await expect(page.getByTestId("chosen-skill").filter({ visible: true })).toHaveCount(6);
  await page.getByRole("button", { name: "Salvar habilidades" }).click();
  await expect(page.getByText("Habilidades salvas.")).toBeVisible();
  await expect.poll(() => savedSkills(person.id)).toHaveLength(6);

  // Tirar pelo chip e salvar: a remoção persiste (o aviso "salvas" já estava na tela: espera o banco).
  await page.getByRole("button", { name: `Tirar ${six[0]!.name}` }).click();
  await expect(page.getByTestId("skills-unsaved")).toBeVisible();
  await page.getByRole("button", { name: "Salvar habilidades" }).click();
  await expect.poll(() => savedSkills(person.id)).toHaveLength(5);
  expect(await savedSkills(person.id)).not.toContain(six[0]!.id);
  await expect(page.getByTestId("skills-unsaved")).toHaveCount(0);

  // O perfil mostra os chips por grupo.
  await page.goto("/conta/dados");
  const card = page.getByTestId("profile-skills");
  await expect(card.getByTestId("skill-chip")).toHaveCount(5);
  for (const skill of six.slice(1)) await expect(card).toContainText(skill.name);
  await noHorizontalScroll(page);
  await card.scrollIntoViewIfNeeded();
  await capture(page, "perfil-habilidades-390");

  // No computador, todas as escolhidas aparecem, sem "+N".
  const desktop = await signIn(browser, person.email, DESKTOP);
  await desktop.goto("/conta/habilidades");
  await expect(desktop.getByTestId("chosen-skill").filter({ visible: true })).toHaveCount(5);
  await expect(desktop.getByRole("button", { name: /^\+\d/ })).toBeHidden();
  await desktop.getByLabel("Buscar habilidade").fill(alias);
  // Acessibilidade com a busca preenchida: inclui o contraste do <mark> e dos chips.
  await expect(desktop.locator("mark").first()).toBeVisible();
  const { violations } = await new AxeBuilder({ page: desktop }).withTags(WCAG_TAGS).analyze();
  expect(violations.map((v) => `${v.id}: ${v.nodes.map((n) => n.target.join(" ")).join(", ")}`)).toEqual([]);
  await capture(desktop, "habilidades-escolha-1280");
  await desktop.goto("/conta/dados");
  await capture(desktop, "perfil-habilidades-1280");

  // Salvamento que falha: a mudança continua pendente e sair da página volta a pedir confirmação.
  const again = await signIn(browser, person.email);
  await again.goto("/conta/habilidades");
  await again.getByRole("button", { name: `Tirar ${six[1]!.name}` }).click();
  await again.getByTestId("skills-counter").evaluate((counter) => {
    const invalid = Object.assign(document.createElement("input"), { type: "hidden", name: "habilidade", value: "nao-e-um-id" });
    counter.closest("form")?.append(invalid);
  });
  await again.getByRole("button", { name: "Salvar habilidades" }).click();
  await expect(again.getByRole("alert").filter({ hasText: "Confira" })).toBeVisible();
  await expect(again.getByTestId("skills-unsaved")).toBeVisible();
  expect(await savedSkills(person.id)).toHaveLength(5);
  const leaving = again.waitForEvent("dialog");
  await again.close({ runBeforeUnload: true });
  const dialog = await leaving;
  expect(dialog.type()).toBe("beforeunload");
  await dialog.accept();
});

test("na página da pessoa, os chips aparecem para a coordenação e não para outro membro", async ({ browser }) => {
  const [first, second] = await catalog();
  const owner = await createPerson("dona");
  const other = await createPerson("vizinho");
  const root = await createPerson("raiz");
  const [unit] = await (await admin("/rest/v1/units?path=eq.br&select=id")).json();
  const role = await admin("/rest/v1/role_assignments", {
    method: "POST",
    headers: { Prefer: "return=minimal" },
    body: JSON.stringify({ profile_id: root.id, role: "manager", unit_id: unit.id }),
  });
  expect(role.status).toBe(201);
  await setSkills(owner.email, [first!.id, second!.id]);

  // Outro membro abre a página da pessoa, mas a RLS não libera as habilidades: nem a seção aparece.
  const memberPage = await signIn(browser, other.email);
  await memberPage.goto(`/pessoas/${owner.id}`);
  await expect(memberPage.getByRole("heading", { level: 1 })).toBeVisible();
  await expect(memberPage.getByTestId("skill-chips")).toHaveCount(0);
  await expect(memberPage.getByRole("heading", { name: "Habilidades" })).toHaveCount(0);

  // A coordenação do escopo vê.
  const rootPage = await signIn(browser, root.email, DESKTOP);
  await rootPage.goto(`/pessoas/${owner.id}`);
  await expect(rootPage.getByTestId("skill-chip")).toHaveCount(2);
  await expect(rootPage.getByTestId("skill-chips")).toContainText(first!.name);
  await capture(rootPage, "pessoa-habilidades-1280");

  // A própria pessoa também vê as dela.
  const ownerPage = await signIn(browser, owner.email);
  await ownerPage.goto(`/pessoas/${owner.id}`);
  await expect(ownerPage.getByTestId("skill-chip")).toHaveCount(2);
  await noHorizontalScroll(ownerPage);
  await capture(ownerPage, "pessoa-habilidades-390");
});

// Com dez escolhidas de nome longo, a barra fixa chegava a ocupar a janela toda e cobria as caixas de marcar.
test("com dez escolhidas de nome longo, a barra fixa deixa a lista alcançável", async ({ browser }) => {
  const longest = (await catalog()).sort((a, b) => b.name.length - a.name.length).slice(0, 10);
  const person = await createPerson("barra");
  await setSkills(person.email, longest.map((s) => s.id));
  for (const viewport of [{ width: 1280, height: 720 }, PHONE]) {
    const page = await signIn(browser, person.email, viewport);
    await page.goto("/conta/habilidades");
    await expect(page.getByTestId("skills-counter")).toContainText("10 de 10 escolhidas");
    if (viewport === PHONE) await page.getByRole("button", { name: "+7" }).click();
    const bar = await page.getByTestId("skills-chosen-bar").boundingBox();
    // Até meia janela: o meio, onde a rolagem deixa o item, fica livre.
    expect(bar!.height, `barra a ${viewport.width}px`).toBeLessThanOrEqual(viewport.height * 0.5);
    const box = page.getByRole("checkbox", { checked: true }).last();
    await box.uncheck({ timeout: 5000 });
    await expect(page.getByTestId("skills-counter")).toContainText("9 de 10 escolhidas");
    const { violations } = await new AxeBuilder({ page }).withTags(WCAG_TAGS).analyze();
    expect(violations.map((v) => `${v.id}: ${v.nodes.slice(0, 5).map((n) => n.target.join(" ")).join(", ")}`)).toEqual([]);
    await page.context().close();
  }
});
