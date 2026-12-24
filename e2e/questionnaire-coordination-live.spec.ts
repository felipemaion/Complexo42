import { createCipheriv, randomBytes } from "node:crypto";
import { readFileSync } from "node:fs";
import { expect, test, type Browser, type Page } from "@playwright/test";
import type { QuestionnaireConfig } from "../src/modules/questionnaire/domain/schema";
import { giveHouse } from "./give-house";
import { uniqueEmail } from "./unique-email";
import { dateBr, day } from "./relative-date";
import { TERM_VERSION } from "./term-version";

// Telas da coordenação do questionário (#174, ADR 0014) contra um Supabase local: resultados com o
// gráfico completo, fila de análise vazia, delegações e o 404 de quem
// não tem permissão. Os resultados nascem pelo caminho de verdade (a pessoa responde na tela e o
// servidor pontua, cifra e assina). Para rodar localmente, com o banco de pé:
//   E2E_LIVE_SUPABASE_URL=<API_URL> E2E_LIVE_ANON_KEY=<ANON_KEY> \
//   E2E_LIVE_SERVICE_ROLE_KEY=<SERVICE_ROLE_KEY> npm run test:e2e -- questionnaire-coordination-live
const API = process.env.E2E_LIVE_SUPABASE_URL;
const SERVICE = process.env.E2E_LIVE_SERVICE_ROLE_KEY;
test.skip(!API || !SERVICE, "precisa do Supabase local e da chave service_role");

const questionnaire = JSON.parse(readFileSync("config/questionnaire.example.json", "utf8")) as QuestionnaireConfig;
const SAO_PAULO = 3550308;

const admin = (path: string, init: RequestInit = {}) =>
  fetch(`${API}${path}`, {
    ...init,
    headers: { apikey: SERVICE!, Authorization: `Bearer ${SERVICE}`, "Content-Type": "application/json", ...init.headers },
  });

async function unitId(path: string): Promise<string> {
  const [unit] = await (await admin(`/rest/v1/units?path=eq.${path}&select=id`)).json();
  return unit.id;
}

