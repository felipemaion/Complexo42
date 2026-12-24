import { createCipheriv, createHash, randomBytes } from "node:crypto";
import { mkdirSync } from "node:fs";
import AxeBuilder from "@axe-core/playwright";
import { expect, test, type Browser, type Page } from "@playwright/test";
import { giveHouse } from "./give-house";
import { uniqueEmail } from "./unique-email";
import { TERM_VERSION } from "./term-version";

// Pedido de contato (#534), contra um Supabase local: o colega pede no perfil, o dono libera só o WhatsApp em "Quem vê
// meu contato", o colega vê só o WhatsApp, o dono deixa de liberar e o contato some. Recusa silenciosa: o recusado vê o
// mesmo "pedido enviado". Quem não é da equipe não vê o botão. Como rodar: ver teams-admin-live.spec.ts.
// Capturas para o PR: CAPTURE_DIR=/caminho (desktop 1440 e celular 390x844).
const API = process.env.E2E_LIVE_SUPABASE_URL;
const ANON = process.env.E2E_LIVE_ANON_KEY;
const SERVICE = process.env.E2E_LIVE_SERVICE_ROLE_KEY;
const CAPTURES = process.env.CAPTURE_DIR;
test.skip(!API || !SERVICE, "precisa do Supabase local e da chave service_role");

const SAO_PAULO = 3550308;
const WCAG_TAGS = ["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa"];
const PHONE = "+5511987654321";

/** O formato do ADR 0003 §3, com a mesma chave de teste do app (playwright.config.ts). */
function encrypt(value: string, aad: string): string {
  const iv = randomBytes(12);
  const cipher = createCipheriv("aes-256-gcm", Buffer.from(process.env.E2E_FIELD_ENCRYPTION_KEY!, "base64"), iv);
  cipher.setAAD(Buffer.from(aad));
  const body = Buffer.concat([cipher.update(value, "utf8"), cipher.final(), cipher.getAuthTag()]);
  return `v1.${iv.toString("base64url")}.${body.toString("base64url")}`;
}

const admin = (path: string, init: RequestInit = {}) =>
  fetch(`${API}${path}`, {
    ...init,
    headers: { apikey: SERVICE!, Authorization: `Bearer ${SERVICE}`, "Content-Type": "application/json", ...init.headers },
  });

type Person = { id: string; email: string; password: string };

async function createPerson(tag: string, name: string, teamId?: string): Promise<Person> {
  const email = uniqueEmail(`pedido.${tag}`);
  const password = `Pedido-${tag}-${Date.now()}-teste-longa`;
  const user = await (await admin("/auth/v1/admin/users", { method: "POST", body: JSON.stringify({ email, password, email_confirm: true }) })).json();
  const res = await admin("/rest/v1/profiles", {
    method: "POST",
    headers: { Prefer: "return=minimal" },
    body: JSON.stringify({
      id: user.id,
      display_name_enc: encrypt(name, `profiles.display_name_enc.${user.id}`),
      municipality_code: SAO_PAULO,
      consent_version: "v1",
      access_status: "active",
      status: "active",
    }),
  });
  expect(res.status).toBe(201);
  const contact = await admin("/rest/v1/profile_contacts", {
    method: "POST",
    headers: { Prefer: "return=minimal" },
    body: JSON.stringify({
      profile_id: user.id,
      whatsapp_enc: encrypt(PHONE, `profile_contacts.whatsapp_enc.${user.id}`),
      whatsapp_hmac: createHash("sha256").update(`${user.id}-${Date.now()}`).digest("hex"),
    }),
  });
  expect(contact.status).toBe(201);
  await giveHouse(admin, user.id);
  await admin("/rest/v1/consent_acceptances", { method: "POST", headers: { Prefer: "return=minimal" }, body: JSON.stringify({ user_id: user.id, version: TERM_VERSION }) });
  if (teamId) {
    await admin(`/rest/v1/unit_members?profile_id=eq.${user.id}&left_at=is.null`, { method: "PATCH", body: JSON.stringify({ left_at: new Date().toISOString() }) });
    const placed = await admin("/rest/v1/unit_members", { method: "POST", headers: { Prefer: "return=minimal" }, body: JSON.stringify({ unit_id: teamId, profile_id: user.id }) });
    expect(placed.status).toBe(201);
  }
  return { id: user.id, email, password };
}

