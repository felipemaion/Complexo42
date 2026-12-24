import { createCipheriv, randomBytes } from "node:crypto";
import AxeBuilder from "@axe-core/playwright";
import { expect, test, type Browser, type Page } from "@playwright/test";
import { giveHouse } from "./give-house";
import { uniqueEmail } from "./unique-email";
import { TERM_VERSION } from "./term-version";

// Papéis por escopo (#22, ADR 0002), contra o Supabase local: a gestora estadual dá um papel pelo
// e-mail numa unidade abaixo da dela, a resposta é a mesma para e-mail sem conta e para unidade fora
// do escopo (o banco recusa em silêncio), cada concessão e revogação deixam uma linha no audit_log,
// e quem não coordena não abre a tela. Sem Supabase (o CI sem banco): só a proteção da rota. Para
// rodar com o banco, ver o topo de e2e/coordination-live.spec.ts.
const API = process.env.E2E_LIVE_SUPABASE_URL;
const SERVICE_KEY = process.env.E2E_LIVE_SERVICE_KEY ?? process.env.E2E_LIVE_SERVICE_ROLE_KEY;
const LIVE = Boolean(API && process.env.E2E_LIVE_ANON_KEY && SERVICE_KEY);
const WCAG_TAGS = ["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa"];

/** Sem rolagem horizontal e sem violação de acessibilidade no celular (390 px) e no desktop (1440 px). */
async function expectUsable(page: Page, where: string): Promise<void> {
  for (const width of [390, 1440]) {
    await page.setViewportSize({ width, height: 900 });
    const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
    expect(overflow, `rolagem horizontal em ${where} (${width}px)`).toBeLessThanOrEqual(0);
    const { violations } = await new AxeBuilder({ page }).withTags(WCAG_TAGS).exclude("iframe").analyze();
    expect(violations.map((v) => `${v.id}: ${v.nodes.map((n) => n.target.join(" ")).join(", ")}`), `${where} (${width}px)`).toEqual([]);
  }
}

/** O formato do ADR 0003 §3, com a mesma chave de teste do app (playwright.config.ts). */
function encryptName(name: string, rowId: string): string {
  const iv = randomBytes(12);
  const cipher = createCipheriv("aes-256-gcm", Buffer.from(process.env.E2E_FIELD_ENCRYPTION_KEY!, "base64"), iv);
  cipher.setAAD(Buffer.from(`profiles.display_name_enc.${rowId}`));
  const body = Buffer.concat([cipher.update(name, "utf8"), cipher.final(), cipher.getAuthTag()]);
  return `v1.${iv.toString("base64url")}.${body.toString("base64url")}`;
}

test("sem sessão, a tela de papéis manda para o login", async ({ page }) => {
  await page.goto("/coordenacao/papeis");
  await expect(page).toHaveURL(new RegExp(`/entrar\\?next=${encodeURIComponent("/coordenacao/papeis")}$`));
});

