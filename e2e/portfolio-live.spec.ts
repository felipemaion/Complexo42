import { createCipheriv, randomBytes, randomUUID } from "node:crypto";
import AxeBuilder from "@axe-core/playwright";
import { expect, test, type Browser, type Page } from "@playwright/test";
import { giveHouse } from "./give-house";
import { uniqueEmail } from "./unique-email";

// Portfólio por links (#70), contra o Supabase local: até 3 links, prévia só do YouTube com o endereço montado pelo
// app, link perigoso recusado, e quem vê é quem vê o perfil pelo escopo. Para rodar com o banco, ver o topo de
// e2e/coordination-live.spec.ts. O YouTube é simulado: o teste não sai para a internet.
// Com CAPTURAS_DIR, grava as telas do PR (pessoas fictícias).
const API = process.env.E2E_LIVE_SUPABASE_URL;
const SERVICE_KEY = process.env.E2E_LIVE_SERVICE_KEY ?? process.env.E2E_LIVE_SERVICE_ROLE_KEY;
const LIVE = Boolean(API && process.env.E2E_LIVE_ANON_KEY && SERVICE_KEY);
const CAPTURES = process.env.CAPTURAS_DIR;
const VIDEO = "dQw4w9WgXcQ";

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
function encrypt(value: string, context: string): string {
  const iv = randomBytes(12);
  const cipher = createCipheriv("aes-256-gcm", Buffer.from(process.env.E2E_FIELD_ENCRYPTION_KEY!, "base64"), iv);
  cipher.setAAD(Buffer.from(context));
  const body = Buffer.concat([cipher.update(value, "utf8"), cipher.final(), cipher.getAuthTag()]);
  return `v1.${iv.toString("base64url")}.${body.toString("base64url")}`;
}

