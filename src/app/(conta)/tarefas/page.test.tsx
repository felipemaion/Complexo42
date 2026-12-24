import { renderToStaticMarkup } from "react-dom/server";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { instance } from "@config/instance";

const readOpenWork = vi.fn();
const readMyActivities = vi.fn();
const readMyTasks = vi.fn();
const myTasks = [
  { id: "t1", title: "Levar os sacos", status: "todo", assigneeId: "eu", assignedBy: null, dueOn: "2027-01-10", teamId: "minha", missionTitle: "Feira", missionDueOn: "2027-01-10", openItems: 0 },
  { id: "t2", title: "Reservar a sala", status: "approved", assigneeId: "eu", assignedBy: null, dueOn: "2027-01-02", teamId: "minha", missionTitle: "Feira", missionDueOn: "2027-01-10", openItems: 0 },
];
vi.mock("@/server/auth/session", () => ({ requireUserClient: async () => ({ user: { id: "eu" } }) }));
vi.mock("@/modules/houses", () => ({ sessionHouseClient: async () => ({}) }));
vi.mock("@/modules/activities", () => ({ readMyActivities: () => readMyActivities(), activityDueState: () => "open", singleList: (tasks: object[]) => tasks.map((item) => ({ kind: "task", item })) }));
vi.mock("@/modules/teams", () => ({ readManagedTeams: async () => ({ parents: [], teams: [{ id: "coordenada", name: "Equipe Coordenada", parentName: null }] }) }));
vi.mock("@/modules/team-work", async (original) => ({
  ...(await original<typeof import("@/modules/team-work")>()),
  readMyTasks: () => readMyTasks(),
  readMyTeams: async () => [{ id: "minha", name: "Equipe Minha", isLead: false }],
  readOpenWork: (...args: unknown[]) => readOpenWork(...args),
}));
vi.mock("./actions", () => ({ workAction: async () => {} }));
vi.mock("./activity-parts", () => ({ ActivityCard: () => null, ActivityOutcome: () => null, readMyLinks: async () => new Map() }));
const { default: MyTasksPage } = await import("./page");

const render = async (query: Record<string, string> = {}) => renderToStaticMarkup(await MyTasksPage({ searchParams: Promise.resolve(query) }));

describe("aba Tarefas (#673)", () => {
  beforeEach(() => {
    readOpenWork.mockReset().mockResolvedValue({ missions: [], tasks: [] });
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
});
