import { describe, expect, it } from "vitest";
import { filterQuery, filterEntries, filterValues, missionSummary, parseMissionFilter } from "./mission-view";
import { scheduleTasks, type PlannedTask } from "./schedule";

const p1 = "11111111-1111-4111-8111-111111111111";
const p2 = "22222222-2222-4222-8222-222222222222";
type T = PlannedTask & { assigneeId: string | null };
const t = (id: string, over: Partial<T> = {}): T => ({
  id, title: id, status: "todo", dueOn: "2026-12-20", startsOn: null, createdOn: "2026-12-01", dependsOn: [], requiresApproval: false, assigneeId: p1, ...over,
});
const today = "2026-12-16";
const entries = scheduleTasks(
  [
    t("atrasada", { dueOn: "2026-12-10" }),
    t("espera", { dependsOn: ["atrasada"], assigneeId: p2 }),
    t("sem", { assigneeId: null }),
    t("feita", { status: "approved", dueOn: "2026-12-05" }),
    t("entregue", { status: "delivered", assigneeId: p2 }),
  ],
  today,
);
const ids = (list: readonly { task: { id: string } }[]) => list.map((e) => e.task.id).toSorted();

describe("parseMissionFilter (ADR 0024 §5): só valores conhecidos; o resto cai no padrão", () => {
  it("padrão: todas as pessoas e todas as situações", () => expect(parseMissionFilter({})).toEqual({ person: "all", situation: "all" }));
  it("pessoa: minhas, sem responsável ou um id; situação da lista", () => {
    expect(parseMissionFilter({ pessoa: "minhas", situacao: "atrasadas" })).toEqual({ person: "mine", situation: "overdue" });
    expect(parseMissionFilter({ pessoa: "ninguem", situacao: "esperando" })).toEqual({ person: "none", situation: "waiting" });
    expect(parseMissionFilter({ pessoa: p1.toUpperCase(), situacao: "abertas" })).toEqual({ person: p1, situation: "open" });
  });
  it("lixo na URL vira o padrão, e o antigo ?minhas=1 continua valendo", () => {
    expect(parseMissionFilter({ pessoa: "<script>", situacao: "x" })).toEqual({ person: "all", situation: "all" });
    expect(parseMissionFilter({ minhas: "1" })).toEqual({ person: "mine", situation: "all" });
  });
});

describe("filterEntries", () => {
  it("por pessoa", () => {
    expect(ids(filterEntries(entries, { person: "mine", situation: "all" }, p2))).toEqual(["entregue", "espera"]);
    expect(ids(filterEntries(entries, { person: "none", situation: "all" }, p2))).toEqual(["sem"]);
    expect(ids(filterEntries(entries, { person: p1, situation: "all" }, p2))).toEqual(["atrasada", "feita"]);
  });
  it("por situação: abertas e entregues, atrasadas, esperando outra", () => {
    expect(ids(filterEntries(entries, { person: "all", situation: "open" }, p1))).toEqual(["atrasada", "entregue", "espera", "sem"]);
    expect(ids(filterEntries(entries, { person: "all", situation: "overdue" }, p1))).toEqual(["atrasada"]);
    expect(ids(filterEntries(entries, { person: "all", situation: "waiting" }, p1))).toEqual(["espera"]);
  });
});

describe("missionSummary", () => {
  it("N de M aprovadas, atrasadas, esperando e sem responsável", () =>
    expect(missionSummary(entries)).toEqual({ total: 5, approved: 1, overdue: 1, waiting: 1, unassigned: 1 }));
  it("missão vazia", () => expect(missionSummary([])).toEqual({ total: 0, approved: 0, overdue: 0, waiting: 0, unassigned: 0 }));
});

describe("filterQuery: a URL guarda só o que não é padrão", () => {
  it("padrão some", () => expect(filterQuery({ person: "all", situation: "all" })).toBe(""));
  it("com filtro", () => expect(filterQuery({ person: "mine", situation: "overdue" })).toBe("pessoa=minhas&situacao=atrasadas"));
  it("os valores dos seletores, com \"todas\" no padrão", () => {
    expect(filterValues({ person: "all", situation: "all" })).toEqual({ pessoa: "todas", situacao: "todas" });
    expect(filterValues({ person: "none", situation: "waiting" })).toEqual({ pessoa: "ninguem", situacao: "esperando" });
    expect(filterValues({ person: p1, situation: "open" })).toEqual({ pessoa: p1, situacao: "abertas" });
  });
  it("pessoa por id", () => expect(filterQuery({ person: p1, situation: "all" })).toBe(`pessoa=${p1}`));
});