test.describe("portfólio com o Supabase local", () => {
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
    const email = uniqueEmail(`portfolio.${tag}`);
    const user = await (await admin("/auth/v1/admin/users", { method: "POST", body: JSON.stringify({ email, email_confirm: true }) })).json();
    await insert("profiles", {
      id: user.id,
      display_name_enc: encrypt(name, `profiles.display_name_enc.${user.id}`),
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
    const context = await browser.newContext();
    await context.route("https://www.youtube-nocookie.com/**", (route) =>
      route.fulfill({ contentType: "text/html; charset=utf-8", body: '<!doctype html><html lang="pt-BR"><title>Vídeo</title><body style="margin:0;display:grid;place-items:center;height:100vh;background:#222;color:#fff;font:16px sans-serif">Prévia do YouTube (simulada no teste)</body></html>' }),
    );
    const page = await context.newPage();
    page.on("request", (request) => {
      if (/youtube|youtu\.be|ytimg|googlevideo/i.test(new URL(request.url()).hostname)) videoRequests.push(request.url());
    });
    await page.goto(`/auth/confirmar?token_hash=${link.hashed_token}&type=${link.verification_type}`);
    await page.getByRole("button", { name: "Entrar" }).click();
    await page.waitForURL((url) => !url.pathname.startsWith("/auth/"));
    return page;
  }

  const videoRequests: string[] = [];

  test("a pessoa monta o portfólio; quem vê o perfil pelo escopo vê; os demais não (#70)", async ({ browser }) => {
    const person = await activeMember("membro", "Ana Paula Souza");
    const manager = await activeMember("gestao", "Igor Nunes");
    const other = await activeMember("outro", "Bia Lima");
    const [root] = await (await admin("/rest/v1/units?parent_id=is.null&select=id")).json();
    await insert("role_assignments", { profile_id: manager.id, role: "manager", unit_id: root.id });

    const page = await openSession(browser, person.email);
    const blocked: string[] = [];
    page.on("console", (message) => {
      if (/Content Security Policy/i.test(message.text())) blocked.push(message.text());
    });
    await page.goto("/conta");
    await page.getByRole("link", { name: "Meu portfólio" }).click();
    await expect(page.getByText("Nenhum item ainda.")).toBeVisible();
    await expectUsable(page, "1-vazio");

    const form = page.getByTestId("portfolio-form");
    const add = async (title: string, link: string, kind: string) => {
      await form.getByLabel("Título").fill(title);
      await form.getByLabel("Link").fill(link);
      await form.getByLabel("Tipo").selectOption({ label: kind });
      await form.getByRole("button", { name: "Adicionar" }).click();
    };

    // Link perigoso ou sem https: recusado, e o que foi digitado fica no formulário.
    for (const bad of ["javascript:alert(1)", "http://exemplo.org/video"]) {
      await add("Meu vídeo", bad, "Vídeo");
      await expect(form.getByRole("alert")).toHaveText("Use um link que comece com https://.");
      await expect(form.getByLabel("Link")).toHaveValue(bad);
    }
    await expectUsable(page, "2-link-recusado");

    // YouTube ganha prévia, com o endereço montado pelo app (os parâmetros colados não vão junto). Colado sem https://.
    await add("Vídeo sobre transporte", `youtu.be/${VIDEO}?autoplay=1&list=x`, "Vídeo");
    const items = page.getByTestId("portfolio-item");
    await expect(items).toHaveCount(1);
    // Antes do clique: só o espaço reservado, e nada foi pedido ao YouTube.
    const load = items.first().getByRole("button", { name: "Carregar prévia do YouTube: Vídeo sobre transporte" });
    await expect(load).toBeVisible();
    await expect(page.locator("iframe")).toHaveCount(0);
    await expect(items.first().getByRole("link")).toHaveAttribute("href", `https://youtu.be/${VIDEO}?autoplay=1&list=x`);
    await expectUsable(page, "3-previa-antes");
    expect(videoRequests).toEqual([]);
    await load.click();
    const frame = items.first().locator("iframe");
    await expect(frame).toBeFocused();
    await expect(frame).toHaveAttribute("src", `https://www.youtube-nocookie.com/embed/${VIDEO}`);
    await expect(frame).toHaveAttribute("sandbox", "allow-scripts allow-same-origin allow-presentation");
    await expect(page.frameLocator("iframe").getByText("Prévia do YouTube (simulada no teste)")).toBeVisible();
    expect(videoRequests).toEqual([`https://www.youtube-nocookie.com/embed/${VIDEO}`]);
    await expectUsable(page, "4-previa-depois");

    // Outro site: link comum. Título com HTML aparece como texto.
    await add("Arte da campanha de doação", "https://www.instagram.com/p/exemplo-de-arte", "Arte ou imagem");
    await expect(items).toHaveCount(2);
    await add('<img src=x onerror="alert(1)">', "https://exemplo.org/um/caminho/muito/comprido/sem/espaco/nenhum/para/quebrar/a/linha", "Texto");
    await expect(items).toHaveCount(3);
    await expect(items.nth(1).locator("iframe")).toHaveCount(0);
    await expect(items.nth(1).getByRole("link")).toHaveAttribute("rel", "noopener noreferrer");
    await expect(items.nth(2)).toContainText('<img src=x onerror="alert(1)">');
    await expect(items.nth(2).locator("img")).toHaveCount(0);
    // Três é o limite: o formulário some.
    await expect(form).toHaveCount(0);
    await expect(page.getByText("Você já tem 3 itens.")).toBeVisible();
    await expect(page.getByRole("status")).toHaveText("Item adicionado.");
    expect(blocked).toEqual([]);
    await expectUsable(page, "5-cheio");

    // Guardado cifrado: o banco não tem o link em claro.
    const stored = await (await admin(`/rest/v1/portfolio_items?profile_id=eq.${person.id}&select=url_enc`)).json();
    expect(JSON.stringify(stored)).not.toMatch(/youtu|instagram|exemplo/);

    // Remover libera a vaga.
    await page.getByRole("button", { name: /^Remover: <img/ }).click();
    await expect(page.getByRole("status")).toHaveText("Item removido.");
    await expect(items).toHaveCount(2);
    await expect(form).toBeVisible();

    // Um link ruim que chegue ao banco por outro caminho não vira link nem prévia.
    const rowId = randomUUID();
    await insert("portfolio_items", {
      id: rowId,
      profile_id: person.id,
      url_enc: encrypt("javascript:alert(1)", `portfolio_items.url_enc.${rowId}`),
      kind: "other",
      title: "Gravado por fora",
      position: 3,
    });
    await page.goto("/conta/portfolio");
    await expect(items.nth(2)).toContainText("Este link não pode ser mostrado.");
    await expect(items.nth(2).getByRole("link")).toHaveCount(0);

    // A gestão do escopo vê no perfil, sem botão de remover.
    const coordination = await openSession(browser, manager.email);
    videoRequests.length = 0;
    await coordination.goto(`/pessoas/${person.id}`);
    await expect(coordination.getByRole("heading", { name: "Portfólio" })).toBeVisible();
    await expect(coordination.getByTestId("portfolio-item")).toHaveCount(3);
    await expect(coordination.getByRole("button", { name: /^Carregar prévia do YouTube/ })).toBeVisible();
    await expect(coordination.locator("iframe")).toHaveCount(0);
    expect(videoRequests).toEqual([]);
    await expect(coordination.getByRole("button", { name: /^Remover/ })).toHaveCount(0);
    await expectUsable(coordination, "6-perfil-gestao");

    // Outro membro abre o mesmo perfil e não vê a seção.
    const colleague = await openSession(browser, other.email);
    await colleague.goto(`/pessoas/${person.id}`);
    await expect(colleague.getByRole("heading", { name: "Ana Paula Souza" })).toBeVisible();
    await expect(colleague.getByRole("heading", { name: "Portfólio" })).toHaveCount(0);
    await expect(colleague.getByTestId("portfolio-item")).toHaveCount(0);

    // A pessoa abre o portfólio a todos os membros (#305): o outro passa a ver; as habilidades seguem fechadas.
    await page.goto("/conta");
    await page.getByRole("link", { name: "Quem vê meu perfil" }).click();
    const choice = page.getByTestId("profile-item-portfolio");
    await expect(choice.getByRole("button", { name: "Só a coordenação" })).toHaveAttribute("aria-pressed", "true");
    await expectUsable(page, "305-quem-ve");
    await choice.getByRole("button", { name: "Todos os membros" }).click();
    await expect(page.getByRole("status")).toContainText("Sua escolha foi salva");
    await expect(choice.getByRole("button", { name: "Todos os membros" })).toHaveAttribute("aria-pressed", "true");
    await expect(page.getByTestId("profile-item-skills").getByRole("button", { name: "Só a coordenação" })).toHaveAttribute("aria-pressed", "true");
    await expectUsable(page, "305-quem-ve-salvo");
    await colleague.reload();
    await expect(colleague.getByTestId("portfolio-item")).toHaveCount(3);
    await expectUsable(colleague, "305-perfil-aberto");

    // Fechar vale na hora.
    await choice.getByRole("button", { name: "Só a coordenação" }).click();
    await expect(choice.getByRole("button", { name: "Só a coordenação" })).toHaveAttribute("aria-pressed", "true");
    await colleague.reload();
    await expect(colleague.getByRole("heading", { name: "Ana Paula Souza" })).toBeVisible();
    await expect(colleague.getByTestId("portfolio-item")).toHaveCount(0);
  });
});
