import { describe, expect, it } from "vitest";
import { scheduleTasks, type PlannedTask } from "./schedule";
import { momentOf, scheduleLine } from "./schedule-line";

const today = "2026-12-16";
const task = (id: string, over: Partial<PlannedTask> = {}): PlannedTask => ({
  id, title: `tarefa-${id}`, status: "todo", dueOn: "2026-12-20", startsOn: null, createdOn: "2026-12-01", dependsOn: [], requiresApproval: false, ...over,
});
const line = (tasks: PlannedTask[], missionDue: string) =>
  scheduleLine(scheduleTasks(tasks, today), { today, missionDue }).map((row) => (row.kind === "task" ? row.entry.task.id : row.kind));

describe("scheduleLine", () => {
  it("por prazo, com hoje antes do que vence hoje e o prazo da missão no fim", () =>
    expect(line([task("depois", { dueOn: "2026-12-20" }), task("hoje", { dueOn: today }), task("passada", { dueOn: "2026-12-10" })], "2026-12-20")).toEqual(["passada", "today", "hoje", "depois", "missionDue"]));
  it("a tarefa que passa o prazo da missão vem depois dele", () => expect(line([task("tarde", { dueOn: "2026-12-30" })], "2026-12-20")).toEqual(["today", "missionDue", "tarde"]));
  it("missão com o prazo vencido: o prazo vem antes de hoje", () => expect(line([task("a", { dueOn: "2026-12-10" })], "2026-12-12")).toEqual(["a", "missionDue", "today"]));
  it("no mesmo prazo, a que começa antes vem primeiro", () => expect(line([task("b", { startsOn: "2026-12-18" }), task("a", { startsOn: "2026-12-17" })], "2026-12-21")).toEqual(["today", "a", "b", "missionDue"]));
});

describe("momentOf", () => {
  const moment = (over: Partial<PlannedTask>, others: PlannedTask[] = []) => momentOf(scheduleTasks([task("x", over), ...others], today).find((e) => e.task.id === "x")!, today);
  it.each([
    [{ status: "approved", dueOn: "2026-12-10" }, { kind: "approved", days: 0 }],
    [{ status: "delivered", dueOn: "2026-12-10" }, { kind: "delivered", days: 0 }],
    [{ dueOn: "2026-12-15" }, { kind: "overdue", days: 1 }],
    [{ status: "doing", dueOn: "2026-12-10" }, { kind: "overdue", days: 6 }],
    [{ status: "doing", dueOn: "2026-12-18" }, { kind: "doing", days: 2 }],
    [{ status: "doing", dueOn: today }, { kind: "doing", days: 0 }],
    [{ startsOn: "2026-12-19" }, { kind: "starts", days: 3 }],
    [{ startsOn: today }, { kind: "ready", days: 0 }],
    [{}, { kind: "ready", days: 0 }],
  ] as const)("%o → %o", (over, expected) => expect(moment(over)).toEqual(expected));
  it("a que espera outra diz isso, e não quando começa", () => expect(moment({ dependsOn: ["y"], dueOn: "2026-12-30" }, [task("y")])).toEqual({ kind: "waiting", days: 0 }));
  it("atrasada e esperando: atrasada vem primeiro", () => expect(moment({ dependsOn: ["y"], dueOn: "2026-12-14" }, [task("y")])).toEqual({ kind: "overdue", days: 2 }));
});
