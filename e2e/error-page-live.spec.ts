import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import AxeBuilder from "@axe-core/playwright";
import { expect, test, type Page } from "@playwright/test";
import { giveHouse } from "./give-house";
import { uniqueEmail } from "./unique-email";
import { TERM_VERSION } from "./term-version";

// Página de erro das telas que falham no banco (#429), com o app de produção. A falha é forçada por uma política
// restritiva de teste que só levanta erro para as duas pessoas daqui (as demais passam), criada e apagada no fim.
//   E2E_LIVE_SUPABASE_URL=<API_URL> E2E_LIVE_ANON_KEY=<ANON_KEY> E2E_LIVE_SERVICE_ROLE_KEY=<SERVICE_ROLE_KEY> \
//   E2E_LIVE_DB_CONTAINER=<contêiner do banco> npm run test:e2e -- error-page-live
const API = process.env.E2E_LIVE_SUPABASE_URL;
const SERVICE = process.env.E2E_LIVE_SERVICE_ROLE_KEY;
const DB = process.env.E2E_LIVE_DB_CONTAINER;
test.skip(!API || !SERVICE || !DB, "precisa do Supabase local, das chaves e de E2E_LIVE_DB_CONTAINER");
test.describe.configure({ mode: "serial" });

const psql = (sql: string) =>
  execFileSync("docker", ["exec", "-i", DB!, "psql", "-X", "-qAt", "-U", "postgres", "-d", "postgres", "-v", "ON_ERROR_STOP=1", "-c", sql], { encoding: "utf8" });

const teardown = `
drop policy if exists e2e_error_page on public.contact_visibility;
drop function if exists public.e2e_error_page();`;

const admin = (path: string, init: RequestInit = {}) =>
  fetch(`${API}${path}`, { ...init, headers: { apikey: SERVICE!, Authorization: `Bearer ${SERVICE}`, "Content-Type": "application/json", ...init.headers } });

async function createPerson(tag: string): Promise<{ id: string; email: string }> {
  const email = uniqueEmail(`erro.${tag}`);
  const user = await (await admin("/auth/v1/admin/users", { method: "POST", body: JSON.stringify({ email, password: `Erro-${tag}-${Date.now()}-teste-longa`, email_confirm: true }) })).json();
  const res = await admin("/rest/v1/profiles", {
    method: "POST",
    headers: { Prefer: "return=minimal" },
    body: JSON.stringify({ id: user.id, display_name_enc: "v1.AAAAAAAAAAAAAAAA.BBBBBBBBBBBBBBBBBBBBBB", municipality_code: 3550308, consent_version: "v1", access_status: "active", status: "active" }),
  });
  expect(res.status).toBe(201);
  await giveHouse(admin, user.id);
  await admin("/rest/v1/consent_acceptances", { method: "POST", headers: { Prefer: "return=minimal" }, body: JSON.stringify({ user_id: user.id, version: TERM_VERSION }) });
  // A política só é avaliada se houver linha para ler.
  psql(`insert into public.contact_visibility (profile_id, kind, scope) values ('${user.id}', 'whatsapp', 'none') on conflict do nothing`);
  return { id: user.id, email };
}

async function signIn(page: Page, email: string): Promise<void> {
  const link = await (await admin("/auth/v1/admin/generate_link", { method: "POST", body: JSON.stringify({ type: "magiclink", email }) })).json();
  await page.goto(`/auth/confirmar?token_hash=${link.hashed_token ?? link.properties?.hashed_token}&type=email`);
  await page.getByRole("button", { name: "Entrar" }).click();
  await expect(page).toHaveURL(/\/(inicio|casa)$/);
}

let slow: { id: string; email: string };
let broken: { id: string; email: string };

test.beforeAll(async () => {
  psql(teardown);
  slow = await createPerson("tempo");
  broken = await createPerson("outro");
  psql(`${teardown}
create function public.e2e_error_page() returns boolean language plpgsql volatile set search_path = '' as $$
begin
  if auth.uid() = '${slow.id}' then raise exception 'consulta cancelada' using errcode = '57014';
  elsif auth.uid() = '${broken.id}' then raise exception 'detalhe interno do banco' using errcode = 'XX000';
  end if;
  return true;
end $$;
grant execute on function public.e2e_error_page() to authenticated;
create policy e2e_error_page on public.contact_visibility as restrictive for select to authenticated using (public.e2e_error_page());`);
});

test.afterAll(() => {
  psql(teardown);
});

for (const [name, who, message] of [
  ["tempo esgotado (57014)", () => slow, "A consulta demorou demais"],
  ["outra falha do banco", () => broken, "Não deu para carregar agora"],
] as const) {
  test(`${name}: a página de erro da instância, com tentar de novo e o código que está no log`, async ({ page }) => {
    await signIn(page, who().email);
    await page.goto("/conta/contato");
    await expect(page.getByRole("heading", { level: 1, name: "Algo deu errado" })).toBeVisible();
    await expect(page.getByRole("alert").filter({ hasText: message })).toBeVisible();
    await expect(page.getByRole("button", { name: "Tentar de novo" })).toBeVisible();
    await expect(page.getByRole("link", { name: "Ir para o início" })).toBeVisible();
    await expect(page.getByText("Application error")).toHaveCount(0);
    // Nada do banco chega ao navegador.
    expect(await page.content()).not.toMatch(/detalhe interno|consulta cancelada|contact_visibility|57014|XX000/);
    const code = (await page.getByText("Código do erro:").innerText()).split(": ")[1]!.trim();
    expect(code.startsWith("tempo-")).toBe(who() === slow);
    await expect.poll(() => readFileSync("test-results/logs/app.log", "utf8")).toContain(`"digest":"${/^\d+$/.test(code) ? "n" : ""}${code}"`);
    const { violations } = await new AxeBuilder({ page }).withTags(["wcag2a", "wcag2aa", "wcag21aa", "wcag22aa"]).analyze();
    expect(violations.map((v) => v.id)).toEqual([]);
    // Tentar de novo com a falha ainda lá: continua na página de erro, sem quebrar.
    await page.getByRole("button", { name: "Tentar de novo" }).click();
    await expect(page.getByRole("heading", { level: 1, name: "Algo deu errado" })).toBeVisible();
    await page.getByRole("link", { name: "Ir para o início" }).click();
    await expect(page.getByTestId("home-greeting")).toBeVisible();
  });
}

test("tentar de novo depois que a falha passou: a tela volta (#429)", async ({ page }) => {
  await signIn(page, slow.email);
  await page.goto("/conta/contato");
  await expect(page.getByRole("heading", { level: 1, name: "Algo deu errado" })).toBeVisible();
  psql(teardown);
  await page.getByRole("button", { name: "Tentar de novo" }).click();
  await expect(page.getByRole("heading", { level: 1, name: "Quem vê meu contato" })).toBeVisible();
  await expect(page.getByRole("heading", { name: "Algo deu errado" })).toHaveCount(0);
});
