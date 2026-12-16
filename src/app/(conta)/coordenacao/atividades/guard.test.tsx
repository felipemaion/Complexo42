// #639: a guarda vem antes das leituras caras. Um membro sem papel recebe 404 sem que `managed_activities` ou
// `activity_queue` rodem (com volume, levam minutos no banco).
import { renderToStaticMarkup } from "react-dom/server";
import { beforeEach, describe, expect, it, vi } from "vitest";

const reads = vi.hoisted(() => ({ staff: vi.fn(), targets: vi.fn(), managed: vi.fn(), queue: vi.fn(), people: vi.fn() }));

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
  readActivityBadges: async () => [],
  readActivityStaff: reads.staff,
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
  ["lista", list, false],
  ["detalhe", detail, true],
])("guarda da %s de atividades", (_, page, readsQueue) => {
  beforeEach(() => {
    vi.clearAllMocks();
    reads.targets.mockResolvedValue([target]);
    reads.managed.mockResolvedValue([]);
    reads.queue.mockResolvedValue([]);
  });

  it("membro sem papel: 404 sem rodar as leituras caras", async () => {
    reads.staff.mockResolvedValue(false);
    await expect(page()).rejects.toThrow("404");
    expect(reads.managed).not.toHaveBeenCalled();
    expect(reads.queue).not.toHaveBeenCalled();
  });

  it("sem conseguir conferir quem é: avisa a falha e também não roda", async () => {
    reads.staff.mockResolvedValue(null);
    await expect(page()).resolves.toBeTruthy();
    expect(reads.managed).not.toHaveBeenCalled();
    expect(reads.queue).not.toHaveBeenCalled();
  });

  // Coordenador de casa de unidade arquivada: não tem onde publicar, mas aprova.
  it.each([["quem publica", [target]], ["quem só aprova", []]])("%s: lê a lista e, no detalhe, a fila", async (_who, targets) => {
    reads.staff.mockResolvedValue(true);
    reads.targets.mockResolvedValue(targets);
    await page().catch(() => undefined);
    expect(reads.managed).toHaveBeenCalledTimes(1);
    expect(reads.queue).toHaveBeenCalledTimes(readsQueue ? 1 : 0);
  });
});

describe("lista para quem não tem onde publicar", () => {
  it("mostra a página sem o formulário de publicar", async () => {
    reads.staff.mockResolvedValue(true);
    reads.managed.mockResolvedValue([]);
    reads.targets.mockResolvedValue([target]);
    expect(renderToStaticMarkup(await list())).toContain("new-activity");
    reads.targets.mockResolvedValue([]);
    const html = renderToStaticMarkup(await list());
    expect(html).toContain("<h1");
    expect(html).not.toContain("new-activity");
  });
});
