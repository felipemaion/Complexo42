import { renderToStaticMarkup } from "react-dom/server";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { instance } from "@config/instance";

const readOpenWork = vi.fn();
vi.mock("@/server/auth/session", () => ({ requireUserClient: async () => ({ user: { id: "eu" } }) }));
vi.mock("@/modules/houses", () => ({ sessionHouseClient: async () => ({}) }));
vi.mock("@/modules/activities", () => ({ readMyActivities: async () => [], singleList: (tasks: object[]) => tasks.map((item) => ({ kind: "task", item })) }));
vi.mock("@/modules/teams", () => ({ readManagedTeams: async () => ({ parents: [], teams: [{ id: "coordenada", name: "Equipe Coordenada", parentName: null }] }) }));
vi.mock("@/modules/team-work", async (original) => ({
  ...(await original<typeof import("@/modules/team-work")>()),
  readMyTasks: async () => [{ id: "t1", title: "Levar os sacos", status: "todo", assigneeId: "eu", assignedBy: null, dueOn: "2027-01-10", teamId: "minha", missionTitle: "Feira", missionDueOn: "2027-01-10" }],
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
});
