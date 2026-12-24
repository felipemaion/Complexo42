import { createCipheriv, randomBytes } from "node:crypto";
import AxeBuilder from "@axe-core/playwright";
import { expect, test, type Browser, type Page } from "@playwright/test";
import { giveHouse } from "./give-house";
import { uniqueEmail } from "./unique-email";
import { TERM_VERSION } from "./term-version";

// Mensagens diretas (ADR 0023, parte 2), contra o Supabase local: achar pelo nome, enviar, contador e "Lida", apagar,
// denunciar, bloquear sem o outro perceber e desbloquear. Para rodar com o banco, ver o topo de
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

test.describe("mensagens diretas com o Supabase local", () => {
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
    const email = uniqueEmail(`mensagens.${tag}`);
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
    await insert("consent_acceptances", { user_id: user.id, version: TERM_VERSION });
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

  test("duas pessoas trocam mensagens, uma denuncia e bloqueia, a outra não percebe (#120)", async ({ browser }) => {
    test.setTimeout(180_000);
    const tag = randomBytes(4).toString("hex").replace(/\d/g, (d) => "ghijklmnop"[Number(d)]!);
    const ana = await activeMember("ana", `Ana Exemplo ${tag}`);
    const bia = await activeMember("bia", `Beatriz Exemplo ${tag}`);
    const a = await openSession(browser, ana.email);
    const b = await openSession(browser, bia.email);

    // Caixa vazia e busca pelo nome.
    await a.getByTestId("tab-messages").click();
    await expect(a.getByText("Nenhuma mensagem.")).toBeVisible();
    await expectUsable(a, "1-caixa-vazia");
    await a.getByRole("link", { name: "Nova mensagem" }).click();
    await a.getByLabel("Para quem?").fill("bea");
    await a.getByRole("button", { name: "Buscar" }).click();
    await expect(a.getByRole("main").getByRole("alert")).toHaveText("Digite pelo menos 4 letras.");
    await expect(a.getByRole("main")).toContainText("nome e sobrenome ajudam");
    // Sem resultado: diz quem aparece na busca, e o "Reportar problema" fica na coluna da tela.
    await a.getByLabel("Para quem?").fill(`ninguem ${tag}`);
    await a.getByRole("button", { name: "Buscar" }).click();
    await expect(a.getByText("Ninguém com esse nome.")).toContainText("em uma casa e já aceitou o termo");
    await expectUsable(a, "2-busca-vazia");
    const column = await a.getByRole("heading", { level: 1 }).boundingBox();
    const report = await a.getByTestId("report-problem").locator("summary").boundingBox();
    expect(report!.x).toBeCloseTo(column!.x, 0);
    await a.getByLabel("Para quem?").fill(`beatriz ${tag}`);
    await a.getByRole("button", { name: "Buscar" }).click();
    await expect(a.getByTestId("recipient")).toContainText(`Beatriz Exemplo ${tag}`);
    expect(a.url()).not.toContain(tag);
    await expectUsable(a, "2-busca");
    await a.getByTestId("recipient").click();
    await a.getByLabel("Sua mensagem").fill("😀".repeat(1100));
    await expect(a.getByTestId("composer-count")).toHaveText("1000/1000");
    await a.getByLabel("Sua mensagem").fill("Consegue sábado?");
    await expect(a.getByTestId("composer-count")).toHaveText("16/1000");
    await expectUsable(a, "3-escrever");
    await a.getByRole("button", { name: "Enviar" }).click();
    await a.waitForURL(/\/mensagens\/[0-9a-f-]{36}$/);
    const conversation = new URL(a.url()).pathname;
    await expect(a.getByTestId("message")).toContainText("Consegue sábado?");
    await expect(a.getByTestId("message")).toContainText("Enviada");
    await expect(a.getByLabel("Sua mensagem")).toHaveValue("");

    // Quem recebe: o número na aba, o aviso no Início e a caixa.
    await b.goto("/inicio");
    await expect(b.getByTestId("tab-messages")).toHaveAccessibleName("Mensagens 1 não lida");
    await expect(b.getByTestId("home-unread-messages")).toContainText("Você tem 1 mensagem não lida");
    await expectUsable(b, "4-inicio");
    await b.getByTestId("tab-messages").click();
    await expect(b.getByTestId("inbox-item")).toContainText("1 nova");
    await expectUsable(b, "5-caixa");
    await b.getByTestId("inbox-item").click();
    await expect(b.getByTestId("message")).toContainText("Consegue sábado?");
    // Aberta a conversa, o número some e quem enviou vê "Lida".
    await expect(b.getByTestId("tab-messages-count")).toHaveCount(0);
    await a.reload();
    await expect(a.getByTestId("message")).toContainText("Lida");
    await b.getByLabel("Sua mensagem").fill("Consigo, sim.");
    await b.getByRole("button", { name: "Enviar" }).click();
    await expect(b.getByTestId("message")).toHaveCount(2);
    await a.reload();
    await expect(a.getByTestId("message")).toHaveCount(2);
    await expectUsable(a, "6-conversa");

    // Apagar para os dois.
    const own = a.getByTestId("message").filter({ hasText: "Consegue sábado?" });
    await own.locator("summary", { hasText: "Opções" }).click();
    await expectUsable(a, "7-opcoes-da-mensagem");
    await own.getByRole("button", { name: "Apagar para os dois" }).click();
    await expect(a.getByTestId("message-done")).toHaveText("Mensagem apagada.");
    await expect(a.getByTestId("message").first()).toContainText("Mensagem apagada");
    await b.reload();
    await expect(b.getByTestId("message").first()).toContainText("Mensagem apagada");

    // Denunciar uma mensagem recebida.
    const received = b.getByTestId("message").first();
    await received.locator("summary", { hasText: "Opções" }).click();
    await received.getByLabel("Motivo (opcional)").selectOption({ label: "Spam" });
    await expectUsable(b, "8-denunciar");
    await received.getByRole("button", { name: "Enviar denúncia" }).click();
    await expect(b.getByTestId("message-done")).toHaveText("Denúncia enviada.");

    // Bloquear e denunciar: quem foi bloqueado continua enviando e vê "Enviada".
    await b.getByText("Opções da conversa").click();
    await expect(b.getByLabel("Motivo da denúncia (opcional)")).toBeHidden();
    await b.locator("summary", { hasText: "Bloquear e denunciar" }).click();
    await b.getByLabel("Motivo da denúncia (opcional)").selectOption({ label: "Assédio" });
    await expectUsable(b, "9-bloquear");
    await b.getByRole("button", { name: "Confirmar bloqueio e denúncia" }).click();
    await expect(b.getByTestId("message-done")).toHaveText("Pessoa bloqueada e conversa denunciada.");
    await expect(b.getByTestId("composer")).toHaveCount(0);
    await a.goto(conversation);
    await a.getByLabel("Sua mensagem").fill("Ainda está aí?");
    await a.getByRole("button", { name: "Enviar" }).click();
    await expect(a.getByTestId("message").last()).toContainText("Ainda está aí?");
    await expect(a.getByTestId("message").last()).toContainText("Enviada");
    await b.reload();
    await expect(b.getByText("Ainda está aí?")).toHaveCount(0);
    await expectUsable(b, "10-bloqueada");

    // Ao lado do aviso: desbloquear ali mesmo, ou denunciar a conversa de quem já está bloqueado.
    await expect(b.getByRole("main").getByRole("button", { name: "Desbloquear" })).toBeVisible();
    await expect(b.locator("summary", { hasText: "Denunciar conversa" })).toBeVisible();

    // Desbloquear pela Conta: o que chegou durante o bloqueio não volta.
    await b.goto("/conta");
    await b.getByRole("link", { name: "Pessoas bloqueadas" }).click();
    await expect(b.getByTestId("blocked-member")).toContainText(`Ana Exemplo ${tag}`);
    await expectUsable(b, "11-bloqueadas");
    await b.getByRole("button", { name: /^Desbloquear/ }).click();
    await expect(b.getByText("Você não bloqueou ninguém.")).toBeVisible();
    await b.goto(conversation);
    await expect(b.getByTestId("composer")).toBeVisible();
    await expect(b.getByText("Ainda está aí?")).toHaveCount(0);

    // Apagar a conversa só da própria caixa; quem não participa não abre.
    await b.getByText("Opções da conversa").click();
    await b.getByRole("button", { name: "Apagar da minha caixa" }).click();
    await expect(b.getByTestId("message-done")).toHaveText("Conversa apagada da sua caixa.");
    await expect(b.getByTestId("inbox-item")).toHaveCount(0);
    const other = await openSession(browser, (await activeMember("caio", `Caio Exemplo ${tag}`)).email);
    expect((await other.goto(conversation))?.status()).toBe(404);
    expect((await other.goto("/mensagens/nao-e-um-id"))?.status()).toBe(404);
    await expect(other.getByTestId("conversation-peer")).toHaveCount(0);
  });

  test("a coordenação abre só o que foi denunciado, com motivo, e encerra (#120)", async ({ browser }) => {
    test.setTimeout(120_000);
    const tag = randomBytes(4).toString("hex").replace(/\d/g, (d) => "ghijklmnop"[Number(d)]!);
    const hugo = await activeMember("hugo", `Hugo Exemplo ${tag}`);
    const iara = await activeMember("iara", `Iara Exemplo ${tag}`);
    const nat = await activeMember("nat", `Nara Exemplo ${tag}`);
    const [root] = (await (await admin("/rest/v1/units?select=id&parent_id=is.null&limit=1")).json()) as { id: string }[];
    await insert("role_assignments", { profile_id: nat.id, role: "manager", unit_id: root!.id });
    const h = await openSession(browser, hugo.email);
    const i = await openSession(browser, iara.email);
    const n = await openSession(browser, nat.email);

    await h.goto(`/mensagens/nova?para=${iara.id}`);
    await h.getByLabel("Sua mensagem").fill(`Sei onde você mora ${tag}`);
    await h.getByRole("button", { name: "Enviar" }).click();
    await h.waitForURL(/\/mensagens\/[0-9a-f-]{36}$/);
    await i.goto("/mensagens");
    await i.getByTestId("inbox-item").filter({ hasText: tag }).click();
    await i.locator("summary", { hasText: /Opções(?! da conversa)/ }).click();
    await i.getByLabel("Motivo (opcional)").selectOption({ label: "Ameaça" });
    await i.getByRole("button", { name: "Enviar denúncia" }).click();
    await expect(i.getByTestId("message-done")).toHaveText("Denúncia enviada.");

    // Quem participa não tem a tela; a coordenação vê a denúncia na fila, sem o texto.
    await n.goto("/coordenacao/denuncias");
    const report = n.getByTestId("report").filter({ hasText: `Hugo Exemplo ${tag}` });
    await expect(report).toContainText("Denúncia de mensagem");
    await expect(n.getByText(`Sei onde você mora ${tag}`)).toHaveCount(0);
    await expectUsable(n, "14-denuncias");
    await report.getByRole("link", { name: "Analisar" }).click();
    await expect(n.getByText(`Sei onde você mora ${tag}`)).toHaveCount(0);
    await expectUsable(n, "15-denuncia-fechada");
    await n.getByLabel("Motivo para abrir a conversa").selectOption({ label: "Ameaça" });
    await n.getByRole("button", { name: "Abrir conversa" }).click();
    await expect(n.getByTestId("reported-message")).toContainText([`Sei onde você mora ${tag}`]);
    await expect(n.getByTestId("reported-message")).toContainText("Mensagem denunciada");
    expect(n.url()).not.toContain("motivo");
    await expectUsable(n, "16-denuncia-aberta");

    // O denunciado não vê a denúncia nem a tela; encerrada, sai da fila.
    await h.goto("/coordenacao/denuncias");
    await expect(h.getByTestId("report")).toHaveCount(0);
    await n.getByRole("button", { name: "Providência tomada" }).click();
    await expect(n.getByRole("status")).toContainText("Denúncia encerrada.");
    await expect(n.getByTestId("report").filter({ hasText: `Hugo Exemplo ${tag}` })).toHaveCount(0);
  });

  test("os limites dizem quando tentar de novo, e nada se perde (#120)", async ({ browser }) => {
    test.setTimeout(120_000);
    const tag = randomBytes(4).toString("hex").replace(/\d/g, (d) => "ghijklmnop"[Number(d)]!);
    const elis = await activeMember("elis", `Elis Exemplo ${tag}`);
    const fabio = await activeMember("fabio", `Fábio Exemplo ${tag}`);
    const e = await openSession(browser, elis.email);
    const f = await openSession(browser, fabio.email);
    await f.goto(`/mensagens/nova?para=${elis.id}`);
    await f.getByLabel("Sua mensagem").fill("Oi!");
    await f.getByRole("button", { name: "Enviar" }).click();
    await f.waitForURL(/\/mensagens\/[0-9a-f-]{36}$/);
    const conversation = new URL(f.url()).pathname;

    // Cinco relatos na hora esgotam o limite: o bloqueio vale, a denúncia não, e a tela diz quando tentar.
    for (let n = 1; n <= 5; n++) await insert("problem_reports", { reporter_id: elis.id, route: "/inicio", message: `${tag} ${n}` });
    await e.goto(conversation);
    await e.getByText("Opções da conversa").click();
    await e.locator("summary", { hasText: "Bloquear e denunciar" }).click();
    await e.getByRole("button", { name: "Confirmar bloqueio e denúncia" }).click();
    await expect(e.getByRole("main").getByRole("alert")).toHaveText(/bloqueada, mas a denúncia não foi enviada\. Tente denunciar de novo em (59|60) minutos\./);
    await expect(e.locator("summary", { hasText: "Denunciar conversa" })).toBeVisible();
    await expectUsable(e, "12-denuncia-recusada");

    // Dez conversas novas na hora: a 11ª é recusada e o texto continua no campo.
    for (let n = 1; n <= 9; n++) await insert("conversations", { started_by: fabio.id });
    await f.goto(`/mensagens/nova?para=${(await activeMember("gil", `Gil Exemplo ${tag}`)).id}`);
    await f.getByLabel("Sua mensagem").fill("Uma conversa a mais");
    await f.getByRole("button", { name: "Enviar" }).click();
    await expect(f.getByRole("main").getByRole("alert")).toHaveText(/Você atingiu o limite\. Tente de novo em (59|60) minutos\./);
    await expect(f.getByLabel("Sua mensagem")).toHaveValue("Uma conversa a mais");
    await expectUsable(f, "13-limite");
  });

  // Sem Realtime (ADR 0023): consulta a cada 30 s só com a aba visível, e na hora ao voltar.
  test("a mensagem que chega aparece sem recarregar, e não apaga o que se escrevia (#120)", async ({ browser }) => {
    test.setTimeout(240_000);
    const tag = randomBytes(4).toString("hex").replace(/\d/g, (d) => "ghijklmnop"[Number(d)]!);
    const [hugo, ines] = [await activeMember("hugo", `Hugo Exemplo ${tag}`), await activeMember("ines", `Inês Exemplo ${tag}`)];
    const h = await openSession(browser, hugo.email);
    const i = await openSession(browser, ines.email);
    const send = async (text: string) => {
      await h.getByLabel("Sua mensagem").fill(text);
      await h.getByRole("button", { name: "Enviar" }).click();
      await expect(h.getByLabel("Sua mensagem")).toHaveValue("");
      await expect(h.getByTestId("message").last()).toContainText(text);
    };
    const visibility = (page: Page, state: "visible" | "hidden") =>
      page.evaluate((value) => {
        Object.defineProperty(document, "visibilityState", { configurable: true, get: () => value });
        document.dispatchEvent(new Event("visibilitychange"));
      }, state);
    const arrival = { timeout: 45_000 };

    await h.goto(`/mensagens/nova?para=${ines.id}`);
    await h.getByLabel("Sua mensagem").fill("Primeira");
    await h.getByRole("button", { name: "Enviar" }).click();
    await h.waitForURL(/\/mensagens\/[0-9a-f-]{36}/);

    // Menu (no Início) e caixa de entrada.
    await i.goto("/inicio");
    await expect(i.getByTestId("tab-messages-count")).toHaveText("1");
    await send("Segunda");
    await expect(i.getByTestId("tab-messages-count")).toHaveText("2", arrival);
    // Com o número: o leitor de tela repete o aviso quando ele sobe de novo.
    await expect(i.getByTestId("tab-notice")).toHaveText("Chegou mensagem nova. 2 não lidas.");
    await i.getByTestId("tab-messages").click();
    await send("Terceira");
    await expect(i.getByTestId("inbox-item")).toContainText("Terceira", arrival);

    // Conversa aberta, com um texto pela metade.
    await i.getByTestId("inbox-item").click();
    await i.getByLabel("Sua mensagem").fill("Estou escrevendo");
    await send("Quarta");
    await expect(i.getByTestId("message").last()).toContainText("Quarta", arrival);
    await expect(i.getByTestId("new-message-notice")).toHaveText("Chegou mensagem nova.");
    await expect(i.getByLabel("Sua mensagem")).toHaveValue("Estou escrevendo");
    await expect(i.getByLabel("Sua mensagem")).toBeFocused();
    // A minha vira "Lida" para quem enviou, sem recarregar.
    await expect(h.getByTestId("message").last()).toContainText("Lida", arrival);
    await expectUsable(i, "17-chegou");

    // Uma consulta que não volta não segura o Enviar.
    await i.route("**/mensagens/pulso**", () => {});
    await visibility(i, "hidden");
    const asked = i.waitForRequest("**/mensagens/pulso**");
    await visibility(i, "visible");
    await asked;
    await i.getByRole("button", { name: "Enviar" }).click();
    await expect(i.getByLabel("Sua mensagem")).toHaveValue("", { timeout: 10_000 });
    await i.unrouteAll({ behavior: "ignoreErrors" });
    await i.reload();

    // Aba escondida: nada; ao voltar, na hora.
    await visibility(i, "hidden");
    await send("Quinta");
    await i.waitForTimeout(32_000);
    await expect(i.getByTestId("message").last()).toContainText("Estou escrevendo");
    await visibility(i, "visible");
    await expect(i.getByTestId("message").last()).toContainText("Quinta", { timeout: 10_000 });
  });
});