async function unitId(path: string): Promise<string> {
  const [unit] = await (await admin(`/rest/v1/units?path=eq.${path}&select=id`)).json();
  return unit.id;
}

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
  const page = await (await browser.newContext()).newPage();
  const link = await (await admin("/auth/v1/admin/generate_link", { method: "POST", body: JSON.stringify({ type: "magiclink", email: person.email }) })).json();
  await page.goto(`/auth/confirmar?token_hash=${link.hashed_token ?? link.properties?.hashed_token}&type=email`);
  await page.getByRole("button", { name: "Entrar" }).click();
  await expect(page).toHaveURL(/\/(inicio|casa)$/);
  return page;
}

/** Sem rolagem lateral e sem violação WCAG, no celular e no desktop; com CAPTURE_DIR, guarda as duas capturas. */
async function check(page: Page, name: string): Promise<void> {
  await page.emulateMedia({ reducedMotion: "reduce" });
  for (const [width, height, size] of [[390, 844, "celular"], [1440, 900, "desktop"]] as const) {
    await page.setViewportSize({ width, height });
    const extra = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
    expect(extra, `rolagem horizontal em ${name} (${width}px)`).toBeLessThanOrEqual(0);
    const { violations } = await new AxeBuilder({ page }).withTags(WCAG_TAGS).exclude("iframe").analyze();
    expect(violations.map((v) => `${v.id}: ${v.nodes.map((n) => n.target.join(" ")).join(", ")}`), `${name} (${width}px)`).toEqual([]);
    if (CAPTURES) {
      mkdirSync(CAPTURES, { recursive: true });
      await page.screenshot({ path: `${CAPTURES}/${name}-${size}.png`, fullPage: true });
    }
  }
}

