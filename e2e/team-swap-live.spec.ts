// Pedido de troca de equipe (#607, ADR 0016 item 9), de ponta a ponta com o banco local: na janela aberta, o membro
// vê o aviso no Início, pede outra equipe, acompanha o pedido e desiste; a gestão do estado aprova na tela de
// equipes; tudo fica no audit_log. Abre a janela de troca: roda no projeto `janela` (um arquivo por vez).
import { expect, test, type Page } from "@playwright/test";
import { giveHouse } from "./give-house";
import { uniqueEmail } from "./unique-email";
import { TERM_VERSION } from "./term-version";

const API = process.env.E2E_LIVE_SUPABASE_URL;
const SERVICE = process.env.E2E_LIVE_SERVICE_ROLE_KEY;
test.skip(!API || !SERVICE, "precisa do Supabase local e da chave service_role");

const SAO_PAULO = 3550308;
const admin = (path: string, init: RequestInit = {}) =>
  fetch(`${API}${path}`, {
    ...init,
    headers: { apikey: SERVICE!, Authorization: `Bearer ${SERVICE}`, "Content-Type": "application/json", ...init.headers },
  });

async function one<T>(path: string): Promise<T> {
  const [row] = await (await admin(path)).json();
  return row as T;
}

async function createTeam(parentId: string, name: string): Promise<string> {
  const type = await one<{ id: string }>("/rest/v1/unit_types?key=eq.team&select=id");
  const slug = `swap_${Math.random().toString(36).slice(2, 10)}`;
  const res = await admin("/rest/v1/units", {
    method: "POST",
    headers: { Prefer: "return=representation" },
    body: JSON.stringify({ type_id: type.id, parent_id: parentId, slug, name, path: slug }),
  });
  expect(res.status).toBe(201);
  const [team] = await res.json();
  return team.id;
}

async function createPerson(tag: string, teamId?: string): Promise<{ id: string; email: string }> {
  const email = uniqueEmail(`troca.${tag}`);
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
  if (teamId) {
    await admin(`/rest/v1/unit_members?profile_id=eq.${user.id}&left_at=is.null`, {
      method: "PATCH",
      body: JSON.stringify({ left_at: new Date().toISOString(), left_reason: "moved" }),
    });
    const placed = await admin("/rest/v1/unit_members", { method: "POST", headers: { Prefer: "return=minimal" }, body: JSON.stringify({ unit_id: teamId, profile_id: user.id }) });
    expect(placed.status).toBe(201);
  }
  return { id: user.id, email };
}

async function signIn(page: Page, email: string): Promise<void> {
  const link = await (await admin("/auth/v1/admin/generate_link", { method: "POST", body: JSON.stringify({ type: "magiclink", email }) })).json();
  await page.goto(`/auth/confirmar?token_hash=${link.hashed_token ?? link.properties?.hashed_token}&type=email`);
  await page.getByRole("button", { name: "Entrar" }).click();
  await expect(page).toHaveURL(/\/inicio$/);
}

const setSwapMode = (mode: string) => admin("/rest/v1/cycle_windows?singleton=eq.true", { method: "PATCH", body: JSON.stringify({ swap_mode: mode }) });

