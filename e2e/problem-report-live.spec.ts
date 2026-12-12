import { createCipheriv, randomBytes } from "node:crypto";
import AxeBuilder from "@axe-core/playwright";
import { expect, test, type Browser, type Page } from "@playwright/test";
import { giveHouse } from "./give-house";
import { uniqueEmail } from "./unique-email";

// "Reportar problema" (#604), contra o Supabase local: a pessoa envia de uma tela logada, só o caminho é guardado; o
// tech_admin lê a fila e marca como tratado; os demais não abrem a fila. Para rodar com o banco, ver o topo de
// e2e/coordination-live.spec.ts. Com CAPTURAS_DIR, grava as telas do PR (pessoas fictícias).
const API = process.env.E2E_LIVE_SUPABASE_URL;
const SERVICE_KEY = process.env.E2E_LIVE_SERVICE_KEY ?? process.env.E2E_LIVE_SERVICE_ROLE_KEY;
const LIVE = Boolean(API && process.env.E2E_LIVE_ANON_KEY && SERVICE_KEY);
const CAPTURES = process.env.CAPTURAS_DIR;

/** Sem rolagem horizontal nem violação de acessibilidade no celular (390 px) e no desktop (1440 px). */
async function expectUsable(page: Page, name: string): Promise<void> {
  for (const [label, width] of [["celular", 390], ["desktop", 1440]] as const) {
    await page.setViewportSize({ width, height: 900 });
    const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
    expect(overflow, `rolagem horizontal em ${name} (${width}px)`).toBeLessThanOrEqual(0);
    const { violations } = await new AxeBuilder({ page }).withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa"]).analyze();
    expect(violations.map((v) => `${v.id}: ${v.nodes.map((n) => n.target.join(" ")).join(", ")}`), `${name} (${width}px)`).toEqual([]);
    if (CAPTURES) await page.screenshot({ path: `${CAPTURES}/${name}-${label}.png`, fullPage: true });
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

test.describe("relatos de problema com o Supabase local", () => {
  test.skip(!LIVE, "precisa do Supabase local e das chaves locais (ver e2e/coordination-live.spec.ts)");

  const admin = (path: string, init: RequestInit = {}) =>
    fetch(`${API}${path}`, {
      ...init,
      headers: { apikey: SERVICE_KEY!, Authorization: `Bearer ${SERVICE_KEY}`, "Content-Type": "application/json", ...init.headers },
    });
  const insert = async (table: string, row: object) => {
    const response = await admin(`/rest/v1/${table}`, { method: "POST", headers: { Prefer: "return=minimal" }, body: JSON.stringify(row) });
    expect(response.status, table).toBe(201);
  };

  async function activeMember(tag: string, name: string): Promise<{ email: string; id: string }> {
    const email = uniqueEmail(`relatos.${tag}`);
    const user = await (await admin("/auth/v1/admin/users", { method: "POST", body: JSON.stringify({ email, email_confirm: true }) })).json();
    await insert("profiles", {
      id: user.id,
      display_name_enc: encryptName(name, user.id),
      municipality_code: 3550308,
      consent_version: "v1",
      access_status: "active",
      status: "active",
    });
    await giveHouse(admin, user.id);
    await insert("consent_acceptances", { user_id: user.id, version: "v1" });
    return { email, id: user.id };
  }

  async function openSession(browser: Browser, email: string): Promise<Page> {
    const link = await (await admin("/auth/v1/admin/generate_link", { method: "POST", body: JSON.stringify({ type: "magiclink", email }) })).json();
    const page = await (await browser.newContext()).newPage();
    await page.goto(`/auth/confirmar?token_hash=${link.hashed_token}&type=${link.verification_type}`);
    await page.getByRole("button", { name: "Entrar" }).click();
    await page.waitForURL((url) => !url.pathname.startsWith("/auth/"));
    return page;
  }

  test("a pessoa envia da tela em que está e o tech_admin trata na fila (#604)", async ({ browser }) => {
    const person = await activeMember("membro", "Ana Paula Souza");
    const tech = await activeMember("tech", "Igor Nunes");
    const [root] = await (await admin("/rest/v1/units?parent_id=is.null&select=id")).json();
    await insert("role_assignments", { profile_id: tech.id, role: "tech_admin", unit_id: root.id });
    const message = `O botão de salvar não responde ${Date.now()}`;

    // Envio: a query string da tela não é guardada.
    const page = await openSession(browser, person.email);
    await page.goto("/conta?token=segredo");
    const report = page.getByTestId("report-problem");
    // Só com o teclado: o botão abre com Enter, e o Tab leva ao campo e ao Enviar. Alvos de toque de 44 px ou mais.
    await report.locator("summary").focus();
    await page.keyboard.press("Enter");
    await page.keyboard.press("Tab");
    await expect(report.getByLabel("O que aconteceu?")).toBeFocused();
    await page.keyboard.type(message);
    await page.setViewportSize({ width: 390, height: 900 });
    for (const target of [report.locator("summary"), report.getByRole("button", { name: "Enviar" })]) {
      expect((await target.boundingBox())?.height).toBeGreaterThanOrEqual(44);
    }
    await expectUsable(page, "1-formulario");
    await report.getByRole("button", { name: "Enviar" }).focus();
    await page.keyboard.press("Enter");
    await expect(report.getByRole("status")).toHaveText("Recebemos o seu relato. Obrigado!");
    // Enviado: o formulário fecha; fica a confirmação e "Relatar outro problema".
    await expect(report.getByLabel("O que aconteceu?")).toHaveCount(0);
    await expect(report.getByRole("button", { name: "Relatar outro problema" })).toBeFocused();
    await expectUsable(page, "2-enviado");
    const [saved] = await (await admin(`/rest/v1/problem_reports?reporter_id=eq.${person.id}&select=route,message,status&order=created_at`)).json();
    expect(saved).toEqual({ route: "/conta", message, status: "new" });

    // Mais 4 na hora; o 6º bate no limite e a tela diz quando tentar de novo.
    const sendAnother = async (text: string) => {
      await report.getByRole("button", { name: "Relatar outro problema" }).click();
      await expect(report.getByLabel("O que aconteceu?")).toBeFocused();
      await report.getByLabel("O que aconteceu?").fill(text);
      await report.getByRole("button", { name: "Enviar" }).click();
    };
    for (let i = 2; i <= 5; i++) {
      await sendAnother(`Outro problema ${i}`);
      await expect(report.getByRole("status")).toBeVisible();
    }
    await sendAnother("O sexto");
    await expect(report.getByRole("alert")).toHaveText(/Tente de novo em (59|60) min\./);
    await expect(report.getByLabel("O que aconteceu?")).toHaveValue("O sexto");
    await expectUsable(page, "5-limite");

    // Quem não é tech_admin não vê o link nem abre a fila.
    await expect(page.getByRole("link", { name: "Abrir a fila" })).toHaveCount(0);
    await page.goto("/conta/relatos");
    await expect(page.getByTestId("problem-report")).toHaveCount(0);
    await expect(page.getByRole("heading", { name: "Relatos de problema" })).toHaveCount(0);

    // O tech_admin lê, marca como tratado e o banco registra quem.
    const triage = await openSession(browser, tech.email);
    await triage.goto("/conta");
    await triage.getByRole("link", { name: "Abrir a fila" }).click();
    const card = triage.getByTestId("problem-report").filter({ hasText: message });
    await expect(card).toContainText("Ana Paula Souza");
    await expect(card).toContainText("/conta");
    await expect(card).toContainText("Novo");
    await expectUsable(triage, "3-fila");
    await card.getByRole("button", { name: /^Marcar como tratado/ }).click();
    await expect(triage.getByRole("status")).toHaveText("Relato marcado como tratado.");
    await expectUsable(triage, "4-tratado");
    // O tratado vai para o fim da fila (pode ser outra página): o filtro o traz.
    await triage.goto("/conta/relatos?estado=tratado&periodo=7");
    await expect(card).toContainText("Tratado");
    const [handled] = await (await admin(`/rest/v1/problem_reports?reporter_id=eq.${person.id}&message=eq.${encodeURIComponent(message)}&select=status,handled_by`)).json();
    expect(handled).toEqual({ status: "handled", handled_by: tech.id });
  });

  test("o tech_admin filtra a fila, passa de página e marca sem perder o filtro (#627)", async ({ browser }) => {
    const author = await activeMember("volume", "Beatriz Lima Rocha");
    const tech = await activeMember("tech2", "Caio Mendes");
    const [root] = await (await admin("/rest/v1/units?parent_id=is.null&select=id")).json();
    await insert("role_assignments", { profile_id: tech.id, role: "tech_admin", unit_id: root.id });
    // 23 relatos de ontem para trás (fora da janela do limite por hora) e um tratado de 60 dias.
    const tag = `#627-${randomBytes(3).toString("hex")}`;
    const daysAgo = (days: number, minutes = 0) => new Date(Date.now() - days * 86_400_000 - minutes * 60_000).toISOString();
    for (let n = 1; n <= 23; n++) {
      await insert("problem_reports", { reporter_id: author.id, route: "/tarefas", message: `${tag} relato ${n}`, created_at: daysAgo(1, n) });
    }
    await insert("problem_reports", { reporter_id: author.id, route: "/mapa", message: `${tag} antigo`, status: "handled", created_at: daysAgo(60) });

    const page = await openSession(browser, tech.email);
    await page.goto("/conta/relatos");
    const cards = page.getByTestId("problem-report");
    // Com JavaScript a escolha já filtra, e a tela avisa antes.
    await expect(page.getByText("Ao escolher, a lista se atualiza.")).toBeVisible();
    await page.getByLabel("Estado").selectOption({ label: "Novo" });
    await page.waitForURL(/estado=novo/);
    await page.getByLabel("Período").selectOption({ label: "Últimos 7 dias" });
    await page.waitForURL(/estado=novo&periodo=7/);
    await expect(cards).toHaveCount(20);
    await expectUsable(page, "6-filtro");
    const first = await cards.locator("p.whitespace-pre-wrap").allTextContents();

    await page.getByRole("link", { name: "Próxima página" }).click();
    await page.waitForURL(/apos_id=/);
    // O endereço compartilhável não tem nada de quem relatou.
    expect(page.url()).not.toContain(author.id);
    // Quem chega pelo link sabe que está no meio da fila.
    await expect(page.getByText(/^Continuação da fila, depois do relato de \d{2}\/\d{2}\/\d{4}/)).toBeVisible();
    const second = await cards.locator("p.whitespace-pre-wrap").allTextContents();
    expect(second.filter((text) => first.includes(text))).toEqual([]);
    expect([...first, ...second].filter((text) => text.startsWith(tag))).toHaveLength(23);
    await expectUsable(page, "7-pagina-2");

    // Marcar volta para a mesma página e o mesmo filtro.
    await cards.filter({ hasText: `${tag} relato 23` }).getByRole("button", { name: /^Marcar como tratado/ }).click();
    await expect(page.getByRole("status")).toHaveText("Relato marcado como tratado.");
    expect(page.url()).toMatch(/estado=novo&periodo=7&apos=.+apos_id=/);
    await expect(cards.filter({ hasText: `${tag} relato 23` })).toHaveCount(0);
    await page.getByRole("link", { name: "Voltar ao começo" }).click();
    await expect(cards).toHaveCount(20);

    // Sem JavaScript, o botão Filtrar faz o mesmo.
    const plain = await browser.newContext({ javaScriptEnabled: false, storageState: await page.context().storageState() });
    const noScript = await plain.newPage();
    await noScript.goto("/conta/relatos");
    await expect(noScript.getByText("Ao escolher, a lista se atualiza.")).toHaveCount(0);
    await noScript.getByLabel("Estado").selectOption({ label: "Tratado" });
    await noScript.getByLabel("Período").selectOption({ label: "Últimos 90 dias" });
    await noScript.getByRole("button", { name: "Filtrar" }).click();
    await noScript.waitForURL(/estado=tratado&periodo=90/);
    await expect(noScript.getByTestId("problem-report").filter({ hasText: `${tag} antigo` })).toHaveCount(1);
    await plain.close();
    await page.goto("/conta/relatos?estado=novo&periodo=7&apos=2000-01-01T00:00:00Z&apos_id=00000000-0000-4000-8000-000000000000&apos_estado=tratado");
    await expect(page.getByText("Nenhum relato com esse filtro.")).toBeVisible();
    await expectUsable(page, "8-vazio");
    await page.getByRole("link", { name: "Limpar filtro" }).click();
    await page.waitForURL((url) => url.search === "");
  });
});