test.describe("papéis com o Supabase local", () => {
  test.skip(!LIVE, "precisa do Supabase local e das chaves locais (ver e2e/coordination-live.spec.ts)");
  test.describe.configure({ mode: "serial" });

  const SAO_PAULO = 3550308;
  const DONE = "Pedido concluído. Se o e-mail é de alguém ativo na sua área e o papel pode ser dado nessa unidade, a pessoa já tem o papel.";

  const admin = (path: string, init: RequestInit = {}) =>
    fetch(`${API}${path}`, {
      ...init,
      headers: { apikey: SERVICE_KEY!, Authorization: `Bearer ${SERVICE_KEY}`, "Content-Type": "application/json", ...init.headers },
    });

  async function unitId(path: string): Promise<string> {
    const [unit] = await (await admin(`/rest/v1/units?path=eq.${path}&select=id`)).json();
    return unit.id;
  }

  async function openSession(browser: Browser, email: string): Promise<Page> {
    const link = await (await admin("/auth/v1/admin/generate_link", { method: "POST", body: JSON.stringify({ type: "magiclink", email }) })).json();
    const page = await (await browser.newContext()).newPage();
    await page.goto(`/auth/confirmar?token_hash=${link.hashed_token}&type=${link.verification_type}`);
    await page.getByRole("button", { name: "Entrar" }).click();
    await page.waitForURL((url) => !url.pathname.startsWith("/auth/"));
    return page;
  }

  /** Pessoa ativa em São Paulo (entra na unidade do estado), já com o aceite do termo v1. */
  async function activeMember(tag: string, managerOf?: string, at: { house?: string; inUnit?: string; name?: string } = {}): Promise<{ email: string; id: string }> {
    const email = uniqueEmail(`papeis.${tag}`);
    const user = await (await admin("/auth/v1/admin/users", { method: "POST", body: JSON.stringify({ email, email_confirm: true }) })).json();
    const profile = await admin("/rest/v1/profiles", {
      method: "POST",
      headers: { Prefer: "return=minimal" },
      body: JSON.stringify({
        id: user.id,
        display_name_enc: at.name ? encryptName(at.name, user.id) : "v1.AAAAAAAAAAAAAAAA.BBBBBBBBBBBBBBBBBBBBBB",
        municipality_code: SAO_PAULO,
        consent_version: "v1",
        access_status: "active",
        status: "active",
      }),
    });
    expect(profile.status).toBe(201);
    await giveHouse(admin, user.id, at.house);
    if (at.inUnit) {
      // A casa já põe a pessoa na unidade da área (o estado); sai dela antes de entrar na região.
      await admin(`/rest/v1/unit_members?profile_id=eq.${user.id}&left_at=is.null`, { method: "PATCH", body: JSON.stringify({ left_at: new Date().toISOString() }) });
      const placed = await admin("/rest/v1/unit_members", { method: "POST", headers: { Prefer: "return=minimal" }, body: JSON.stringify({ unit_id: await unitId(at.inUnit), profile_id: user.id }) });
      expect(placed.status).toBe(201);
    }
    const consent = await admin("/rest/v1/consent_acceptances", {
      method: "POST",
      headers: { Prefer: "return=minimal" },
      body: JSON.stringify({ user_id: user.id, version: TERM_VERSION }),
    });
    expect(consent.status).toBe(201);
    if (managerOf) {
      const role = await admin("/rest/v1/role_assignments", {
        method: "POST",
        headers: { Prefer: "return=minimal" },
        body: JSON.stringify({ profile_id: user.id, role: "manager", unit_id: await unitId(managerOf) }),
      });
      expect(role.status).toBe(201);
    }
    return { email, id: user.id };
  }

  async function roles(profileId: string): Promise<{ id: string; unit_id: string; granted_by: string; revoked_at: string | null; revoked_by: string | null }[]> {
    return (await admin(`/rest/v1/role_assignments?profile_id=eq.${profileId}&select=id,unit_id,granted_by,revoked_at,revoked_by`)).json();
  }

  async function auditCount(event: string, actor: string, target: string): Promise<number> {
    const rows = await (await admin(`/rest/v1/audit_log?event=eq.${event}&actor_id=eq.${actor}&target_id=eq.${target}&select=event`)).json();
    return rows.length;
  }

  async function grant(page: Page, email: string, unit: string) {
    // A estadual também vê o formulário de líder de casa (#540), com o mesmo campo: o do papel é o que tem "Dar o papel".
    await page.locator("form").filter({ has: page.getByRole("button", { name: "Dar o papel" }) }).getByLabel("E-mail de login da pessoa").fill(email);
    await page.locator(`select[name="papel"]`).selectOption("monitor");
    await page.locator(`select[name="unidade"]`).selectOption(unit);
    await page.getByRole("button", { name: "Dar o papel" }).click();
    await expect(page.getByTestId("role-grant-done")).toHaveText(DONE);
  }

  test("gestora estadual dá, lista e retira um papel abaixo da unidade dela, com rastro", async ({ browser, baseURL }) => {
    const manager = await activeMember("gestora", "br.sp");
    const person = await activeMember("alvo");
    const abc = await unitId("br.sp.abc");
    const otherState = await unitId("br.mg.central");

    const page = await openSession(browser, manager.email);
    await page.goto("/coordenacao");
    await page.getByRole("link", { name: "Papéis da coordenação" }).click();
    await expect(page).toHaveURL(`${baseURL}/coordenacao/papeis`);
    // Líder de casa (#540): a estadual nomeia no próprio estado e nas regiões abaixo dele, nunca em outro estado.
    const leaders = page.getByTestId("house-leaders");
    await expect(leaders.getByRole("heading", { name: "Líderes de casa", exact: true })).toBeVisible();
    const territory = leaders.getByLabel("Território");
    await expect(territory.locator(`option[value="${abc}"]`)).toHaveCount(1);
    await expect(territory.locator(`option[value="${await unitId("br.sp")}"]`)).toHaveCount(1);
    await expect(territory.locator(`option[value="${await unitId("br.mg")}"]`)).toHaveCount(0);
    await expect(territory.locator(`option[value="${otherState}"]`)).toHaveCount(0);

    // Só unidades abaixo da dela: a de outro estado nem aparece.
    const unitSelect = page.locator(`select[name="unidade"]`);
    await expect(unitSelect.locator(`option[value="${abc}"]`)).toHaveCount(1);
    await expect(unitSelect.locator(`option[value="${otherState}"]`)).toHaveCount(0);

    await grant(page, person.email.toUpperCase(), abc);
    const [granted] = await roles(person.id);
    expect(granted).toEqual({ id: expect.any(String), unit_id: abc, granted_by: manager.id, revoked_at: null, revoked_by: null });
    expect(await auditCount("role_granted", manager.id, person.id)).toBe(1);

    // Resposta neutra: e-mail sem conta, e unidade fora do escopo forçada no formulário (o banco recusa em silêncio).
    await grant(page, uniqueEmail("ninguem"), abc);
    await unitSelect.evaluate((select, value) => {
      const option = (select as HTMLSelectElement).options[1];
      if (option) option.value = value;
    }, otherState);
    await grant(page, person.email, otherState);
    expect((await roles(person.id)).map((row) => row.unit_id)).toEqual([abc]);
    expect(await auditCount("role_granted", manager.id, person.id)).toBe(1);

    // Lista e retira (o banco local é compartilhado: a linha é achada pelo id da atribuição).
    await page.goto("/coordenacao/papeis");
    const row = page.getByTestId("role-row").filter({ has: page.locator(`input[value="${granted?.id}"]`) });
    await expect(row).toContainText("Incubadora ABC");
    await expect(row).toContainText("Monitor");
    // No celular, a tabela some e cada papel vira um cartão numa lista, com o Retirar à vista (relatório de UX
    // 2026-12-16, A9); o rótulo do botão diz de quem é o papel e onde.
    await page.setViewportSize({ width: 390, height: 900 });
    await expect(row).toBeHidden();
    const card = page
      .getByRole("list", { name: "Papéis que você pode retirar" })
      .getByRole("listitem")
      .filter({ has: page.locator(`input[value="${granted?.id}"]`) });
    await expect(card).toContainText("Incubadora ABC");
    await expect(card).toContainText("Monitor");
    // O nome acessível leva papel e unidade: a mesma pessoa pode ter o mesmo papel em duas unidades (revisão do #705).
    const retire = card.getByRole("button", { name: /^Retirar: .*, Monitor, .*Incubadora ABC$/ });
    await retire.scrollIntoViewIfNeeded();
    await expect(retire).toBeInViewport({ ratio: 1 });
    await expectUsable(page, "lista de papéis");
    await page.setViewportSize({ width: 390, height: 900 });
    await retire.click();
    await expect(page.getByRole("status")).toHaveText("Papel retirado.");
    const [revoked] = await roles(person.id);
    expect(revoked?.revoked_at).not.toBeNull();
    expect(revoked?.revoked_by).toBe(manager.id);
    expect(await auditCount("role_revoked", manager.id, person.id)).toBe(1);
    await expect(card).toHaveCount(0);
  });

  test("coordenador regional nomeia o líder de uma casa na incubadora e retira (#526)", async ({ browser }) => {
    const manager = await activeMember("regional", "br.sp.abc");
    // Líder de casa só de quem já é da casa e da região (#526): `person` é de Atenas e está na região; `outside` é de
    // Atenas, mas de fora dela e do alcance de quem nomeia: não é nomeada, e a tela diz o que conferir, sem dizer o motivo.
    const person = await activeMember("lider-casa", undefined, { house: "atenas", inUnit: "br.sp.abc", name: "Líder Fictícia" });
    const outside = await activeMember("lider-fora", undefined, { house: "atenas" });
    const abc = await unitId("br.sp.abc");
    const page = await openSession(browser, manager.email);
    await page.goto("/coordenacao/papeis");
    const section = page.getByTestId("house-leaders");
    await expect(section).toContainText("Incubadora ABC");

    await section.getByLabel("E-mail de login da pessoa").fill(outside.email);
    await section.locator(`select[name="casa"]`).selectOption("atenas");
    await section.getByRole("button", { name: "Nomear líder de casa" }).click();
    await expect(section.getByRole("alert")).toHaveText(/^Ninguém foi nomeado\. Confira/);
    await expect(page.getByTestId("house-leader-done")).toHaveCount(0);
    const outsideRoles = (await (await admin(`/rest/v1/role_assignments?profile_id=eq.${outside.id}&role=eq.house_coordinator&select=id`)).json()) as unknown[];
    expect(outsideRoles).toEqual([]);

    await page.goto("/coordenacao/papeis");
    await section.getByLabel("E-mail de login da pessoa").fill(person.email);
    await section.locator(`select[name="casa"]`).selectOption("atenas");
    await section.getByRole("button", { name: "Nomear líder de casa" }).click();
    await expect(page.getByTestId("house-leader-done")).toBeVisible();
    const leaders = async () =>
      (await (await admin(`/rest/v1/role_assignments?profile_id=eq.${person.id}&role=eq.house_coordinator&select=id,unit_id,house_key,granted_by,revoked_at,revoked_by`)).json()) as {
        id: string;
        unit_id: string;
        house_key: string;
        granted_by: string;
        revoked_at: string | null;
        revoked_by: string | null;
      }[];
    const [granted] = await leaders();
    expect(granted).toMatchObject({ unit_id: abc, house_key: "atenas", granted_by: manager.id, revoked_at: null });

    await page.goto("/coordenacao/papeis");
    const row = page.getByTestId("house-leader-row").filter({ has: page.locator(`input[value="${granted?.id}"]`) });
    await expect(row).toContainText("Atenas");
    // Da região, o nome do líder é legível pelo coordenador regional (antes da regra, quem vinha de fora aparecia "Sem nome").
    await expect(row).toContainText("Líder Fictícia");
    await row.getByRole("button", { name: /^Retirar/ }).click();
    await expect(page.getByRole("status")).toHaveText("Papel retirado.");
    const [revoked] = await leaders();
    expect(revoked?.revoked_by).toBe(manager.id);
  });

  test("coordenação nacional nomeia o líder de uma casa num estado e retira (#540)", async ({ browser }) => {
    const manager = await activeMember("nacional", "br");
    const person = await activeMember("lider-estado", undefined, { house: "esparta", inUnit: "br.sp.abc", name: "Líder Estadual Fictícia" });
    const sp = await unitId("br.sp");
    const page = await openSession(browser, manager.email);
    await page.goto("/coordenacao/papeis");
    const section = page.getByTestId("house-leaders");
    await expect(section.getByRole("heading", { name: "Líderes de casa", exact: true })).toBeVisible();
    await expectUsable(page, "líderes de casa da coordenação nacional");

    // Pessoa que a nacional já gere, mas de outro território: a tela diz o motivo e ninguém é nomeado.
    await section.getByLabel("E-mail de login da pessoa").fill(person.email);
    await section.getByLabel("Território").selectOption(await unitId("br.mg"));
    await section.locator('select[name="casa"]').selectOption("esparta");
    await section.getByRole("button", { name: "Nomear líder de casa" }).click();
    await expect(section.getByRole("alert")).toContainText("Ninguém foi nomeado: essa pessoa não está no território escolhido.");
    await expect(page.getByTestId("house-leader-done")).toHaveCount(0);
    await expectUsable(page, "líderes de casa, fora do território");

    // O que foi preenchido fica: basta trocar o território.
    await expect(section.getByLabel("E-mail de login da pessoa")).toHaveValue(person.email);
    await expect(section.locator('select[name="casa"]')).toHaveValue("esparta");
    // Agrupado por estado (revisão do #597): São Paulo é um optgroup, com o próprio estado como "Todo o estado".
    await expect(section.locator('optgroup[label="São Paulo"] option').first()).toHaveText("Todo o estado");
    await section.getByLabel("Território").selectOption(sp);
    await section.locator('select[name="casa"]').selectOption("esparta");
    await section.getByRole("button", { name: "Nomear líder de casa" }).click();
    await expect(page.getByTestId("house-leader-done")).toHaveText("Pronto! A pessoa agora é líder da casa nesse território.");
    const leaders = async () =>
      (await (await admin(`/rest/v1/role_assignments?profile_id=eq.${person.id}&role=eq.house_coordinator&select=id,unit_id,house_key,granted_by,revoked_by`)).json()) as {
        id: string;
        unit_id: string;
        house_key: string;
        granted_by: string;
        revoked_by: string | null;
      }[];
    const [granted] = await leaders();
    expect(granted).toMatchObject({ unit_id: sp, house_key: "esparta", granted_by: manager.id });

    await page.goto("/coordenacao/papeis");
    const row = page.getByTestId("house-leader-row").filter({ has: page.locator(`input[value="${granted?.id}"]`) });
    await expect(row).toContainText("Esparta");
    await expect(row).toContainText("São Paulo");
    // No celular, um cartão numa lista (role=list), com o Retirar à vista, sem rolar uma tabela de lado (revisões do
    // #597 e do #598); a tabela some (display: none).
    await page.setViewportSize({ width: 390, height: 900 });
    await expect(row).toBeHidden();
    const cards = page.getByRole("list", { name: "Líderes de casa nomeados" });
    const card = cards.getByRole("listitem").filter({ has: page.locator(`input[value="${granted?.id}"]`) });
    await expect(card).toContainText("Esparta");
    await card.scrollIntoViewIfNeeded();
    await expect(card.getByRole("button", { name: /^Retirar/ })).toBeInViewport({ ratio: 1 });
    await expectUsable(page, "lista de líderes de casa");
    // `expectUsable` termina no desktop, onde o cartão some: volta ao celular para retirar por ele.
    await page.setViewportSize({ width: 390, height: 900 });
    await card.getByRole("button", { name: /^Retirar/ }).click();
    await expect(page.getByRole("status")).toHaveText("Papel retirado.");
    const [revoked] = await leaders();
    expect(revoked?.revoked_by).toBe(manager.id);
  });

  test("quem não coordena não abre a tela de papéis", async ({ browser, baseURL }) => {
    const member = await activeMember("membro");
    const page = await openSession(browser, member.email);
    await page.goto("/coordenacao/papeis");
    await expect(page).toHaveURL(`${baseURL}/inicio`);
  });
});