test("na janela, o membro pede troca de equipe e desiste; a gestão aprova; tudo no audit_log (#607)", async ({ browser }) => {
  const state = await one<{ id: string }>("/rest/v1/units?state_code=eq.SP&select=id");
  const suffix = Math.random().toString(36).slice(2, 6).toUpperCase();
  const teamA = await createTeam(state.id, `Equipe Origem ${suffix}`);
  const teamB = await createTeam(state.id, `Equipe Destino ${suffix}`);
  const member = await createPerson("membro", teamA);
  const manager = await createPerson("gestao");
  const role = await admin("/rest/v1/role_assignments", {
    method: "POST",
    headers: { Prefer: "return=minimal" },
    body: JSON.stringify({ profile_id: manager.id, role: "manager", unit_id: state.id }),
  });
  expect(role.status).toBe(201);

  const before = await one<{ swap_mode: string }>("/rest/v1/cycle_windows?singleton=eq.true&select=swap_mode");
  try {
    // Janela fechada: a tela diz que está fechada e não mostra o formulário.
    expect((await setSwapMode("closed")).status).toBe(204);
    const memberPage = await (await browser.newContext()).newPage();
    await signIn(memberPage, member.email);
    await expect(memberPage.getByTestId("home-team-swap")).toHaveCount(0);
    await memberPage.goto("/tarefas/troca-de-equipe");
    await expect(memberPage.getByTestId("swap-window")).toHaveAttribute("data-open", "false");
    await expect(memberPage.getByTestId("swap-team")).toContainText(`Equipe Origem ${suffix}`);
    await expect(memberPage.getByTestId("swap-form")).toHaveCount(0);

    // Janela aberta: o Início avisa e leva à tela; o membro pede a equipe de destino.
    expect((await setSwapMode("open")).status).toBe(204);
    await memberPage.goto("/inicio");
    await memberPage.getByTestId("home-team-swap").getByRole("link", { name: "Trocar de equipe" }).click();
    await expect(memberPage).toHaveURL(/\/tarefas\/troca-de-equipe$/);
    await expect(memberPage.getByTestId("swap-window")).toHaveAttribute("data-open", "true");
    await memberPage.getByRole("radio", { name: "Qualquer outra equipe (a coordenação escolhe)" }).check();
    await memberPage.getByRole("button", { name: "Pedir troca" }).click();
    await expect(memberPage.getByTestId("swap-done")).toHaveText("Pedido enviado. A coordenação vai decidir.");
    await expect(memberPage.getByTestId("swap-pending")).toContainText("qualquer outra equipe");
    await memberPage.getByRole("button", { name: "Cancelar pedido" }).click();
    await expect(memberPage.getByTestId("swap-done")).toHaveText("Pedido cancelado. Você continua na sua equipe.");
    await expect(memberPage.getByTestId("swap-last")).toHaveAttribute("data-status", "cancelled");

    await memberPage.getByRole("radio", { name: `Equipe Destino ${suffix}` }).check();
    await memberPage.getByRole("button", { name: "Pedir troca" }).click();
    await expect(memberPage.getByTestId("swap-pending")).toContainText(`Equipe Destino ${suffix}`);
    await memberPage.goto("/inicio");
    await expect(memberPage.getByTestId("home-team-swap")).toContainText("aguardando a coordenação");

    // A gestão do estado vê o pedido na tela de equipes e aprova.
    const managerPage = await (await browser.newContext()).newPage();
    await signIn(managerPage, manager.email);
    await managerPage.goto("/coordenacao/equipes");
    const item = managerPage.getByTestId("swap-request").filter({ hasText: `Equipe Origem ${suffix}` });
    await expect(item).toContainText(`Pediu: Equipe Destino ${suffix}`);
    await item.getByRole("button", { name: new RegExp(`^Aprovar: ir para Equipe Destino ${suffix}`) }).click();
    await expect(managerPage.getByTestId("swap-decided")).toHaveText("Pedido aprovado. A pessoa já está na nova equipe.");
    await expect(managerPage.getByTestId("swap-request").filter({ hasText: `Equipe Origem ${suffix}` })).toHaveCount(0);

    // O membro vê a equipe nova e o resultado do último pedido.
    await memberPage.goto("/tarefas/troca-de-equipe");
    await expect(memberPage.getByTestId("swap-team")).toContainText(`Equipe Destino ${suffix}`);
    await expect(memberPage.getByTestId("swap-last")).toHaveAttribute("data-status", "approved");

    const events = (await (await admin(`/rest/v1/audit_log?target_id=eq.${member.id}&event=like.team_swap_*&select=event&order=id`)).json()) as { event: string }[];
    expect(events.map((e) => e.event)).toEqual(["team_swap_requested", "team_swap_cancelled", "team_swap_requested", "team_swap_approved"]);
    const placed = await one<{ unit_id: string }>(`/rest/v1/unit_members?profile_id=eq.${member.id}&left_at=is.null&select=unit_id`);
    expect(placed.unit_id).toBe(teamB);
  } finally {
    await setSwapMode(before.swap_mode);
  }
});
