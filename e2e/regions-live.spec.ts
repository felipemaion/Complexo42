import { expect, test, type Browser, type Page } from "@playwright/test";
import { giveHouse } from "./give-house";
import { uniqueEmail } from "./unique-email";
import { TERM_VERSION } from "./term-version";

// Regiões do estado (#528), contra o Supabase local: a coordenação estadual cria uma região e nomeia quem a coordena; o
// próprio e-mail recebe a explicação de que a nacional nomeia; monitor e coordenador regional não abrem a tela. Sem
// Supabase (o CI sem banco): só a proteção da rota. Para rodar com o banco, ver o topo de e2e/coordination-live.spec.ts.
// ATENÇÃO: o teste das áreas apaga e regrava a cobertura de Guaratuba e, ao salvar, o banco realoca TODAS as equipes
// regionais do Paraná pela área. Por isso ele fica no PR, que nenhum outro spec usa. Rode só num stack isolado, nunca
// no Supabase local compartilhado.
const API = process.env.E2E_LIVE_SUPABASE_URL;
const SERVICE_KEY = process.env.E2E_LIVE_SERVICE_KEY ?? process.env.E2E_LIVE_SERVICE_ROLE_KEY;
const LIVE = Boolean(API && process.env.E2E_LIVE_ANON_KEY && SERVICE_KEY);
const REGIONS = "/coordenacao/regioes";

test("sem sessão, a tela de regiões manda para o login", async ({ page }) => {
  await page.goto(REGIONS);
  await expect(page).toHaveURL(new RegExp(`/entrar\\?next=${encodeURIComponent(REGIONS)}$`));
});

