import { describe, expect, it } from "vitest";
import { addDays, agendaGroups, scheduleTasks, type PlannedTask, type ProposedTask } from "./schedule";

const today = "2026-12-16"; // uma quarta-feira

const task = (id: string, over: Partial<PlannedTask> = {}): PlannedTask => ({
  id, title: `tarefa-${id}`, status: "todo", dueOn: "2026-12-20", startsOn: null, createdOn: "2026-12-01", dependsOn: [], requiresApproval: false, ...over,
});
const byId = (entries: ReturnType<typeof scheduleTasks>, id: string) => entries.find((e) => e.task.id === id);

describe("addDays", () => {
  it("soma e subtrai dias, virando mês e ano", () => {
    expect(addDays("2026-12-31", 1)).toBe("2027-01-01");
    expect(addDays("2027-03-01", -1)).toBe("2027-02-28");
  });
});

describe("scheduleTasks: início", () => {
  it("usa o início informado", () =>
    expect(byId(scheduleTasks([task("a", { startsOn: "2026-12-10" })], today), "a")?.start).toBe("2026-12-10"));
  it("sem início e sem anterior, começa no dia em que foi criada", () =>
    expect(byId(scheduleTasks([task("a")], today), "a")?.start).toBe("2026-12-01"));
  it("sem início, começa no dia seguinte ao maior prazo das anteriores", () => {
    const entries = scheduleTasks([task("a", { dueOn: "2026-12-08" }), task("b", { dueOn: "2026-12-12" }), task("c", { dueOn: "2026-12-30", dependsOn: ["a", "b"] })], today);
    expect(byId(entries, "c")?.start).toBe("2026-12-13");
  });
  it("anterior cancelada não conta para o início", () => {
    const entries = scheduleTasks([task("a", { dueOn: "2026-12-25", status: "cancelled" }), task("c", { dueOn: "2026-12-30", dependsOn: ["a"] })], today);
    expect(byId(entries, "c")?.start).toBe("2026-12-01");
  });
  it("o início nunca passa do prazo da própria tarefa", () => {
    const entries = scheduleTasks([task("a", { dueOn: "2026-12-25" }), task("c", { dueOn: "2026-12-20", dependsOn: ["a"] })], today);
    expect(byId(entries, "c")?.start).toBe("2026-12-20");
  });
});

describe("scheduleTasks: esperando e liberando", () => {
  it("a fazer espera as anteriores em A fazer ou Fazendo", () => {
    const entries = scheduleTasks([task("a"), task("b", { status: "doing" }), task("c", { dependsOn: ["a", "b"] })], today);
    expect(byId(entries, "c")?.waitingOn).toEqual(["a", "b"]);
  });
  it("anterior entregue, aprovada ou cancelada já não segura", () => {
    const entries = scheduleTasks(
      [task("a", { status: "delivered" }), task("b", { status: "approved" }), task("x", { status: "cancelled" }), task("c", { dependsOn: ["a", "b", "x"] })],
      today,
    );
    expect(byId(entries, "c")?.waitingOn).toEqual([]);
  });
  it("com \"Requer aprovação da entrega\", a entregue ainda segura; só a aprovada libera (P1)", () => {
    const entries = scheduleTasks(
      [task("a", { status: "delivered", requiresApproval: true }), task("b", { status: "approved", requiresApproval: true }), task("c", { dependsOn: ["a", "b"] })],
      today,
    );
    expect(byId(entries, "c")?.waitingOn).toEqual(["a"]);
  });
  it("quem já começou não fica esperando, mesmo com a anterior devolvida", () => {
    const entries = scheduleTasks([task("a", { status: "doing" }), task("c", { status: "doing", dependsOn: ["a"] })], today);
    expect(byId(entries, "c")?.waitingOn).toEqual([]);
  });
  it("lista quem a tarefa libera, sem as canceladas", () => {
    const entries = scheduleTasks([task("a"), task("b", { dependsOn: ["a"] }), task("x", { status: "cancelled", dependsOn: ["a"] })], today);
    expect(byId(entries, "a")?.unlocks).toEqual(["b"]);
  });
  it("ligação para tarefa fora da lista é ignorada", () =>
    expect(byId(scheduleTasks([task("c", { dependsOn: ["sumiu"] })], today), "c")?.waitingOn).toEqual([]));
});