test("pedido de contato: pedir, liberar só o WhatsApp, ver, deixar de liberar; recusa silenciosa; fora da equipe sem botão", async ({ browser }) => {
  test.setTimeout(300_000);
  const stamp = Date.now();
  const root = await createPerson("raiz", "Raiz Gestora");
  const rootRole = await admin("/rest/v1/role_assignments", { method: "POST", headers: { Prefer: "return=minimal" }, body: JSON.stringify({ profile_id: root.id, role: "manager", unit_id: await unitId("br") }) });
  expect(rootRole.status).toBe(201);
  const created = async (name: string): Promise<string> => {
    const res = await rpcAs(root, "create_team", { p_parent: await unitId("br.sp.abc"), p_name: `${name} ${stamp}` });
    expect(res.ok).toBe(true);
    return (await res.json()) as string;
  };
  const team = await created("Equipe do Pedido");
  const other = await created("Outra Equipe");
  const owner = await createPerson("dona", "Dona Daniela", team);
  const asker = await createPerson("pede", "Pedro Pede", team);
  const refused = await createPerson("recusado", "Rita Recusada", team);
  const outsider = await createPerson("fora", "Fábio Fora", other);
  const profile = `/pessoas/${owner.id}`;

  // 1. O colega pede.
  const askerPage = await session(browser, asker);
  await askerPage.goto(profile);
  const card = askerPage.getByTestId("contact-request-card");
  await expect(card).toHaveAttribute("data-state", "none");
  await expect(askerPage.getByRole("button", { name: "Ver WhatsApp" })).toHaveCount(0);
  await check(askerPage, "1-perfil-pedir");
  await askerPage.getByRole("button", { name: "Pedir contato" }).click();
  await expect(card.getByRole("status")).toHaveText("Pronto! Seu pedido foi enviado.");
  await expect(card).toHaveAttribute("data-state", "pending");
  await check(askerPage, "2-perfil-pedido-enviado");

  // Quem não é da equipe não vê o cartão.
  const outsiderPage = await session(browser, outsider);
  await outsiderPage.goto(profile);
  await expect(outsiderPage.getByRole("heading", { name: "Dona Daniela" })).toBeVisible();
  await expect(outsiderPage.getByTestId("contact-request-card")).toHaveCount(0);

  // Outro colega pede e será recusado.
  const refusedPage = await session(browser, refused);
  await refusedPage.goto(profile);
  await refusedPage.getByRole("button", { name: "Pedir contato" }).click();
  await expect(refusedPage.getByTestId("contact-request-card")).toHaveAttribute("data-state", "pending");

  // 2. A dona vê os pedidos: libera só o WhatsApp do Pedro e recusa a Rita.
  const ownerPage = await session(browser, owner);
  await ownerPage.goto("/conta/contato");
  const list = ownerPage.getByTestId("received-contact-requests");
  // #591: o número dos pendentes na aba Conta (no nome acessível) e no título; some no zero.
  const badge = ownerPage.getByTestId("tab-account-count");
  await expect(badge).toHaveText("2");
  await expect(ownerPage.getByRole("link", { name: "Conta 2 pedidos de contato" })).toBeVisible();
  await expect(list.getByRole("heading", { level: 2 })).toHaveText(/^Pedidos de contato\s*2$/);
  await expect(list.getByText("Pedro Pede pediu para ver seu contato.")).toBeVisible();
  await expect(list.getByText("Rita Recusada pediu para ver seu contato.")).toBeVisible();
  await check(ownerPage, "3-pedidos-recebidos");
  const pedro = list.getByRole("listitem").filter({ hasText: "Pedro Pede" });
  // "Liberar" só se habilita depois de marcar um tipo, com a dica ao lado enquanto estiver desabilitado.
  await expect(pedro.getByRole("button", { name: "Liberar" })).toBeDisabled();
  await expect(pedro.getByText("Marque ao menos um contato para liberar.")).toBeVisible();
  await pedro.getByRole("checkbox", { name: "WhatsApp" }).check();
  await expect(pedro.getByRole("button", { name: "Liberar" })).toBeEnabled();
  await expect(pedro.getByText("Marque ao menos um contato para liberar.")).toHaveCount(0);
  await list.getByRole("listitem").filter({ hasText: "Pedro Pede" }).getByRole("button", { name: "Liberar" }).click();
  await expect(list.getByRole("status")).toHaveText("Pronto! O contato foi liberado.");
  await expect(badge).toHaveText("1");
  await expect(list.getByText("Pedro Pede vê: WhatsApp.")).toBeVisible();
  // Com pedido ainda por decidir, os já liberados ficam recolhidos num grupo.
  await ownerPage.goto("/conta/contato");
  const grantedGroup = list.getByTestId("granted-contact-requests");
  await expect(grantedGroup.locator("summary")).toHaveText("Contatos que você liberou (1)");
  await expect(list.getByText("Pedro Pede vê: WhatsApp.")).toBeHidden();
  await check(ownerPage, "4-liberados-recolhidos");
  await list.getByRole("listitem").filter({ hasText: "Rita Recusada" }).getByRole("button", { name: "Recusar" }).click();
  await expect(list.getByRole("status")).toHaveText("Pedido recusado. A pessoa não recebe aviso.");
  await expect(badge).toHaveCount(0);
  await expect(list.getByRole("heading", { level: 2 })).toHaveText("Pedidos de contato");
  await expect(list.getByText("Rita Recusada")).toHaveCount(0);
  await expect(list.getByText("Pedro Pede vê: WhatsApp.")).toBeVisible();
  await check(ownerPage, "4-pedido-liberado");

  // 3. O Pedro vê só o WhatsApp; a Rita continua vendo "pedido enviado" (recusa silenciosa).
  await askerPage.goto(profile);
  await expect(card).toHaveAttribute("data-state", "granted");
  await expect(card).toContainText("A pessoa liberou: WhatsApp.");
  await expect(askerPage.getByRole("button", { name: "Ver e-mail" })).toHaveCount(0);
  await askerPage.getByRole("button", { name: "Ver WhatsApp" }).click();
  await expect(askerPage.getByRole("link", { name: /Abrir no WhatsApp/ })).toHaveAttribute("href", "https://wa.me/5511987654321");
  await check(askerPage, "5-perfil-contato-liberado");
  await refusedPage.goto(profile);
  await expect(refusedPage.getByTestId("contact-request-card")).toHaveAttribute("data-state", "pending");
  await expect(refusedPage.getByRole("button", { name: "Pedir contato" })).toHaveCount(0);
  await expect(refusedPage.getByText(/recus/i)).toHaveCount(0);

  // 4. A dona deixa de liberar; o Pedro não vê mais.
  await ownerPage.goto("/conta/contato");
  await list.getByRole("listitem").filter({ hasText: "Pedro Pede" }).getByRole("button", { name: "Deixar de liberar" }).click();
  await expect(list.getByRole("status")).toHaveText("Pronto! A pessoa não vê mais seu contato.");
  await askerPage.goto(profile);
  await expect(card).toHaveAttribute("data-state", "not_granted");
  // Ainda no prazo do pedido original: a data em que dá para pedir de novo (do próprio pedido; não revela nada).
  await expect(card).toContainText(/Não liberado\. Você pode pedir de novo a partir de \d{1,2} de \p{L}+ de \d{4}\./u);
  await expect(askerPage.getByRole("button", { name: "Ver WhatsApp" })).toHaveCount(0);
  // O novo pedido segue o prazo do pedido original: ainda não dá para pedir de novo.
  await expect(askerPage.getByRole("button", { name: "Pedir de novo" })).toHaveCount(0);
  await check(askerPage, "6-perfil-nao-liberado");
});
