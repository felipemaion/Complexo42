// #639: a guarda vem antes das leituras caras. Um membro sem papel recebe 404 sem que `managed_activities` ou
// `activity_queue` rodem (com volume, levam minutos no banco).
import { beforeEach, describe, expect, it, vi } from "vitest";

const reads = vi.hoisted(() => ({ targets: vi.fn(), managed: vi.fn(), queue: vi.fn(), people: vi.fn() }));

vi.mock("server-only", () => ({}));
vi.mock("next/navigation", () => ({
  notFound: () => {
    throw new Error("404");
  },
}));
vi.mock("@/modules/activities", () => ({
  activityDescriptionMaxLength: 500,
  activityTitleMaxLength: 120,
  activityRefusalReasons: [],
  activitySteps: () => [],
  isNationalPending: () => false,
  readActivityTargets: reads.targets,
  readManagedActivities: reads.managed,
  readActivityQueue: reads.queue,
  readHousePeople: reads.people,
}));
vi.mock("@/modules/houses", () => ({ sessionHouseClient: async () => ({}) }));
vi.mock("@/server/auth/session", () => ({ requireUserClient: async () => ({ user: { id: "u" }, client: {} }) }));
vi.mock("@/server/crypto", async (original) => ({ ...(await original<object>()), decryptField: async () => "" }));
vi.mock("../../tarefas/activity-actions", () => ({ activityAction: async () => undefined }));

const { default: ListPage } = await import("./page");
const { default: DetailPage } = await import("./[id]/page");

const list = () => ListPage({ searchParams: Promise.resolve({}) });
const detail = () => DetailPage({ params: Promise.resolve({ id: "00000000-0000-4000-8000-000000000001" }), searchParams: Promise.resolve({}) });
const target = { unitId: "00000000-0000-4000-8000-000000000002", unitName: "Nacional", house: null, origin: "national" };

describe.each([
  ["lista", list],
  ["detalhe", detail],
])("guarda da %s de atividades", (_, page) => {
  beforeEach(() => {
    vi.clearAllMocks();
    reads.managed.mockResolvedValue([]);
    reads.queue.mockResolvedValue([]);
  });

  it("membro sem papel: 404 sem rodar as leituras caras", async () => {
    reads.targets.mockResolvedValue([]);
    await expect(page()).rejects.toThrow("404");
    expect(reads.managed).not.toHaveBeenCalled();
    expect(reads.queue).not.toHaveBeenCalled();
  });

  it("sem conseguir conferir quem é: avisa a falha e também não roda", async () => {
    reads.targets.mockResolvedValue(null);
    await expect(page()).resolves.toBeTruthy();
    expect(reads.managed).not.toHaveBeenCalled();
    expect(reads.queue).not.toHaveBeenCalled();
  });

  it("quem publica: lê", async () => {
    reads.targets.mockResolvedValue([target]);
    await page().catch(() => undefined);
    expect(reads.managed).toHaveBeenCalledTimes(1);
  });
});