describe("scheduleTasks: atraso e risco", () => {
  it("marca a atrasada (prazo passou, ainda a fazer ou fazendo)", () => {
    const entries = scheduleTasks([task("a", { dueOn: "2026-12-15", status: "doing" }), task("b", { dueOn: "2026-12-15", status: "delivered" })], today);
    expect([byId(entries, "a")?.isOverdue, byId(entries, "b")?.isOverdue]).toEqual([true, false]);
  });
  it("em risco quando a anterior está atrasada", () => {
    const entries = scheduleTasks([task("a", { dueOn: "2026-12-15", status: "doing" }), task("c", { startsOn: "2026-12-22", dueOn: "2027-01-10", dependsOn: ["a"] })], today);
    expect(byId(entries, "c")?.isAtRisk).toBe(true);
  });
  it("em risco quando a anterior vence depois de a seguinte começar", () => {
    const entries = scheduleTasks([task("a", { dueOn: "2026-12-28" }), task("c", { startsOn: "2026-12-22", dueOn: "2027-01-10", dependsOn: ["a"] })], today);
    expect(byId(entries, "c")?.isAtRisk).toBe(true);
  });
  it("sem risco com a anterior no prazo, entregue ou cancelada", () => {
    const entries = scheduleTasks(
      [task("a", { dueOn: "2026-12-20" }), task("b", { dueOn: "2026-12-10", status: "delivered" }), task("x", { dueOn: "2026-12-10", status: "cancelled" }), task("c", { startsOn: "2026-12-22", dueOn: "2027-01-10", dependsOn: ["a", "b", "x"] })],
      today,
    );
    expect(byId(entries, "c")?.isAtRisk).toBe(false);
  });
  it("tarefa entregue não fica em risco", () => {
    const entries = scheduleTasks([task("a", { dueOn: "2026-12-15", status: "doing" }), task("c", { status: "delivered", dependsOn: ["a"] })], today);
    expect(byId(entries, "c")?.isAtRisk).toBe(false);
  });
});

describe("scheduleTasks: proposta (#717)", () => {
  const proposed: ProposedTask = { id: "p", title: "proposta", status: "proposed", dueOn: null, startsOn: null, createdOn: "2026-12-01", dependsOn: [], requiresApproval: false };

  it("tarefa proposta, sem prazo, fica fora do cronograma", () =>
    expect(scheduleTasks([task("a"), proposed], today).map((e) => e.task.id)).toEqual(["a"]));
  it("ligação para uma proposta não segura nem muda o início", () => {
    const c = byId(scheduleTasks([proposed, task("c", { dependsOn: ["p"] })], today), "c");
    expect([c?.waitingOn, c?.start]).toEqual([[], "2026-12-01"]);
  });
});