test.describe("regiões com o Supabase local", () => {
  test.skip(!LIVE, "precisa do Supabase local e das chaves locais (ver e2e/coordination-live.spec.ts)");
  test.describe.configure({ mode: "serial" });

  const SAO_PAULO = 3550308;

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

  /** Pessoa ativa (por padrão em São Paulo; entra na unidade do estado do município), já com o aceite do termo v1. */
  async function activeMember(
    tag: string,
    role?: { role: "manager" | "monitor"; unit: string },
    municipality = SAO_PAULO,
  ): Promise<{ email: string; id: string }> {
    const email = uniqueEmail(`regioes.${tag}`);
    const user = await (await admin("/auth/v1/admin/users", { method: "POST", body: JSON.stringify({ email, email_confirm: true }) })).json();
    const profile = await admin("/rest/v1/profiles", {
      method: "POST",
      headers: { Prefer: "return=minimal" },
      body: JSON.stringify({
        id: user.id,
        display_name_enc: "v1.AAAAAAAAAAAAAAAA.BBBBBBBBBBBBBBBBBBBBBB",
        municipality_code: municipality,
        consent_version: "v1",
        access_status: "active",
        status: "active",
      }),
    });
    expect(profile.status).toBe(201);
    await giveHouse(admin, user.id);
    const consent = await admin("/rest/v1/consent_acceptances", {
      method: "POST",
      headers: { Prefer: "return=minimal" },
      body: JSON.stringify({ user_id: user.id, version: TERM_VERSION }),
    });
    expect(consent.status).toBe(201);
    if (role) {
      const granted = await admin("/rest/v1/role_assignments", {
        method: "POST",
        headers: { Prefer: "return=minimal" },
        body: JSON.stringify({ profile_id: user.id, role: role.role, unit_id: await unitId(role.unit) }),
      });
      expect(granted.status).toBe(201);
    }
    return { email, id: user.id };
  }

  test("a coordenação estadual cria a região e não nomeia a si mesma", async ({ browser }) => {
    const manager = await activeMember("estadual", { role: "manager", unit: "br.sp" });
    const page = await openSession(browser, manager.email);
    await page.goto(REGIONS);
    const name = `Região de teste ${Date.now()}`;
    await page.getByLabel("Nome da região").fill(name);
    await page.getByRole("button", { name: "Criar região" }).click();
    await expect(page.getByRole("status").filter({ hasText: "Região criada." })).toBeVisible();
    await expect(page.getByRole("heading", { name })).toBeVisible();
    expect(new URL(page.url()).search).not.toContain("%40");

    await page.getByLabel("E-mail de login de quem vai coordenar").fill(manager.email);
    await page.getByRole("button", { name: "Nomear coordenador" }).click();
    await expect(page.getByRole("alert").filter({ hasText: "Você não pode nomear a si mesmo." })).toBeVisible();

    const other = await activeMember("regional-novo");
    await page.getByLabel("E-mail de login de quem vai coordenar").fill(other.email);
    await page.getByRole("button", { name: "Nomear coordenador" }).click();
    await expect(page.getByRole("status").filter({ hasText: "Pedido concluído." })).toBeVisible();
    const region = new URL(page.url()).searchParams.get("regiao");
    const roles = await (await admin(`/rest/v1/role_assignments?profile_id=eq.${other.id}&unit_id=eq.${region}&role=eq.manager&revoked_at=is.null&select=id`)).json();
    expect(roles).toHaveLength(1);
    // A página da região lista quem já a coordena: confirma o pedido neutro.
    await page.reload();
    await expect(page.getByRole("list", { name: "Quem coordena esta região" }).getByRole("listitem")).toHaveCount(1);
  });

  /** Cria a unidade direto (a criação pela tela já foi testada acima); o gatilho monta o caminho. */
  async function newUnit(kind: "region" | "team", name: string, parent: string): Promise<string> {
    const [type] = await (await admin(`/rest/v1/unit_types?key=eq.${kind}&select=id`)).json();
    const slug = `e2e${kind}${crypto.randomUUID().replaceAll("-", "").slice(0, 12)}`;
    const created = await admin("/rest/v1/units", {
      method: "POST",
      headers: { Prefer: "return=representation" },
      body: JSON.stringify({ type_id: type.id, parent_id: parent, slug, name, path: "x" }),
    });
    expect(created.status).toBe(201);
    return (await created.json())[0].id;
  }

  async function putInTeam(profileId: string, team: string): Promise<void> {
    await admin(`/rest/v1/unit_members?profile_id=eq.${profileId}&left_at=is.null`, {
      method: "PATCH",
      body: JSON.stringify({ left_at: new Date().toISOString(), left_reason: "moved" }),
    });
    const joined = await admin("/rest/v1/unit_members", { method: "POST", body: JSON.stringify({ unit_id: team, profile_id: profileId }) });
    expect(joined.status).toBe(201);
  }

  /**
   * Arquiva uma unidade de teste sem áreas. Região com gente ou equipe ativa não se arquiva (#536): antes, as equipes
   * abaixo dela são arquivadas (o Salvar pode ter trazido outras para a região de teste) e quem ainda está nela volta ao
   * estado.
   */
  async function archiveTestUnit(unit: string, state: string): Promise<void> {
    const children = (await (await admin(`/rest/v1/units?parent_id=eq.${unit}&status=eq.active&select=id`)).json()) as { id: string }[];
    for (const child of children) await archiveTestUnit(child.id, state);
    await admin(`/rest/v1/unit_coverage?unit_id=eq.${unit}`, { method: "DELETE" });
    const closed = await admin(`/rest/v1/unit_members?unit_id=eq.${unit}&left_at=is.null&select=profile_id`, {
      method: "PATCH",
      headers: { Prefer: "return=representation" },
      body: JSON.stringify({ left_at: new Date().toISOString(), left_reason: "moved" }),
    });
    const people = (await closed.json()) as { profile_id: string }[];
    if (people.length > 0) {
      const back = people.map((person) => ({ unit_id: state, profile_id: person.profile_id }));
      expect((await admin("/rest/v1/unit_members", { method: "POST", body: JSON.stringify(back) })).status).toBe(201);
    }
    const archived = await admin(`/rest/v1/units?id=eq.${unit}`, { method: "PATCH", body: JSON.stringify({ status: "archived" }) });
    expect(archived.ok).toBe(true);
  }

  /** O que o teste da equipe mista cria no Paraná: arquivado no fim, mesmo com falha, para não acumular regiões de teste. */
  let mixedLeftovers: { state: string; units: string[] } | null = null;

  test.afterAll(async () => {
    if (!mixedLeftovers) return;
    for (const unit of mixedLeftovers.units) await archiveTestUnit(unit, mixedLeftovers.state);
    mixedLeftovers = null;
  });

  test("a coordenação estadual marca as áreas, vê a prévia, decide a equipe mista e salva", async ({ browser }) => {
    // No Paraná: salvar as áreas realoca as equipes regionais do estado inteiro. Em SP, as equipes semeadas de br.sp.abc
    // (que os outros specs usam) se mudavam e quebravam esses specs no CI.
    const GUARATUBA = 4109609;
    const CURITIBA = 4106902;
    const state = await unitId("br.pr");
    const stamp = Date.now();
    // Guaratuba começa sem região (o stack é reusado entre execuções): só assim a equipe vira mista agora.
    expect((await admin(`/rest/v1/unit_coverage?municipality_code=eq.${GUARATUBA}`, { method: "DELETE" })).ok).toBe(true);
    const region = await newUnit("region", `Região de teste ${stamp}`, state);
    const teamName = `Equipe mista ${stamp}`;
    const origin = await newUnit("region", `Origem ${stamp}`, state);
    const team = await newUnit("team", teamName, origin);
    mixedLeftovers = { state, units: [team, region, origin] };
    // Uma pessoa da equipe mora em Guaratuba (a região vai cobrir), a outra na capital (fica no estado): equipe mista.
    await putInTeam((await activeMember("equipe-guaratuba", undefined, GUARATUBA)).id, team);
    await putInTeam((await activeMember("equipe-curitiba", undefined, CURITIBA)).id, team);

    const manager = await activeMember("areas", { role: "manager", unit: "br.pr" }, CURITIBA);
    const page = await openSession(browser, manager.email);
    await page.goto(`${REGIONS}?estado=${state}&regiao=${region}`);
    await expect(page.getByText("Ninguém coordena esta região ainda.")).toBeVisible();
    const save = page.getByRole("button", { name: "Salvar áreas" });
    await expect(save).toBeDisabled();

    await page.getByLabel("Buscar município").fill("guaratuba");
    await page.getByRole("button", { name: "Distritos · Guaratuba" }).click();
    const districts = page.getByRole("list", { name: "Distritos · Guaratuba" });
    await expect(districts.getByText("Pedra Branca do Araraquara")).toBeVisible();
    await districts.getByRole("checkbox", { name: "Pedra Branca do Araraquara" }).check();
    // Fecha os distritos (um deles também se chama Guaratuba) e marca o município inteiro: ele leva os distritos, e o
    // distrito marcado antes sai sozinho (o banco recusa os dois juntos, #536).
    await page.getByRole("button", { name: "Distritos · Guaratuba" }).click();
    await page.getByRole("checkbox", { name: "Guaratuba", exact: true }).check();
    const marked = page.getByRole("list", { name: "Áreas marcadas" });
    await expect(marked.getByRole("listitem")).toHaveText(["Guaratuba (município inteiro)Tirar"]);
    await page.getByRole("button", { name: "Distritos · Guaratuba" }).click();
    await expect(districts.getByRole("checkbox", { name: "Pedra Branca do Araraquara" })).not.toBeChecked();
    await page.getByRole("button", { name: "Distritos · Guaratuba" }).click();
    // Salvar grava o que a prévia mostrou: sem prévia, não habilita.
    await expect(save).toBeDisabled();
    await page.getByRole("button", { name: "Ver prévia" }).click();
    const preview = page.getByRole("region", { name: "Prévia (nada foi salvo)" });
    await expect(save).toBeEnabled();

    // Sem decidir a equipe mista, o banco recusa (PT409): a tela avisa que a situação mudou e refaz a prévia sozinha.
    await save.click();
    await expect(page.getByRole("alert").filter({ hasText: "A situação das equipes mudou desde a prévia." })).toBeVisible();
    await expect(save).toBeEnabled();
    await expect(page.getByRole("list", { name: "Moram na área (inclui quem está em equipe)" })).toContainText(new RegExp(`Região de teste ${stamp}: [1-9]`));
    // Equipes de execuções anteriores também podem pedir decisão: ficam na primeira opção.
    for (const group of await preview.getByRole("radiogroup").all()) {
      if ((await group.getByRole("radio", { checked: true }).count()) === 0) await group.getByRole("radio").first().check();
    }
    const choice = preview.getByRole("radiogroup", { name: teamName });
    // Opções: o estado, a Origem (região ainda sem área: a equipe pode ficar nela) e a região de teste.
    await expect(choice.getByRole("radio")).toHaveCount(3);
    await expect(choice.getByRole("radio", { name: `Origem ${stamp}` })).toBeVisible();
    await choice.getByRole("radio", { name: `Região de teste ${stamp}` }).check();
    // A escolha refaz a prévia (com quem sai da equipe pela decisão); o Salvar volta quando ela chega.
    await expect(save).toBeEnabled();
    // A prévia diz quais equipes mudam, pelo nome, de onde e para onde (#536).
    await expect(preview.getByRole("list", { name: "Equipes que mudam de unidade" })).toContainText(
      `${teamName}: Origem ${stamp} → Região de teste ${stamp}`,
    );
    await capture(page, "regiao-areas-previa-desktop");
    await page.setViewportSize({ width: 390, height: 844 });
    await capture(page, "regiao-areas-previa-celular");
    // No celular, a decisão e o Salvar cabem na primeira dobra logo depois da prévia (#574).
    await preview.getByRole("heading", { name: "Prévia (nada foi salvo)" }).evaluate((el) => el.scrollIntoView({ block: "start" }));
    await capture(page, "regiao-areas-previa-celular-dobra", false);
    await expect(choice).toBeInViewport({ ratio: 1 });
    await expect(save).toBeInViewport({ ratio: 1 });
    await page.setViewportSize({ width: 1280, height: 900 });

    await save.click();
    await expect(page.getByRole("status").filter({ hasText: "Áreas salvas." })).toBeVisible();
    await expect(save).toBeDisabled();
    const coverage = await (await admin(`/rest/v1/unit_coverage?unit_id=eq.${region}&select=municipality_code,district_code`)).json();
    expect(coverage).toEqual([{ municipality_code: GUARATUBA, district_code: null }]);
    const [moved] = await (await admin(`/rest/v1/units?id=eq.${team}&select=parent_id`)).json();
    expect(moved.parent_id).toBe(region);
  });

  // O monitor e o regional voltam cada um à sua tela (#540, PRs 5 e 6), sem o atalho de regiões.
  for (const [tag, role, landing] of [
    ["monitor", { role: "monitor", unit: "br.sp" }, /\/coordenacao\/monitoria\/[0-9a-f-]+$/],
    ["regional", { role: "manager", unit: "br.sp.abc" }, /\/coordenacao\/regional\/[0-9a-f-]+$/],
  ] as const) {
    test(`o ${tag} não abre a tela de regiões`, async ({ browser }) => {
      const person = await activeMember(tag, role);
      const page = await openSession(browser, person.email);
      await page.goto(REGIONS);
      await expect(page).toHaveURL(landing);
      await expect(page.getByRole("main").getByRole("link", { name: /^Regiões/ })).toHaveCount(0);
    });
  }

  /** O que o teste do mapa deixa no banco: a região de teste e a moradora de Borá, desfeitos no fim mesmo com falha. */
  let mapLeftovers: { state: string; region: string } | null = null;

  test.afterAll(async () => {
    if (!mapLeftovers) return;
    const { state, region } = mapLeftovers;
    // Borá sem região, a moradora de volta ao estado e a região arquivada: o pincel de SP não acumula regiões de teste.
    await archiveTestUnit(region, state);
  });

  test("o mapa do estado pinta com o pincel e pela lista, mostra a prévia ao vivo, desfaz e salva", async ({ browser }) => {
    // Em SP, num município sem ninguém dos outros specs e numa região nova. As regiões semeadas não têm área ("não
    // desenhadas"), então gravar a divisão do estado não mexe nas equipes delas. Ao fim, Borá volta a ficar sem região.
    const BORA = 3507209;
    const state = await unitId("br.sp");
    const regionName = `Região do mapa ${Date.now()}`;
    const region = await newUnit("region", regionName, state);
    const manager = await activeMember("mapa", { role: "manager", unit: "br.sp" });
    const resident = await activeMember("bora", undefined, BORA);
    mapLeftovers = { state, region };
    const page = await openSession(browser, manager.email);
    await page.goto(`${REGIONS}?estado=${state}`);
    const map = page.getByTestId("state-map");
    const search = page.getByLabel("Buscar município ou distrito");
    // A seção da região na lista: cada município é um chip, e estar nela é estar na região.
    const inRegion = (tab: Page, name: string) => tab.getByRole("list", { name: regionName }).getByRole("button", { name, exact: true });
    const brush = (tab: Page) => tab.getByRole("group", { name: "Pincel" }).getByRole("button", { name: regionName, exact: true });
    const save = page.getByRole("button", { name: "Salvar a divisão" });

    // O desenho vem do servidor, com o código do IBGE em cada área; a capital por distrito fica escondida.
    await expect(map.locator(`[data-map="state"] [data-code="${BORA}"]`)).toHaveCount(1);
    await expect(map.locator(`[data-map="capital"] path`).first()).toBeHidden();
    await search.fill("Borá");
    await expect(page.getByText(/Áreas achadas: [1-9]/)).toBeVisible();
    await expect(inRegion(page, "Borá")).toHaveCount(0);
    await brush(page).click();
    // Borá tem uns 3 px no mapa: o clique vai direto à área, e o editor o recebe por delegação. A lista acompanha.
    await map.locator(`[data-code="${BORA}"]`).dispatchEvent("click");
    await expect(inRegion(page, "Borá")).toHaveAttribute("aria-pressed", "true");
    await expect(page.getByText(/Pessoas que mudam de unidade: [1-9]/)).toBeVisible();
    await expect(save).toBeEnabled();

    await page.getByRole("button", { name: "Desfazer mudanças" }).click();
    await expect(inRegion(page, "Borá")).toHaveCount(0);
    await expect(page.getByText("Nenhuma mudança desde a última gravação.")).toBeVisible();
    await expect(save).toBeDisabled();

    // O chip tem o mesmo gesto do mapa: pinta com o pincel.
    await page.getByRole("button", { name: "Borá", exact: true }).click();
    await expect(inRegion(page, "Borá")).toBeVisible();
    await expect(page.getByText(/Pessoas que mudam de unidade: [1-9]/)).toBeVisible();
    // A seção mostra só o total; o que muda aparece uma vez, no resumo da prévia (sem "+n na prévia" repetido).
    await expect(page.getByRole("button", { name: new RegExp(`^${regionName}`) }).getByText(/Pessoas: [1-9]/)).toBeVisible();
    await expect(page.getByText(/na prévia\)/)).toHaveCount(0);
    // Quem coordena aparece na seção (só o nome); a região de teste não tem ninguém. Ninguém volta ao estado: sem a linha.
    await expect(page.getByRole("button", { name: new RegExp(`^${regionName}`) }).getByText("Sem coordenação")).toBeVisible();
    await expect(page.getByText(/Voltam para a coordenação estadual/)).toHaveCount(0);
    await capture(page, "regioes-lista-desktop");
    await save.click();
    await expect(page.getByRole("status").filter({ hasText: "Divisão salva." })).toBeVisible();
    const [membership] = await (await admin(`/rest/v1/unit_members?profile_id=eq.${resident.id}&left_at=is.null&select=unit_id`)).json();
    expect(membership.unit_id).toBe(region);
    await page.reload();
    await search.fill("Borá");
    await expect(inRegion(page, "Borá")).toBeVisible();

    // A capital: os distritos abrem dentro do chip dela, e no mapa o clique nela abre a capital por distrito.
    await search.fill("São Paulo");
    await page.getByRole("button", { name: "Distritos · São Paulo" }).click();
    await expect(page.getByRole("list", { name: "Distritos · São Paulo" }).getByRole("button").first()).toBeVisible();
    await map.locator(`[data-map="state"] [data-code="3550308"]`).dispatchEvent("click");
    await expect(map.locator(`[data-map="capital"] path`).first()).toBeVisible();
    await page.getByRole("button", { name: "Voltar para os municípios" }).click();

    // Tocar de novo com a mesma região tira a área.
    await brush(page).click();
    await search.fill("Borá");
    await inRegion(page, "Borá").click();
    await expect(inRegion(page, "Borá")).toHaveCount(0);
    // A região já teve área (#564): quem mora em Borá volta para o estado, e a prévia diz quantos.
    await expect(page.getByText(/Voltam para a coordenação estadual: [1-9]/)).toBeVisible();
    await expect(save).toBeEnabled();
    await save.click();
    await expect(page.getByRole("status").filter({ hasText: "Divisão salva." })).toBeVisible();
    const covered = await (await admin(`/rest/v1/unit_coverage?unit_id=eq.${region}&select=municipality_code`)).json();
    expect(covered).toEqual([]);

    // Lote: escolher vários, em buscas diferentes, e mover de uma vez. Não é salvo: desfaz no fim.
    await page.getByRole("button", { name: "Selecionar vários" }).click();
    await page.getByRole("button", { name: "Borá", exact: true }).click();
    await search.fill("Adamantina");
    await page.getByRole("button", { name: "Adamantina", exact: true }).click();
    await expect(page.getByText("2 selecionados")).toBeVisible();
    // O lote usa o pincel atual (a região de teste): um seletor só.
    await page.getByRole("button", { name: `Aplicar: ${regionName}` }).click();
    await page.getByRole("button", { name: "Terminar seleção" }).click();
    await search.fill("");
    await expect(page.getByRole("list", { name: regionName }).getByRole("button")).toHaveCount(2);
    await expect(page.getByText(/Pessoas que mudam de unidade: \d/)).toBeVisible();
    await capture(page, "regioes-coordena-desktop");
    await expect(page.getByText(/Pessoas que mudam de unidade: \d/)).toBeVisible();
    await page.setViewportSize({ width: 390, height: 844 });
    await expect(page.getByRole("list", { name: regionName })).toBeVisible();
    await expect(map).toBeHidden();
    // No celular: o pincel é um select compacto acima da busca, e o resumo e o Salvar ficam à vista, fixos embaixo.
    await expect(page.getByRole("combobox", { name: "Colocando em:" })).toHaveValue(region);
    await expect(page.getByRole("group", { name: "Pincel" })).toBeHidden();
    await page.getByRole("button", { name: "Adamantina", exact: true }).scrollIntoViewIfNeeded();
    await expect(save).toBeInViewport();
    // Só a tela visível: é nela que o pincel (no alto) e o Salvar (embaixo) ficam fixos.
    await capture(page, "regioes-lista-celular", false);
    await page.getByRole("button", { name: "Mapa", exact: true }).click();
    await expect(page.getByRole("button", { name: "Mapa", exact: true })).toHaveAttribute("aria-pressed", "true");
    await expect(map).toBeVisible();
    await expect(page.getByRole("list", { name: regionName })).toBeHidden();
    await capture(page, "regioes-mapa-celular");
    await page.getByRole("button", { name: "Lista", exact: true }).click();
    await page.setViewportSize({ width: 1280, height: 900 });
    await page.getByRole("button", { name: "Desfazer mudanças" }).click();

    // Base velha: com a prévia pronta, outra aba dá Adamantina (sem moradores) à região e salva, pela busca com Enter.
    // O Salvar desta aba é recusado, nada é gravado e o mapa volta com a divisão atual (Borá sem região, Adamantina na
    // região). O afterAll apaga a área da região.
    const ADAMANTINA = 3500105;
    await search.fill("Borá");
    await page.getByRole("button", { name: "Borá", exact: true }).click();
    await expect(save).toBeEnabled();
    const other = await page.context().newPage();
    await other.goto(`${REGIONS}?estado=${state}`);
    await brush(other).click();
    await other.getByLabel("Buscar município ou distrito").fill("Adamantina");
    await other.getByLabel("Buscar município ou distrito").press("Enter");
    // Enter aplica e limpa a busca; de novo no mesmo município, não tira (só aplica o pincel).
    await expect(other.getByLabel("Buscar município ou distrito")).toHaveValue("");
    await other.getByLabel("Buscar município ou distrito").fill("Adamantina");
    await other.getByLabel("Buscar município ou distrito").press("Enter");
    await other.getByLabel("Buscar município ou distrito").fill("Adamantina");
    await expect(inRegion(other, "Adamantina")).toBeVisible();
    await other.getByRole("button", { name: "Salvar a divisão" }).click();
    await expect(other.getByRole("status").filter({ hasText: "Divisão salva." })).toBeVisible();
    await other.close();
    await save.click();
    await expect(page.getByRole("alert").filter({ hasText: "mudou as áreas deste estado enquanto você editava" })).toBeVisible();
    await expect(inRegion(page, "Borá")).toHaveCount(0);
    await search.fill("Adamantina");
    await expect(inRegion(page, "Adamantina")).toBeVisible();
    const after = await (await admin(`/rest/v1/unit_coverage?unit_id=eq.${region}&select=municipality_code`)).json();
    expect(after).toEqual([{ municipality_code: ADAMANTINA }]);
  });
});

/** Captura anexada ao relatório do Playwright (as telas vão no PR, #541). */
async function capture(page: Page, name: string, fullPage = true): Promise<void> {
  const path = test.info().outputPath(`${name}.png`);
  await page.screenshot({ path, fullPage });
  await test.info().attach(name, { path, contentType: "image/png" });
}