/** Pessoa ativa, em SP (estado), com o termo aceito. `inUnit` a move para outra unidade. */
/** `withHouse`: quem só usa as telas (coordenação, pessoa comum) tem a casa aceita (ADR 0017); quem responde o questionário não. */
async function createPerson(tag: string, inUnit?: string, withHouse = false): Promise<{ id: string; email: string }> {
  const email = uniqueEmail(`coord.${tag}`);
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
  if (withHouse) await giveHouse(admin, user.id);
  await admin("/rest/v1/consent_acceptances", { method: "POST", headers: { Prefer: "return=minimal" }, body: JSON.stringify({ user_id: user.id, version: TERM_VERSION }) });
  if (inUnit) {
    await admin(`/rest/v1/unit_members?profile_id=eq.${user.id}&left_at=is.null`, { method: "PATCH", body: JSON.stringify({ left_at: new Date().toISOString() }) });
    const placed = await admin("/rest/v1/unit_members", {
      method: "POST",
      headers: { Prefer: "return=minimal" },
      body: JSON.stringify({ unit_id: await unitId(inUnit), profile_id: user.id }),
    });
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
  // Quem tem casa cai em /inicio; quem ainda não tem (as pessoas que respondem o questionário aqui) cai em /casa (ADR 0017).
  // Esperar só /inicio dependia de a página ser vista antes do redirecionamento para /casa: corrida, vermelha na main.
  await expect(page).toHaveURL(/\/(inicio|casa)$/);
}

/** A pessoa responde o questionário na tela (o servidor pontua, cifra e assina). */
async function answerQuestionnaire(browser: Browser, person: { email: string }, answers: Record<string, number>): Promise<void> {
  const context = await browser.newContext();
  const page = await context.newPage();
  await signIn(page, person.email);
  await page.goto("/casa");
  await page.getByRole("button", { name: "Aceito e quero responder" }).click();
  for (const item of questionnaire.items) {
    await page.getByTestId(`scale-${answers[item.id]}`).click();
    await page.getByRole("button", { name: /^(Próxima|Ver o resultado)$/ }).click();
  }
  await expect(page.getByText("Sugerimos esta casa para você")).toBeVisible();
  await context.close();
}

const allA: Record<string, number> = Object.fromEntries(questionnaire.items.map((item) => [item.id, -5]));
// Eixo 1 todo "muito b": outra casa que a de allA.
const houseB: Record<string, number> = { ...allA, q01: 5, q05: 5, q09: 5 };

/** As respostas de um pedido aberto, cifradas como o servidor faz (ADR 0003 §3), com a mesma chave de teste do app. */
function encryptAnswers(answers: Record<string, number>, profileId: string): string {
  const iv = randomBytes(12);
  const cipher = createCipheriv("aes-256-gcm", Buffer.from(process.env.E2E_FIELD_ENCRYPTION_KEY!, "base64"), iv);
  cipher.setAAD(Buffer.from(`house_analysis_requests.answers_enc.${profileId}`));
  const body = Buffer.concat([cipher.update(JSON.stringify(answers), "utf8"), cipher.final(), cipher.getAuthTag()]);
  return `v1.${iv.toString("base64url")}.${body.toString("base64url")}`;
}

async function viewedEvents(targetId: string): Promise<{ actor_id: string }[]> {
  return (await admin(`/rest/v1/audit_log?event=eq.questionnaire_result_viewed&target_id=eq.${targetId}&select=actor_id`)).json();
}

test("resultados, fila, delegação e 404 (ADR 0014, #174)", async ({ browser }) => {
  test.setTimeout(180_000);
  // Gente: a coordenação nacional (gestora da raiz), um gestor de SP (futuro delegado), duas pessoas
  // de SP com resultado, uma de Minas Gerais com resultado e uma pessoa comum (sem resultado).
  const root = await createPerson("raiz", undefined, true);
  await makeManager(root.id, "br");
  const state = await createPerson("sp", undefined, true);
  await makeManager(state.id, "br.sp");
  const first = await createPerson("a");
  const second = await createPerson("b");
  const outside = await createPerson("mg", "br.mg");
  const plain = await createPerson("comum", undefined, true);
  await answerQuestionnaire(browser, first, allA);
  await answerQuestionnaire(browser, second, houseB);
  await answerQuestionnaire(browser, outside, allA);

  // --- Pessoa comum: as telas não existem para ela (404), sem dizer que existem.
  const plainContext = await browser.newContext();
  const plainPage = await plainContext.newPage();
  await signIn(plainPage, plain.email);
  for (const path of ["/coordenacao/casas/resultados", "/coordenacao/casas/analise", "/coordenacao/casas/delegacoes", `/coordenacao/casas/resultados/${first.id}`]) {
    expect((await plainPage.goto(path))?.status(), path).toBe(404);
  }
  await plainContext.close();

  // --- Coordenação nacional.
  const rootContext = await browser.newContext();
  const page = await rootContext.newPage();
  await signIn(page, root.email);
  await page.goto("/coordenacao");
  await expect(page.getByRole("link", { name: "Resultados do questionário" })).toBeVisible();
  // Sem caso aberto, a fila não ocupa o menu.
  await expect(page.getByRole("link", { name: "Casos do questionário para analisar" })).toHaveCount(0);
  await expect(page.getByRole("link", { name: "Delegar acesso ao questionário" })).toBeVisible();

  // Lista: as três pessoas com resultado (a do estado de Minas também: a nacional vê todas), com casa e totem.
  await page.goto("/coordenacao/casas/resultados");
  for (const person of [first, second, outside]) {
    await expect(page.locator(`a[href="/coordenacao/casas/resultados/${person.id}"]`)).toHaveCount(1);
  }
  await expect(page.locator(`a[href="/coordenacao/casas/resultados/${plain.id}"]`)).toHaveCount(0);

  // Filtro por casa: só as que têm a casa escolhida.
  const houseOfFirst = await page.locator(`tr:has(a[href="/coordenacao/casas/resultados/${first.id}"]) td`).nth(1).innerText();
  await page.getByLabel("Casa sugerida").selectOption({ label: houseOfFirst });
  await page.getByRole("button", { name: "Filtrar" }).click();
  await expect(page.locator(`a[href="/coordenacao/casas/resultados/${first.id}"]`)).toHaveCount(1);
  await expect(page.locator(`a[href="/coordenacao/casas/resultados/${second.id}"]`)).toHaveCount(0);

  // A lista não mostra totem nem nota (só nome, casa e data): eles só aparecem ao abrir, que registra o acesso.
  await expect(page.locator("th", { hasText: "Totem" })).toHaveCount(0);
  await expect(page.locator(`tr:has(a[href="/coordenacao/casas/resultados/${first.id}"])`)).not.toContainText(/\b[A-Z]{2}\b/);
  // Nem a medalha (/totens/) nem o nome de um totem na lista (o totem só aparece ao abrir a pessoa).
  const listHtml = await page.content();
  expect(listHtml).not.toContain("/totens/");
  for (const label of Object.values(questionnaire.totemLabels)) expect(listHtml).not.toContain(label.name);
  await expect(page.getByTestId("totem-medal")).toHaveCount(0);

  // Abrir: gráfico completo (4 eixos, 8 raios, com os nomes da config) e totem; o acesso é registrado.
  expect(await viewedEvents(first.id)).toEqual([]);
  await page.locator(`a[href="/coordenacao/casas/resultados/${first.id}"]`).click();
  await expect(page.getByTestId("result-totem")).toHaveText(/^.+ \([A-Z]{2}\)$/);
  await expect(page.getByTestId("spider-chart").locator("svg text")).toHaveCount(12); // 8 polos + 4 casas nas zonas (#201)
  await expect(page.getByTestId("spider-chart").getByTestId("house-zone")).toHaveCount(4);
  // Ordem em cruz (#201): raios a1, a3, a2, a4, b1, b3, b2, b4 (os 8 primeiros textos são os polos).
  const { house1, totem1, house2, totem2 } = questionnaire.axes;
  const crossLabels = [house1.poleLabels.a, totem1.poleLabels.a, house2.poleLabels.a, totem2.poleLabels.a, house1.poleLabels.b, totem1.poleLabels.b, house2.poleLabels.b, totem2.poleLabels.b];
  expect((await page.getByTestId("spider-chart").locator("svg text").allTextContents()).slice(0, 8)).toEqual(crossLabels);
  for (const axis of Object.values(questionnaire.axes)) {
    for (const label of [axis.poleLabels.a, axis.poleLabels.b]) await expect(page.getByTestId("spider-chart").locator("svg text", { hasText: label })).toHaveCount(1);
  }
  expect(await viewedEvents(first.id)).toEqual([{ actor_id: root.id }]);
  // Resultado de quem não existe ou não tem resultado: 404.
  expect((await page.goto(`/coordenacao/casas/resultados/${plain.id}`))?.status()).toBe(404);
  expect((await page.goto("/coordenacao/casas/resultados/nao-e-um-id"))?.status()).toBe(404);

  // Fila de análise: respostas novas nunca empatam (chave sem empate, #211), então não nascem casos pelo app; a fila
  // fica para casos antigos e a correção pela coordenação, coberta nos testes de unidade e do banco.
  await page.goto("/coordenacao/casas/analise");
  await expect(page.getByTestId("case-row")).toHaveCount(0);

  // Com um caso aberto (plantado no banco: o app já não os abre), o item volta ao menu e leva à fila.
  const [answered] = (await (await admin(`/rest/v1/questionnaire_results?profile_id=eq.${first.id}&select=term_version`)).json()) as {
    term_version: string;
  }[];
  const opened = await admin("/rest/v1/house_analysis_requests", {
    method: "POST",
    headers: { Prefer: "return=representation" },
    body: JSON.stringify({ profile_id: first.id, term_version: answered!.term_version, tied_axes: ["house1"], answers_enc: encryptAnswers(allA, first.id) }),
  });
  expect(opened.status).toBe(201);
  const [openCase] = (await opened.json()) as { id: string }[];
  try {
    await page.goto("/coordenacao");
    await page.getByRole("link", { name: "Casos do questionário para analisar" }).click();
    await expect(page).toHaveURL(/\/coordenacao\/casas\/analise$/);
    await expect(page.getByTestId("case-row")).toHaveCount(1);
  } finally {
    // O banco é compartilhado entre os specs: o caso plantado não pode sobrar.
    await admin(`/rest/v1/house_analysis_requests?id=eq.${openCase!.id}`, { method: "DELETE" });
  }

  // --- O gestor de SP, sem delegação: não vê as telas do questionário (nem os atalhos).
  const stateContext = await browser.newContext();
  const statePage = await stateContext.newPage();
  await signIn(statePage, state.email);
  await statePage.goto("/coordenacao");
  await expect(statePage.getByRole("link", { name: "Resultados do questionário" })).toHaveCount(0);
  expect((await statePage.goto("/coordenacao/casas/resultados"))?.status()).toBe(404);

  // --- Delegações: só a nacional. Concede ao gestor de SP.
  const stateUnit = await unitId("br.sp");
  await page.goto("/coordenacao/casas/delegacoes");
  await page.getByLabel("Gestor e unidade").selectOption({ value: `${state.id}:${stateUnit}` });
  await page.getByRole("button", { name: "Delegar" }).click();
  await expect(page.getByText("Delegação concedida.")).toBeVisible();
  const [grant] = await (await admin(`/rest/v1/questionnaire_data_grants?grantee_id=eq.${state.id}&revoked_at=is.null&select=id`)).json();
  await expect(page.locator(`input[name="concessao"][value="${grant.id}"]`)).toHaveCount(1);

  // O delegado passa a ver os atalhos de resultados e fila (não o de delegações), só o escopo dele.
  await statePage.goto("/coordenacao");
  await expect(statePage.getByRole("link", { name: "Resultados do questionário" })).toBeVisible();
  await expect(statePage.getByRole("link", { name: "Delegar acesso ao questionário" })).toHaveCount(0);
  await statePage.goto("/coordenacao/casas/resultados");
  await expect(statePage.locator(`a[href="/coordenacao/casas/resultados/${first.id}"]`)).toHaveCount(1);
  await expect(statePage.locator(`a[href="/coordenacao/casas/resultados/${outside.id}"]`)).toHaveCount(0);
  expect((await statePage.goto(`/coordenacao/casas/resultados/${outside.id}`))?.status()).toBe(404);
  expect((await statePage.goto("/coordenacao/casas/delegacoes"))?.status()).toBe(404);
  await statePage.goto(`/coordenacao/casas/resultados/${first.id}`);
  await expect(statePage.getByTestId("spider-chart").locator("svg text")).toHaveCount(12); // 8 polos + 4 casas nas zonas (#201)
  await expect(statePage.getByTestId("spider-chart").getByTestId("house-zone")).toHaveCount(4);
  expect((await viewedEvents(first.id)).map((event) => event.actor_id)).toEqual(expect.arrayContaining([root.id, state.id]));

  // Revogada a delegação, o delegado volta a receber 404.
  await page.goto("/coordenacao/casas/delegacoes");
  await page.locator(`input[name="concessao"][value="${grant.id}"]`).locator("xpath=..").getByRole("button", { name: "Revogar" }).click();
  await expect(page.getByText("Delegação revogada.")).toBeVisible();
  expect((await statePage.goto("/coordenacao/casas/resultados"))?.status()).toBe(404);

  await stateContext.close();
  await rootContext.close();
});

test("a coordenação nacional troca a casa da pessoa com a janela fechada e a troca fica no audit_log (ADR 0016)", async ({ browser }) => {
  test.setTimeout(120_000);
  const root = await createPerson("raiz-troca", undefined, true);
  await makeManager(root.id, "br");
  const person = await createPerson("troca");
  // A pessoa responde na tela e aceita a casa sugerida (janela fechada: a primeira escolha é livre).
  const personContext = await browser.newContext();
  const personPage = await personContext.newPage();
  await signIn(personPage, person.email);
  await personPage.goto("/casa");
  await personPage.getByRole("button", { name: "Aceito e quero responder" }).click();
  for (const item of questionnaire.items) {
    await personPage.getByTestId(`scale-${allA[item.id]}`).click();
    await personPage.getByRole("button", { name: /^(Próxima|Ver o resultado)$/ }).click();
  }
  await personPage.getByRole("button", { name: "Aceitar" }).click();
  // Espera a casa gravada: o aviso ausente, sozinho, já vale antes de a gravação terminar.
  await expect(personPage.getByRole("main").getByText("Minha casa", { exact: true }).first()).toBeVisible();
  await expect(personPage.getByTestId("house-lock-notice")).toHaveCount(0);
  await personContext.close();
  const [before] = (await (await admin(`/rest/v1/house_members?profile_id=eq.${person.id}&left_at=is.null&select=house_key`)).json()) as {
    house_key: string;
  }[];

  const context = await browser.newContext();
  const page = await context.newPage();
  await signIn(page, root.email);
  await page.goto(`/coordenacao/casas/resultados/${person.id}`);
  const target = before!.house_key === "atenas" ? { id: "alexandria", name: "Alexandria" } : { id: "atenas", name: "Atenas" };
  await page.getByLabel("Nova casa").selectOption({ label: target.name });
  await page.getByRole("button", { name: "Trocar a casa" }).click();
  await expect(page.getByText("Casa trocada.")).toBeVisible();
  // Casa sugerida × escolhida: o detalhe e a lista destacam a diferença, com a troca da coordenação e a data.
  await expect(page.getByTestId("result-chosen")).toHaveAttribute("data-differs", "true");
  // A casa sugerida e a escolhida têm o escudo ao lado do nome.
  await expect(page.getByTestId("result-house").getByTestId("house-shield")).toBeVisible();
  await expect(page.getByTestId("result-chosen").getByTestId("house-shield")).toBeVisible();
  // Destaque do resultado: o brasão da casa ESCOLHIDA (e a medalha do totem, quando o código tem uma).
  await expect(page.getByTestId("result-hero").getByTestId("house-shield")).toBeVisible();
  await expect(page.getByTestId("result-chosen")).toContainText("trocada pela coordenação");
  await page.goto("/coordenacao/casas/resultados?outra=1");
  const differing = page.getByTestId("result-chosen").filter({ hasText: "trocada pela coordenação" });
  await expect(differing).toHaveCount(1);
  await expect(differing).toHaveAttribute("data-differs", "true");
  await page.goto("/coordenacao/casas/resultados");
  await expect(page.getByTestId("result-chosen").first()).toBeVisible();
  await context.close();

  const open = (await (await admin(`/rest/v1/house_members?profile_id=eq.${person.id}&left_at=is.null&select=house_key`)).json()) as {
    house_key: string;
  }[];
  expect(open).toEqual([{ house_key: target.id }]);
  const audit = await (await admin(`/rest/v1/audit_log?event=eq.house_changed&target_id=eq.${person.id}&select=actor_id,reason,house_key`)).json();
  expect(audit).toEqual([{ actor_id: root.id, reason: "coordination", house_key: target.id }]);
});

test("a coordenação nacional abre e fecha a janela de transferência; a pessoa vê o link só com ela aberta (ADR 0016)", async ({ browser }) => {
  test.setTimeout(120_000);
  const root = await createPerson("raiz-janela", undefined, true);
  await makeManager(root.id, "br");
  const state = await createPerson("sp-janela", undefined, true);
  await makeManager(state.id, "br.sp");
  const set = (open: boolean) => admin("/rest/v1/cycle_windows?singleton=eq.true", { method: "PATCH", body: JSON.stringify({ swap_mode: open ? "open" : "closed" }) });
  expect((await set(false)).ok).toBe(true);

  // Gestor de estado: sem o atalho no menu e a página é recusada (só a coordenação nacional).
  const stateContext = await browser.newContext();
  const statePage = await stateContext.newPage();
  await signIn(statePage, state.email);
  await statePage.goto("/coordenacao");
  await expect(statePage.getByRole("link", { name: "Ciclos e janelas" })).toHaveCount(0);
  expect((await statePage.goto("/coordenacao/ciclos"))?.status()).toBe(404);
  // O endereço antigo leva à tela dos ciclos, mas só depois do guard: quem não é a nacional recebe 404.
  expect((await statePage.goto("/coordenacao/casas/janela"))?.status()).toBe(404);
  await stateContext.close();

  const context = await browser.newContext();
  const page = await context.newPage();
  await signIn(page, root.email);
  await page.goto("/coordenacao");
  await page.getByRole("link", { name: "Ciclos e janelas" }).click();
  await expect(page).toHaveURL(/\/coordenacao\/ciclos$/);
  const swap = page.getByTestId("window-swap");
  await expect(swap).toHaveAttribute("data-open", "false");
  const setMode = async (label: string, open: boolean) => {
    await page.getByTestId("window-swap").getByRole("radio", { name: label }).check();
    await page.getByTestId("window-swap").getByRole("button", { name: "Salvar modo" }).click();
    await expect(page.getByTestId("cycles-done")).toBeVisible();
    await expect(page.getByTestId("window-swap")).toHaveAttribute("data-open", open ? "true" : "false");
  };
  await setMode("Aberta", true);
  await setMode("Fechada", false);
  // O endereço antigo leva à tela nova.
  await page.goto("/coordenacao/casas/janela");
  await expect(page).toHaveURL(/\/coordenacao\/ciclos$/);
  await context.close();

  // Desde a #607, abrir e fechar à mão é forçar a janela de troca do ciclo: `cycle_window_set`, com a janela e o modo.
  const audit = (await (await admin(`/rest/v1/audit_log?actor_id=eq.${root.id}&event=eq.cycle_window_set&select=reason&order=id`)).json()) as { reason: string }[];
  expect(audit.map((a) => a.reason)).toEqual(["swap:open", "swap:closed"]);
});

test("a coordenação nacional cria, inicia, fecha e reabre um ciclo; tudo fica no audit_log (#607)", async ({ browser }) => {
  test.setTimeout(120_000);
  const root = await createPerson("raiz-ciclo", undefined, true);
  await makeManager(root.id, "br");
  // Banco compartilhado entre execuções: fecha o que outra execução deixou planejado ou em andamento.
  const now = new Date().toISOString();
  const reset = await admin("/rest/v1/cycles?status=in.(planned,running)", {
    method: "PATCH",
    body: JSON.stringify({ status: "closed", started_at: now, closed_at: now }),
  });
  expect(reset.ok).toBe(true);

  const context = await browser.newContext();
  const page = await context.newPage();
  await signIn(page, root.email);
  await page.goto("/coordenacao/ciclos");
  const done = page.getByTestId("cycles-done");

  // Novo ciclo com início previsto: a tela mostra as datas das janelas automáticas.
  const create = page.getByTestId("cycle-create");
  await create.getByLabel("Início previsto").fill(day(90));
  await create.getByRole("button", { name: "Novo ciclo" }).click();
  await expect(done).toHaveText("Ciclo criado.");
  const planned = page.getByTestId("cycle-planned");
  await expect(planned).toContainText(`Início previsto em ${dateBr(day(90))}.`);
  await expect(planned).toContainText(`de ${dateBr(day(83))} a ${dateBr(day(97))}`);
  const cycle = await planned.getAttribute("data-cycle");
  // O resumo no topo leva a cada bloco.
  await expect(page.getByTestId("cycles-summary")).toContainText(/Próximo: ciclo \d+/);
  // Cada item numa linha própria, e o link diz só a janela e o estado; a explicação fica fora dele, sem sublinhado
  // (relatório de UX 2026-12-16, A15: eram quatro links emendados que pareciam um parágrafo de erro).
  const summary = page.getByTestId("cycles-summary");
  const swapName = /^Troca de casa e de equipe: (Aberta|Fechada) agora\.$/;
  const swapItem = summary.getByRole("listitem").filter({ has: page.getByRole("link", { name: swapName }) });
  const swapLink = swapItem.getByRole("link", { name: swapName });
  await expect(swapLink).toBeVisible();
  expect((await swapItem.innerText()).length).toBeGreaterThan((await swapLink.innerText()).length);

  // As datas mudam: tirar o início deixa o ciclo sem calendário.
  await planned.getByLabel("Início previsto").fill("");
  await planned.getByRole("button", { name: "Salvar datas" }).click();
  await expect(done).toHaveText("Datas salvas.");
  await expect(page.getByTestId("cycle-planned")).toContainText("Sem datas");

  await page.getByTestId("cycle-planned").getByRole("button", { name: "Iniciar ciclo" }).click();
  await expect(done).toHaveText("Ciclo iniciado.");
  await expect(page.getByTestId("cycle-running")).toHaveAttribute("data-cycle", cycle!);
  // Com um ciclo em andamento, o último fechado não reabre.
  await expect(page.getByTestId("cycle-closed").getByText("Reabrir ciclo", { exact: true })).toHaveCount(0);

  await page.getByTestId("cycle-running").getByText("Fechar ciclo", { exact: true }).click();
  // Fechar em dois passos: a explicação diz o que acontece, e o botão de confirmar diz qual ciclo.
  await expect(page.getByTestId("cycle-running")).toContainText("As equipes e as casas continuam como estão");
  await page.getByTestId("cycle-running").getByRole("button", { name: /^Sim, fechar o ciclo \d+$/ }).click();
  await expect(done).toHaveText("Ciclo fechado. As equipes continuam como estão.");
  await expect(page.getByTestId("cycle-closed")).toHaveAttribute("data-cycle", cycle!);

  // Cancelar fecha a explicação sem mudar nada; depois, reabrir de verdade.
  await page.getByTestId("cycle-closed").getByText("Reabrir ciclo", { exact: true }).click();
  // Aberta a explicação, o botão que a abriu some (sem foco invisível) e o foco vai para o texto.
  await expect(page.getByTestId("cycle-closed").getByText("Reabrir ciclo", { exact: true })).toBeHidden();
  await expect(page.getByTestId("cycle-closed").locator("[data-focus-on-open]")).toBeFocused();
  await page.getByTestId("cycle-closed").getByRole("button", { name: "Cancelar" }).click();
  await expect(page.getByTestId("cycle-closed").getByText("Reabrir ciclo", { exact: true })).toBeFocused();
  await expect(page.getByTestId("cycle-closed").getByRole("button", { name: /^Sim, reabrir o ciclo \d+$/ })).toBeHidden();
  await page.getByTestId("cycle-closed").getByText("Reabrir ciclo", { exact: true }).click();
  await page.getByTestId("cycle-closed").getByRole("button", { name: /^Sim, reabrir o ciclo \d+$/ }).click();
  await expect(done).toHaveText("Ciclo reaberto.");
  await expect(page.getByTestId("cycle-running")).toHaveAttribute("data-cycle", cycle!);
  await page.getByTestId("cycle-running").getByText("Fechar ciclo", { exact: true }).click();
  // Fechar em dois passos: a explicação diz o que acontece, e o botão de confirmar diz qual ciclo.
  await expect(page.getByTestId("cycle-running")).toContainText("As equipes e as casas continuam como estão");
  await page.getByTestId("cycle-running").getByRole("button", { name: /^Sim, fechar o ciclo \d+$/ }).click();
  await expect(done).toHaveText("Ciclo fechado. As equipes continuam como estão.");
  await context.close();

  const audit = (await (await admin(`/rest/v1/audit_log?actor_id=eq.${root.id}&cycle_id=eq.${cycle}&select=event&order=id`)).json()) as { event: string }[];
  expect(audit.map((a) => a.event)).toEqual(["cycle_created", "cycle_dates_changed", "cycle_started", "cycle_closed", "cycle_reopened", "cycle_closed"]);
});