describe("scheduleTasks: quem ameaça o prazo (a mesma regra do risco e da seta em conflito)", () => {
  it("lista só as anteriores que põem a seguinte em risco", () => {
    const entries = scheduleTasks(
      [task("a", { dueOn: "2026-12-15", status: "doing" }), task("b", { dueOn: "2026-12-18" }), task("c", { startsOn: "2026-12-22", dueOn: "2027-01-10", dependsOn: ["a", "b"] })],
      today,
    );
    expect([byId(entries, "c")?.threatenedBy, byId(entries, "c")?.isAtRisk]).toEqual([["a"], true]);
  });
  it("entregue com \"Requer aprovação da entrega\" ainda ameaça a seguinte", () => {
    const entries = scheduleTasks([task("a", { dueOn: "2026-12-28", status: "delivered", requiresApproval: true }), task("c", { startsOn: "2026-12-22", dueOn: "2027-01-10", dependsOn: ["a"] })], today);
    expect(byId(entries, "c")?.threatenedBy).toEqual(["a"]);
  });
  it("entregue com a marca, esperando aprovação depois do prazo, põe a seguinte em risco", () => {
    const entries = scheduleTasks([task("a", { dueOn: "2026-12-10", status: "delivered", requiresApproval: true }), task("c", { startsOn: "2026-12-22", dueOn: "2027-01-10", dependsOn: ["a"] })], today);
    expect([byId(entries, "c")?.threatenedBy, byId(entries, "c")?.isAtRisk]).toEqual([["a"], true]);
  });
  it("anterior que já terminou não ameaça, mesmo vencendo depois do início da seguinte", () => {
    const entries = scheduleTasks([task("a", { dueOn: "2026-12-28", status: "delivered" }), task("c", { startsOn: "2026-12-22", dueOn: "2027-01-10", dependsOn: ["a"] })], today);
    expect([byId(entries, "c")?.threatenedBy, byId(entries, "c")?.isAtRisk]).toEqual([[], false]);
  });
});

describe("scheduleTasks: ordem", () => {
  it("anterior antes da seguinte, mesmo começando depois; cancelada some", () => {
    const entries = scheduleTasks(
      [task("c", { startsOn: "2026-12-02", dependsOn: ["a"] }), task("a", { startsOn: "2026-12-05" }), task("x", { status: "cancelled" }), task("b", { startsOn: "2026-12-03" })],
      today,
    );
    expect(entries.map((e) => e.task.id)).toEqual(["b", "a", "c"]);
  });
  it("sem ligação, por início, depois prazo, depois título", () => {
    const entries = scheduleTasks(
      [task("z", { startsOn: "2026-12-05", dueOn: "2026-12-09", title: "beta" }), task("y", { startsOn: "2026-12-05", dueOn: "2026-12-09", title: "alfa" }), task("w", { startsOn: "2026-12-05", dueOn: "2026-12-08" })],
      today,
    );
    expect(entries.map((e) => e.task.id)).toEqual(["w", "y", "z"]);
  });
  it("um ciclo vindo do banco não trava nem perde tarefa", () => {
    const entries = scheduleTasks([task("a", { dependsOn: ["b"] }), task("b", { dependsOn: ["a"] })], today);
    expect(entries.map((e) => e.task.id).toSorted()).toEqual(["a", "b"]);
  });
});

describe("agendaGroups (celular)", () => {
  const entries = scheduleTasks(
    [
      task("atrasada", { dueOn: "2026-12-15", status: "doing" }),
      task("hoje", { dueOn: "2026-12-16" }),
      task("domingo", { dueOn: "2026-12-20", status: "delivered" }),
      task("proxima", { dueOn: "2026-12-21" }),
      task("janeiro", { dueOn: "2027-01-08" }),
      task("feita", { dueOn: "2026-12-08", status: "approved" }),
    ],
    today,
  );
  const groups = agendaGroups(entries, today);

  it("atrasadas, semanas por prazo (segunda a domingo) e concluídas por último", () =>
    expect(groups.map((g) => [g.kind, g.kind === "week" ? `${g.from}..${g.to}` : "", g.items.map((e) => e.task.id)])).toEqual([
      ["overdue", "", ["atrasada"]],
      ["week", "2026-12-14..2026-12-20", ["hoje", "domingo"]],
      ["week", "2026-12-21..2026-12-27", ["proxima"]],
      ["week", "2027-01-04..2027-01-10", ["janeiro"]],
      ["done", "", ["feita"]],
    ]));
  it("marca a semana de hoje", () => expect(groups.filter((g) => g.kind === "week" && g.isCurrent).length).toBe(1));
  it("sem tarefas, sem grupos", () => expect(agendaGroups([], today)).toEqual([]));
});
