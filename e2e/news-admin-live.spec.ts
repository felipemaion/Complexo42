import { expect, test, type Page } from "@playwright/test";
import { giveHouse } from "./give-house";
import { uniqueEmail } from "./unique-email";
import { TERM_VERSION } from "./term-version";

// Novidades da página inicial (#307), tela de publicar e arquivar, contra um Supabase local: a gestora da raiz publica numa
// equipe onde NÃO é membro e ainda vê a novidade na lista dela (para arquivar), a pessoa da equipe a vê em /inicio, a
// gestora arquiva e ela some dos dois lados; quem não é gestor recebe 404. Na área única (ADR 0022), o líder de casa
// publica só para a casa dele: quem é da casa vê e marca como lida, quem é de outra casa não vê. Para rodar localmente:
//   E2E_LIVE_SUPABASE_URL=<API_URL> E2E_LIVE_ANON_KEY=<ANON_KEY> \
//   E2E_LIVE_SERVICE_ROLE_KEY=<SERVICE_ROLE_KEY> npm run test:e2e -- news-admin-live
const API = process.env.E2E_LIVE_SUPABASE_URL;
const SERVICE = process.env.E2E_LIVE_SERVICE_ROLE_KEY;
test.skip(!API || !SERVICE, "precisa do Supabase local e da chave service_role");

const SAO_PAULO = 3550308;
const TEAM_PATH = "br.sp.abc.equipe_1";

const admin = (path: string, init: RequestInit = {}) =>
  fetch(`${API}${path}`, {
    ...init,
    headers: { apikey: SERVICE!, Authorization: `Bearer ${SERVICE}`, "Content-Type": "application/json", ...init.headers },
  });

async function unitId(path: string): Promise<string> {
  const [unit] = await (await admin(`/rest/v1/units?path=eq.${path}&select=id`)).json();
  return unit.id;
}

async function createPerson(tag: string, inUnit?: string, house = "esparta"): Promise<{ id: string; email: string }> {
  const email = uniqueEmail(`novidades.${tag}`);
  const password = `Novidades-${tag}-${Date.now()}-teste-longa`;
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
  return { id: user.id, email };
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

test("a gestora da raiz publica numa equipe onde não é membro, vê na lista e arquiva; a pessoa da equipe vê e deixa de ver", async ({ browser }) => {
  test.setTimeout(180_000);
  const title = `Encontro ${Date.now()}`;
  const team = await unitId(TEAM_PATH);
  const root = await createPerson("raiz");
  await makeManager(root.id, "br");
  const member = await createPerson("membro", TEAM_PATH);

  const rootContext = await browser.newContext();
  const rootPage = await rootContext.newPage();
  await signIn(rootPage, root.email);
  await rootPage.goto("/coordenacao/novidades");
  await rootPage.getByTestId("create").locator("summary").click(); // B4: recolhido
  await rootPage.getByLabel("Para quem").selectOption(team);
  await rootPage.getByLabel(/^Título/).fill(title);
  await rootPage.getByLabel(/^Texto/).fill("Sábado, às 10h.");
  await rootPage.getByRole("button", { name: "Publicar" }).click();
  await expect(rootPage.getByText("Novidade publicada.")).toBeVisible();
  // Ela não é membro da equipe, mas a lista de gestão (escopo de gestor) mostra o que publicou, com o botão de arquivar.
  const item = rootPage.locator('[data-testid="news-admin-item"]', { hasText: title });
  await expect(item).toHaveCount(1);

  const memberContext = await browser.newContext();
  const memberPage = await memberContext.newPage();
  await signIn(memberPage, member.email);
  await memberPage.goto("/inicio");
  await expect(memberPage.getByText(title)).toBeVisible();

  await item.getByRole("button", { name: "Arquivar" }).click();
  await expect(rootPage.getByText("Novidade arquivada.")).toBeVisible();
  await expect(rootPage.locator('[data-testid="news-admin-item"]', { hasText: title })).toHaveCount(0);
  await memberPage.goto("/inicio");
  await expect(memberPage.getByText(title)).toHaveCount(0);

  await rootContext.close();
  await memberContext.close();
});

test("quem não é gestor recebe 404 na tela", async ({ browser }) => {
  const plain = await createPerson("comum");
  const context = await browser.newContext();
  const page = await context.newPage();
  await signIn(page, plain.email);
  expect((await page.goto("/coordenacao/novidades"))?.status()).toBe(404);
  await context.close();
});

test("o líder de casa publica só para a casa; quem é da casa vê na área única e marca como lida, quem é de outra não vê", async ({ browser }) => {
  test.setTimeout(180_000);
  const title = `Reunião da casa ${Date.now()}`;
  const unit = await unitId("br.sp.abc");
  const leader = await createPerson("lider", "br.sp.abc");
  const role = await admin("/rest/v1/role_assignments", {
    method: "POST",
    headers: { Prefer: "return=minimal" },
    body: JSON.stringify({ profile_id: leader.id, role: "house_coordinator", unit_id: unit, house_key: "esparta" }),
  });
  expect(role.status).toBe(201);
  const member = await createPerson("casa", TEAM_PATH);
  const other = await createPerson("outra", TEAM_PATH, "atenas");

  const leaderContext = await browser.newContext();
  const leaderPage = await leaderContext.newPage();
  await signIn(leaderPage, leader.email);
  // Sem papel de gestor, o líder entra na tela (antes recebia 404) e só tem a casa para escolher.
  expect((await leaderPage.goto("/coordenacao/novidades"))?.status()).toBe(200);
  await expect(leaderPage.getByTestId("news-expiry-notice")).toContainText("90 dias");
  const date = leaderPage.getByLabel(/^Vale até/);
  await expect(date).toHaveAttribute("max", /^\d{4}-\d{2}-\d{2}$/);
  await expect(date).not.toHaveValue("");
  await leaderPage.getByTestId("create").locator("summary").click(); // B4: recolhido
  await leaderPage.getByLabel("Para quem").selectOption(`${unit}|esparta`);
  await leaderPage.getByLabel(/^Título/).fill(title);
  await leaderPage.getByLabel(/^Texto/).fill("Quinta, às 19h, na sede.");
  await leaderPage.getByRole("button", { name: "Publicar" }).click();
  await expect(leaderPage.getByText("Novidade publicada.")).toBeVisible();
  await expect(leaderPage.locator('[data-testid="news-admin-item"]', { hasText: title })).toContainText("casa Esparta");

  const memberContext = await browser.newContext();
  const memberPage = await memberContext.newPage();
  await signIn(memberPage, member.email);
  await memberPage.goto("/inicio");
  const item = memberPage.getByTestId("news").locator('[data-testid="news-item"]', { hasText: title });
  await expect(item).toBeVisible();
  await item.getByRole("button", { name: `Marcar como lida: ${title}` }).click();
  await expect(memberPage.getByTestId("news-read-result")).toContainText("marcada como lida");
  // O parâmetro sai do endereço depois do aviso: recarregar não repete a mensagem.
  await expect(memberPage).not.toHaveURL(/lida=/);
  await expect(memberPage.getByText(title)).toHaveCount(0);
  await memberPage.reload();
  await expect(memberPage.getByText(title)).toHaveCount(0);
  await expect(memberPage.getByTestId("news-read-result")).toHaveCount(0);

  const otherContext = await browser.newContext();
  const otherPage = await otherContext.newPage();
  await signIn(otherPage, other.email);
  await otherPage.goto("/inicio");
  await expect(otherPage.getByText(title)).toHaveCount(0);

  await leaderContext.close();
  await memberContext.close();
  await otherContext.close();
});
