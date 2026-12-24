import { expect, test, type Browser, type Page } from "@playwright/test";
import { acceptTermIfAsked } from "./accept-term";
import { giveHouse } from "./give-house";
import { setRegistrationMode } from "./registration-window";
import { uniqueEmail } from "./unique-email";
import { TERM_VERSION } from "./term-version";

// Cadastro fora do período (#701, decisão da #612) contra um Supabase local: com o cadastro fechado, quem está na lista de
// autorizados espera, e a tela diz o motivo; a nacional abre o cadastro na tela de ciclos e a pessoa entra. Quem já é membro
// não é afetado. Para rodar localmente, com o banco de pé:
//   E2E_LIVE_SUPABASE_URL=<API_URL> E2E_LIVE_ANON_KEY=<ANON_KEY> \
//   E2E_LIVE_SERVICE_ROLE_KEY=<SERVICE_ROLE_KEY> npm run test:e2e -- registration-live
const API = process.env.E2E_LIVE_SUPABASE_URL;
const SERVICE = process.env.E2E_LIVE_SERVICE_ROLE_KEY ?? process.env.E2E_LIVE_SERVICE_KEY;
test.skip(!API || !SERVICE, "precisa do Supabase local e da chave service_role");

const admin = (path: string, init: RequestInit = {}) =>
  fetch(`${API}${path}`, {
    ...init,
    headers: { apikey: SERVICE!, Authorization: `Bearer ${SERVICE}`, "Content-Type": "application/json", ...init.headers },
  });

/** Entra pelo link mágico (gerado pela chave de serviço) num navegador novo. */
async function openSession(browser: Browser, email: string): Promise<{ page: Page; id: string }> {
  const link = await (await admin("/auth/v1/admin/generate_link", { method: "POST", body: JSON.stringify({ type: "magiclink", email }) })).json();
  const page = await (await browser.newContext()).newPage();
  await page.goto(`/auth/confirmar?token_hash=${link.hashed_token}&type=${link.verification_type}`);
  await page.getByRole("button", { name: "Entrar" }).click();
  await page.waitForURL((url) => !url.pathname.startsWith("/auth/"));
  return { page, id: link.id };
}

/** A coordenação nacional: já é membro, com casa, termo e papel na raiz. */
async function nationalManager(): Promise<string> {
  const email = uniqueEmail("cadastro.nacional");
  const user = await (await admin("/auth/v1/admin/users", { method: "POST", body: JSON.stringify({ email, email_confirm: true }) })).json();
  const insert = async (table: string, row: Record<string, unknown>) =>
    expect((await admin(`/rest/v1/${table}`, { method: "POST", headers: { Prefer: "return=minimal" }, body: JSON.stringify(row) })).status, table).toBe(201);
  await insert("profiles", {
    id: user.id,
    display_name_enc: "v1.AAAAAAAAAAAAAAAA.BBBBBBBBBBBBBBBBBBBBBB",
    municipality_code: 3550308,
    consent_version: "v1",
    access_status: "active",
    status: "active",
  });
  await giveHouse(admin, user.id);
  await insert("consent_acceptances", { user_id: user.id, version: TERM_VERSION });
  const [root] = await (await admin("/rest/v1/units?parent_id=is.null&select=id")).json();
  await insert("role_assignments", { profile_id: user.id, role: "manager", unit_id: root.id });
  return email;
}

test.beforeAll(() => setRegistrationMode(admin, "closed"));
test.afterAll(() => setRegistrationMode(admin, "auto"));

test("cadastro fechado: quem está na lista espera; a nacional abre e a pessoa entra (#701)", async ({ browser, baseURL }) => {
  test.setTimeout(120_000);
  // Quem já é membro entra com o cadastro fechado.
  const { page: manager } = await openSession(browser, await nationalManager());
  await expect(manager).toHaveURL(`${baseURL}/inicio`);
  const email = uniqueEmail("cadastro.lista");
  await manager.goto("/coordenacao/autorizados");
  await manager.getByLabel("E-mail", { exact: true }).fill(email);
  await manager.getByRole("button", { name: "Adicionar" }).click();
  await expect(manager.getByTestId("allowlist-add-done")).toHaveText("Adicionado");

  // Na lista, mas fora do período: a espera, com o motivo certo, e nenhuma outra tela.
  await admin("/auth/v1/admin/users", { method: "POST", body: JSON.stringify({ email, email_confirm: true }) });
  const { page: person, id } = await openSession(browser, email);
  await expect(person).toHaveURL(`${baseURL}/espera`);
  await expect(person.getByRole("heading", { level: 1 })).toHaveText("O cadastro está fechado agora");
  await expect(person.getByRole("main")).toContainText("já está na lista de pessoas autorizadas");
  for (const path of ["/inicio", "/casa", "/conta/dados"]) {
    await person.goto(path);
    await expect(person, path).toHaveURL(`${baseURL}/espera`);
  }

  // A nacional vê que há gente esperando e abre o cadastro.
  await manager.goto("/coordenacao/ciclos");
  // A contagem aparece já no resumo do topo: a janela fica no fim de uma página longa.
  await expect(manager.getByTestId("cycles-summary")).toContainText("esperando o cadastro abrir");
  const card = manager.getByTestId("window-registration");
  await expect(card).toHaveAttribute("data-open", "false");
  await expect(card.getByTestId("registration-waiting")).toContainText("esperando o cadastro abrir");
  await card.getByRole("radio", { name: "Aberto", exact: true }).check();
  await card.getByRole("button", { name: "Salvar modo" }).click();
  await expect(manager.getByTestId("cycles-done")).toBeVisible();
  await expect(manager.getByTestId("window-registration")).toHaveAttribute("data-open", "true");
  await expect(manager.getByTestId("registration-waiting")).toHaveCount(0);

  // A pessoa entra sem ninguém analisar: termo e casa, como todo mundo. A auditoria não diz quem.
  await person.goto("/espera");
  await acceptTermIfAsked(person);
  await expect(person).toHaveURL(`${baseURL}/casa`);
  const audit = await (await admin(`/rest/v1/audit_log?target_id=eq.${id}&event=in.(access_granted,registration_released)&select=event`)).json();
  expect(audit).toEqual([]);
});
