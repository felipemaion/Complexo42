import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { instance } from "@config/instance";

const readOpenWork = vi.fn();
const readMyActivities = vi.fn();
const readMyTasks = vi.fn();
const readMissionTasks = vi.fn();
const readRunTasks = vi.fn();
const readScheduleTasks = vi.fn();
const readTaskDetail = vi.fn();
const readTeamWork = vi.fn();
let managedTeams = [{ id: "coordenada", name: "Equipe Coordenada", parentName: null }];
const FEIRA = "00000000-0000-4000-8000-000000000001";
const RIFA = "00000000-0000-4000-8000-000000000002";
const myTasks = [
  { id: "t1", title: "Levar os sacos", status: "todo", assigneeId: "eu", assignedBy: null, dueOn: "2027-01-10", teamId: "minha", missionId: FEIRA, missionTitle: "Feira", missionDueOn: "2027-01-10", openItems: 0, waitingOn: [] as string[] },
  { id: "t2", title: "Reservar a sala", status: "approved", assigneeId: "eu", assignedBy: null, dueOn: "2027-01-02", teamId: "minha", missionId: FEIRA, missionTitle: "Feira", missionDueOn: "2027-01-10", openItems: 0, waitingOn: [] as string[] },
];
vi.mock("@/server/auth/session", () => ({ requireUserClient: async () => ({ user: { id: "eu" } }) }));
vi.mock("@/modules/houses", () => ({ sessionHouseClient: async () => ({}) }));
vi.mock("@/modules/activities", () => ({ readMyActivities: () => readMyActivities(), activityDueState: () => "open", singleList: (tasks: object[]) => tasks.map((item) => ({ kind: "task", item })) }));
vi.mock("@/modules/teams", () => ({ isUuid: (value: unknown) => typeof value === "string" && value.length === 36, readManagedTeams: async () => ({ parents: [], teams: managedTeams }) }));
vi.mock("@/modules/team-work", async (original) => ({
  ...(await original<typeof import("@/modules/team-work")>()),
  readMyTasks: () => readMyTasks(),
  readMyTeams: async () => [{ id: "minha", name: "Equipe Minha", isLead: false }],
  readMissionTasks: () => readMissionTasks(),
  readRunTasks: () => readRunTasks(),
  readScheduleTasks: (...args: unknown[]) => readScheduleTasks(...args),
  readTaskDetail: (...args: unknown[]) => readTaskDetail(...args),
  readTeamWork: (...args: unknown[]) => readTeamWork(...args),
  readTeamNames: async () => new Map([["beto", "Beto Exemplo"]]),
  readOpenWork: (...args: unknown[]) => readOpenWork(...args),
}));
vi.mock("./actions", () => ({ workAction: async () => {}, keptWorkAction: async () => ({ error: "failed" }) }));
vi.mock("./activity-parts", () => ({ ActivityCard: () => null, ActivityOutcome: () => null, readMyLinks: async () => new Map() }));
const { default: MyTasksPage } = await import("./page");

const render = async (query: Record<string, string> = {}) => renderToStaticMarkup(await MyTasksPage({ searchParams: Promise.resolve(query) }));

describe("aba Tarefas (#673)", () => {
  beforeEach(() => {
    readOpenWork.mockReset().mockResolvedValue({ missions: [], tasks: [] });
    readMissionTasks.mockReset().mockResolvedValue([{ missionId: FEIRA, status: "approved", dueOn: "2027-01-02" }, { missionId: FEIRA, status: "todo", dueOn: "2027-01-10" }]);
    readRunTasks.mockReset().mockResolvedValue([]);
    readScheduleTasks.mockReset().mockResolvedValue([]);
    readMyActivities.mockReset().mockResolvedValue([]);
    readMyTasks.mockReset().mockResolvedValue(myTasks);
  });

  it("consulta só as equipes que a pessoa coordena ou de que é membro", async () => {
    await render();
    expect(readOpenWork.mock.calls[0]![1]).toEqual(["coordenada", "minha"]);
  });

  it("falha na leitura da coordenação não derruba Minhas", async () => {
    readOpenWork.mockResolvedValue(null);
    const html = await render();
    expect(html).toContain("Levar os sacos");
    expect(html).toContain(instance.teamWork.errors.failed);
    expect(html).not.toContain(instance.teamWork.forMeNoMission);
  });

  it("na aba de coordenação, a falha avisa em vez de mostrar contagem zerada", async () => {
    readOpenWork.mockResolvedValue(null);
    const html = await render({ aba: "coordeno" });
    expect(html).toContain(instance.teamWork.errors.failed);
    expect(html).not.toContain("run-team");
  });

  it("marca em texto a tarefa vencida (A1)", async () => {
    vi.useFakeTimers({ now: new Date("2027-01-11T12:00:00Z") });
    expect(await render()).toContain(instance.teamWork.overdue);
    vi.setSystemTime(new Date("2027-01-10T12:00:00Z"));
    expect(await render()).not.toContain(instance.teamWork.overdue);
    vi.useRealTimers();
  });

  it("agrupa por prazo, com a próxima ação em destaque, e recolhe as concluídas", async () => {
    vi.useFakeTimers({ now: new Date("2027-01-10T12:00:00Z") });
    const html = await render();
    vi.useRealTimers();
    const today = html.indexOf("Hoje (1)");
    const finished = html.indexOf("Concluídas e encerradas (1)");
    expect(today).toBeGreaterThan(-1);
    expect(html.indexOf("Levar os sacos")).toBeGreaterThan(today);
    expect(finished).toBeGreaterThan(html.indexOf("Levar os sacos"));
    expect(html.indexOf("Reservar a sala")).toBeGreaterThan(finished);
    expect(html).toMatch(/<details[^>]*data-testid="band-finished"/);
    expect(html).not.toMatch(/<details[^>]*open=""[^>]*data-testid="band-finished"/);
    expect(html).toMatch(/<button[^>]*bg-primary[^>]*>/);
  });

  it("tarefa que espera outra diz o que espera no lugar de Iniciar (#845)", async () => {
    const start = new RegExp(`<button[^>]*>${instance.teamWork.start}<`);
    expect(await render()).toMatch(start);
    readMyTasks.mockResolvedValue([{ ...myTasks[0], waitingOn: ["Reservar o espaço"] }]);
    const html = await render();
    expect(html).not.toMatch(start);
    expect(html).toContain("Espera: Reservar o espaço");
    expect(html).toContain(instance.teamWork.refuseTitle);
  });

  it("só com concluídas, diz que não há tarefas agora; com falha nas atividades, avisa e não diz", async () => {
    const empty = instance.teamWork.mineEmpty;
    readMyTasks.mockResolvedValue([myTasks[1]]);
    expect(await render()).toContain(empty);
    readMyActivities.mockResolvedValue(null);
    for (const tasks of [[myTasks[1]], []]) {
      readMyTasks.mockResolvedValue(tasks);
      const html = await render();
      expect(html).toContain(instance.activities.errors.load);
      expect(html).not.toContain(empty);
    }
  });

  describe("missões ao lado da agenda (#719)", () => {
    const missions = [
      { id: FEIRA, title: "Feira", teamId: "minha", dueOn: "2027-01-10" },
      { id: RIFA, title: "Rifa", teamId: "minha", dueOn: "2027-01-20" },
      { id: "00000000-0000-4000-8000-000000000003", title: "Só coordeno", teamId: "coordenada", dueOn: "2027-01-20" },
    ];
    beforeEach(() => readOpenWork.mockResolvedValue({ missions, tasks: [] }));

    it("mostra o andamento e leva ao cronograma; a missão de equipe que só coordeno não entra", async () => {
      const html = await render();
      expect(html).toContain("1 de 2 tarefas aprovadas");
      expect(html).toContain(`href="/tarefas/equipes/minha/missoes/${FEIRA}/cronograma"`);
      expect(html).toContain(`href="/tarefas?missao=${FEIRA}"`);
      expect(html).not.toContain("Só coordeno");
    });

    it("filtra a agenda pela missão, e a ação volta com o filtro", async () => {
      const on = await render({ missao: FEIRA });
      expect(on).toContain("Levar os sacos");
      expect(on).toContain(`name="filtro_missao" value="${FEIRA}"`);
      const other = await render({ missao: RIFA });
      expect(other).not.toContain("Levar os sacos");
      expect(other).toContain(instance.teamWork.missionPanel.empty);
    });

    it("a missão escolhida vem primeiro, e a que não tem tarefa diz isso", async () => {
      const position = (html: string, id: string) => html.indexOf(`/missoes/${id}/cronograma`);
      const all = await render();
      expect(position(all, FEIRA)).toBeLessThan(position(all, RIFA));
      expect(all).toContain(instance.teamWork.summaryEmpty);
      expect(all).not.toContain("0 de 0");
      const on = await render({ missao: RIFA });
      expect(position(on, RIFA)).toBeLessThan(position(on, FEIRA));
    });

    it("missão desconhecida na URL não filtra nada", async () => {
      const html = await render({ missao: "qualquer" });
      expect(html).toContain("Levar os sacos");
      expect(html).not.toContain("filtro_missao");
    });

    it("sem o andamento, a missão continua na lista, sem contagem", async () => {
      readMissionTasks.mockResolvedValue(null);
      const html = await render();
      expect(html).toContain(`/missoes/${FEIRA}/cronograma`);
      expect(html).not.toContain("mission-summary");
      expect(html).toContain(instance.teamWork.missionPanel.noProgress);
    });
  });

  describe("Coordeno em agenda (#719)", () => {
    const task = (id: string, over: object = {}) => ({ id, title: `Tarefa ${id}`, teamId: "coordenada", missionId: FEIRA, status: "todo", assigneeId: "beto", dueOn: "2027-01-10", ...over });
    beforeEach(() => readOpenWork.mockResolvedValue({ missions: [{ id: FEIRA, title: "Feira", teamId: "coordenada", dueOn: "2027-01-10" }], tasks: [] }));

    it("mostra o que espera aprovação com Aprovar e Devolver, que voltam para a aba", async () => {
      readRunTasks.mockResolvedValue([task("a"), task("b", { status: "delivered" })]);
      const html = await render({ aba: "coordeno" });
      expect(html).toContain("Para aprovar (1)");
      expect(html.indexOf("Tarefa b")).toBeLessThan(html.indexOf("Tarefa a"));
      expect(html).toContain("Beto Exemplo");
      expect(html).toContain("Aprovar: Tarefa b");
      expect(html).toContain("Devolver: Tarefa b");
      expect(html).not.toContain("Aprovar: Tarefa a");
      expect(html).toContain('name="vista" value="coordeno"');
    });

    it("com mais tarefas do que cabem, diz quantas mostra no fim da lista e traz mais sem perder o filtro (#847)", async () => {
      readRunTasks.mockResolvedValue(Array.from({ length: 21 }, (_, i) => task(String(i), { assigneeId: null })));
      const html = await render({ aba: "coordeno", so: "sem-responsavel" });
      expect(html.indexOf("Mostrando 20 de 21 tarefas.")).toBeGreaterThan(html.lastIndexOf('data-testid="run-task"'));
      expect(html).toMatch(/href="\/tarefas\?aba=coordeno&amp;so=[a-z-]+&amp;ver=40#tarefa-[^"]+"[^>]*>Ver mais tarefas/);
      const all = await render({ aba: "coordeno", ver: "40" });
      expect(all.split('data-testid="run-task"')).toHaveLength(22);
      expect(all).not.toContain("Ver mais tarefas");
    });

    it("com muitas equipes, mostra dez e o caminho para a lista inteira", async () => {
      const before = managedTeams;
      expect(await render({ aba: "coordeno" })).not.toContain("all-teams");
      managedTeams = Array.from({ length: 12 }, (_, i) => ({ id: `e${i}`, name: `Equipe ${i}`, parentName: null }));
      const html = await render({ aba: "coordeno" });
      managedTeams = before;
      expect(html.split('data-testid="run-team"')).toHaveLength(11);
      expect(html).toContain("Ver todas as equipes (12)");
    });

    it("falha na leitura avisa, e não diz que está vazio", async () => {
      readRunTasks.mockResolvedValue(null);
      const html = await render({ aba: "coordeno" });
      expect(html).toContain(instance.teamWork.errors.failed);
      expect(html).not.toContain(instance.teamWork.runAgenda.empty);
      expect(html).toContain("run-team");
    });
  });

  describe("Cronograma de todas as missões (#719)", () => {
    const missions = [
      { id: FEIRA, title: "Feira", teamId: "minha", dueOn: "2027-01-10" },
      { id: RIFA, title: "Rifa", teamId: "coordenada", dueOn: "2027-01-20" },
    ];
    const task = (id: string, over: object = {}) => ({ id, title: `Tarefa ${id}`, missionId: FEIRA, status: "todo", assigneeId: "beto", dueOn: "2027-01-08", startsOn: null, createdOn: "2027-01-02", dependsOn: [], requiresApproval: false, ...over });
    beforeEach(() => {
      vi.useFakeTimers({ now: new Date("2027-01-05T12:00:00Z") });
      readOpenWork.mockResolvedValue({ missions, tasks: [] });
    });
    afterEach(() => vi.useRealTimers());

    it("junta as missões das equipes da pessoa e das que ela coordena; só a primeira vem aberta", async () => {
      readScheduleTasks.mockResolvedValue([task("a", { status: "approved", dueOn: "2027-01-06" }), task("b"), task("c", { dueOn: "2027-01-09", dependsOn: ["b"] })]);
      const html = await render({ aba: "cronograma" });
      expect(readScheduleTasks.mock.calls[0]![1]).toEqual([FEIRA, RIFA]);
      expect(html.split('data-testid="plan-mission"')).toHaveLength(3);
      expect(html.split('<details open=""')).toHaveLength(2);
      expect(html).toContain("1 de 3 tarefas aprovadas");
      expect(html).toContain("Só começa depois de: Tarefa b");
      expect(html).toContain("Beto Exemplo");
      expect(html).toContain(instance.teamWork.scheduleEmpty);
      expect(html).toContain(`href="/tarefas/equipes/coordenada/missoes/${RIFA}/cronograma"`);
    });

    it("a aba aparece para quem tem missão aberta; sem missão, o endereço abre Minhas", async () => {
      expect(await render()).toContain('href="/tarefas?aba=cronograma"');
      readOpenWork.mockResolvedValue({ missions: [], tasks: [] });
      const html = await render({ aba: "cronograma" });
      expect(html).not.toContain("missions-schedule");
      expect(html).not.toContain('href="/tarefas?aba=cronograma"');
      expect(html).toContain("Levar os sacos");
    });

    it("com mais missões do que cabem, lê só as mostradas e diz quantas são", async () => {
      readOpenWork.mockResolvedValue({ missions: Array.from({ length: 21 }, (_, i) => ({ id: `m${i}`, title: `Missão ${i}`, teamId: "minha", dueOn: "2027-01-10" })), tasks: [] });
      const html = await render({ aba: "cronograma" });
      expect(html).toContain("Mostrando 20 de 21 missões com prazo desta semana em diante.");
      expect(html).toContain('href="/tarefas?aba=cronograma&amp;ver=40#missao-');
      expect(html).not.toContain("late-missions");
      expect(readScheduleTasks.mock.calls[0]![1]).toHaveLength(20);
      expect(await render({ aba: "cronograma", ver: "40" })).not.toContain("more-missions");
      expect(readScheduleTasks.mock.calls[1]![1]).toHaveLength(21);
    });

    it("as de antes desta semana não tomam o lugar das atuais: avisa quantas são e mostra com um toque (#836)", async () => {
      const old = Array.from({ length: 22 }, (_, i) => ({ id: `v${i}`, title: `Antiga ${i}`, teamId: "minha", dueOn: "2026-12-01" }));
      readOpenWork.mockResolvedValue({ missions: [...old, ...missions], tasks: [] });
      const html = await render({ aba: "cronograma" });
      expect(readScheduleTasks.mock.calls[0]![1]).toEqual([FEIRA, RIFA]);
      expect(html).toContain("22 missões com prazo antes desta semana ainda estão abertas.");
      expect(html).toContain("antigas=20#missao-");
      const opened = await render({ aba: "cronograma", antigas: "20" });
      expect(opened).toContain("Mostrando 20 de 22 missões com prazo antes desta semana.");
      expect(opened).toContain(instance.teamWork.missionsSchedule.hideLate);
      expect(opened).toContain("antigas=40#missao-");
    });

    it("falha na leitura avisa em vez de mostrar missões vazias", async () => {
      readScheduleTasks.mockResolvedValue(null);
      const html = await render({ aba: "cronograma" });
      expect(html).toContain(instance.teamWork.errors.failed);
      expect(html).not.toContain("missions-schedule");
    });
  });

  describe("contadores que filtram (#719)", () => {
    beforeEach(() => void vi.useFakeTimers({ now: new Date("2027-01-10T12:00:00Z") }));
    afterEach(() => vi.useRealTimers());

    it("em Minhas, conta por prazo e mostra só as do contador; a ação volta com ele", async () => {
      readMyTasks.mockResolvedValue([...myTasks, { ...myTasks[0], id: "t3", title: "Comprar tinta", dueOn: "2027-01-05" }]);
      const all = await render();
      expect(all).not.toContain("so=aprovar");
      expect(all).toContain('href="/tarefas?so=atrasadas"');
      expect(all).toContain('href="/tarefas?so=hoje"');
      const late = await render({ so: "atrasadas" });
      expect(late).toContain("Comprar tinta");
      expect(late).not.toContain("Levar os sacos");
      expect(late).toContain('name="filtro_so" value="atrasadas"');
      expect(late).toContain(instance.teamWork.counters.all);
    });

    it("com o filtro vazio, diz isso e oferece mostrar todas; valor desconhecido não filtra", async () => {
      expect(await render()).not.toContain("so=atrasadas");
      const empty = await render({ so: "atrasadas" });
      expect(empty).toContain(instance.teamWork.counters.empty);
      expect(empty).toContain('href="/tarefas"');
      expect(await render({ so: "aprovar" })).toContain("Levar os sacos");
    });

    it("em Coordeno, também para aprovar e sem responsável, e o endereço guarda a aba", async () => {
      readOpenWork.mockResolvedValue({ missions: [{ id: FEIRA, title: "Feira", teamId: "coordenada", dueOn: "2027-01-10" }], tasks: [] });
      const task = (id: string, over: object = {}) => ({ id, title: `Tarefa ${id}`, teamId: "coordenada", missionId: FEIRA, status: "todo", assigneeId: "beto", dueOn: "2027-01-12", ...over });
      readRunTasks.mockResolvedValue([task("a", { status: "delivered" }), task("b", { assigneeId: null }), task("c")]);
      const html = await render({ aba: "coordeno", so: "sem-responsavel" });
      expect(html).toContain("Tarefa b");
      expect(html).not.toContain("Tarefa a");
      expect(html).not.toContain("Tarefa c");
      expect(html).toContain('href="/tarefas?aba=coordeno&amp;so=aprovar"');
    });
  });

  describe("painel da tarefa (#719)", () => {
    const TASK = "00000000-0000-4000-8000-0000000000aa";
    const detail = (over: object = {}, canRun = false) => {
      const task = { id: TASK, title: "Levar os sacos", description: "Dez sacos.", status: "todo", missionId: FEIRA, assigneeId: "eu", assignedBy: "ana", createdBy: "ana", dueOn: "2027-01-10", startsOn: null, createdOn: "2027-01-01", dependsOn: [], requiresApproval: false, points: 10, items: [{ id: "i1", title: "Comprar", done: false }], ...over };
      const mission = { id: FEIRA, title: "Feira", description: null, ownerId: null, dueOn: "2027-01-20", status: "open", tasks: [task], proposals: [] };
      return { task, mission, team: { id: "minha", name: "Equipe Minha", canRun, people: [{ id: "eu", name: "Eu Exemplo", isLead: false, isMember: true }, { id: "beto", name: "Beto Exemplo", isLead: false, isMember: true }], missions: [mission] } };
    };
    beforeEach(() => readTaskDetail.mockReset().mockResolvedValue(detail()));

    it("o cartão abre o painel sem perder o filtro, e sem tarefa na URL nada é lido", async () => {
      readMyTasks.mockResolvedValue([{ ...myTasks[0], id: TASK, dueOn: "2020-01-01" }]);
      expect(await render({ so: "atrasadas" })).toContain(`href="/tarefas?so=atrasadas&amp;tarefa=${TASK}"`);
      expect(readTaskDetail).not.toHaveBeenCalled();
    });

    it("mostra situação, responsável, missão e subitens; a ação volta com a tarefa aberta e o fechar leva ao cartão", async () => {
      const html = await render({ tarefa: TASK });
      for (const part of ["task-panel", "Dez sacos.", "Eu Exemplo", "Equipe Minha", "0 de 1", `name="filtro_tarefa" value="${TASK}"`, `href="/tarefas#tarefa-${TASK}"`]) expect(html).toContain(part);
      // O membro não ajusta a tarefa que outra pessoa lhe deu.
      expect(html).not.toContain(instance.teamWork.changeDue);
    });

    it("quem conduz a equipe troca responsável e prazo no painel, dentro de Coordeno", async () => {
      readTaskDetail.mockResolvedValue(detail({ assigneeId: "beto" }, true));
      const html = await render({ aba: "coordeno", tarefa: TASK });
      expect(html).toContain(instance.teamWork.reassign);
      expect(html).toContain(instance.teamWork.changeDue);
      expect(html).toContain('name="vista" value="coordeno"');
      // O painel fica no lugar das equipes.
      expect(html).not.toContain("run-teams");
    });

    it("em Coordeno, se as missões não carregam, o título, as abas e a volta continuam no celular", async () => {
      readOpenWork.mockResolvedValue(null);
      const html = await render({ aba: "coordeno", tarefa: TASK });
      expect(html).toContain(instance.teamWork.errors.failed);
      expect(html).not.toContain("max-lg:hidden");
    });

    it("tarefa que a pessoa não vê avisa, e valor inválido na URL é ignorado", async () => {
      readTaskDetail.mockResolvedValue(null);
      expect(await render({ tarefa: TASK })).toContain(instance.teamWork.taskPanel.missing);
      expect(await render({ tarefa: "qualquer" })).not.toContain("task-panel");
    });
  });

  describe("nova tarefa em Coordeno (#719)", () => {
    const HORTA = "00000000-0000-4000-8000-0000000000b2";
    const feira = { id: FEIRA, title: "Feira", teamId: "coordenada", dueOn: "2027-01-10" };
    const person = (id: string, name: string, isMember = true) => ({ id, name, isLead: false, isMember });
    beforeEach(() => {
      readOpenWork.mockResolvedValue({ missions: [feira, { ...feira, id: HORTA, title: "Horta" }], tasks: [] });
      readTeamWork.mockReset().mockResolvedValue({ id: "coordenada", name: "Equipe", canRun: true, people: [person("beto", "Beto Exemplo"), person("ana", "Ana Exemplo", false)], missions: [] });
    });

    it("o título da tela tem o id que recebe o foco ao fechar o painel", async () => {
      expect(await render()).toContain('id="tarefas-titulo"');
    });

    it("o botão fica em Coordeno, e não em Minhas", async () => {
      expect(await render({ aba: "coordeno" })).toContain('href="/tarefas?aba=coordeno&amp;nova=1"');
      expect(await render()).not.toContain("nova=1");
      // Em Minhas, o endereço digitado não abre o formulário.
      expect(await render({ nova: "1" })).not.toContain("new-task-panel");
    });

    it("primeiro a missão, sem ler a equipe; depois o formulário com os membros dela e os pontos", async () => {
      const first = await render({ aba: "coordeno", nova: "1" });
      expect(first).toContain('name="nova"');
      expect(first).toContain("Horta");
      expect(readTeamWork).not.toHaveBeenCalled();
      const form = await render({ aba: "coordeno", nova: HORTA });
      for (const part of [`name="alvo" value="${HORTA}"`, "Beto Exemplo", 'name="pontos"', instance.teamWork.newTaskPanel.change]) expect(form).toContain(part);
      // Quem não é membro não pode ser responsável.
      expect(form).not.toContain("Ana Exemplo");
    });

    it("com uma missão só, vai direto ao formulário; sem nenhuma, explica", async () => {
      readOpenWork.mockResolvedValue({ missions: [feira], tasks: [] });
      const html = await render({ aba: "coordeno", nova: "1" });
      expect(html).toContain(`name="alvo" value="${FEIRA}"`);
      expect(html).not.toContain(instance.teamWork.newTaskPanel.change);
      readOpenWork.mockResolvedValue({ missions: [], tasks: [] });
      expect(await render({ aba: "coordeno", nova: "1" })).toContain(instance.teamWork.newTaskPanel.noMission);
    });

    it("missão de equipe que a pessoa não conduz não é oferecida nem aceita", async () => {
      const other = "00000000-0000-4000-8000-0000000000b3";
      readOpenWork.mockResolvedValue({ missions: [feira, { ...feira, id: HORTA, title: "Horta" }, { ...feira, id: other, title: "Alheia", teamId: "minha" }], tasks: [] });
      const html = await render({ aba: "coordeno", nova: other });
      expect(html).not.toContain("Alheia");
      expect(readTeamWork).not.toHaveBeenCalled();
    });
  });
});
