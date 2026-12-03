import { describe, expect, it } from "vitest";
import { dueAfterMission, groupTasks, myActions } from "./my-tasks";

const task = (over: Partial<Parameters<typeof myActions>[0]> = {}) => ({
  id: "t", status: "todo" as const, assigneeId: "eu", assignedBy: "lider", dueOn: "2026-12-10", ...over,
});

describe("myActions (só conforto: o banco decide)", () => {
  it("a fazer recebida de outra pessoa: iniciar ou recusar", () => expect(myActions(task(), "eu")).toEqual(["start", "refuse"]));
  it("a fazer criada para si: só iniciar", () => expect(myActions(task({ assignedBy: "eu" }), "eu")).toEqual(["start"]));
  it("fazendo: entregar ou recusar", () => expect(myActions(task({ status: "doing" }), "eu")).toEqual(["deliver", "refuse"]));
  it("entregue, aprovada ou de outra pessoa: nada", () => {
    expect(myActions(task({ status: "delivered" }), "eu")).toEqual([]);
    expect(myActions(task({ status: "approved" }), "eu")).toEqual([]);
    expect(myActions(task({ assigneeId: "outra" }), "eu")).toEqual([]);
  });
});

describe("groupTasks", () => {
  it("separa as minhas (por prazo) das que voltaram para redistribuir", () => {
    const mine = task({ id: "b", dueOn: "2026-12-20" });
    const sooner = task({ id: "a", dueOn: "2026-12-05" });
    const free = task({ id: "c", assigneeId: null });
    const out = groupTasks([mine, free, sooner, task({ id: "d", assigneeId: "outra" }), task({ id: "e", status: "cancelled" })], "eu");
    expect(out.mine.map((t) => t.id)).toEqual(["a", "b"]);
    expect(out.unassigned.map((t) => t.id)).toEqual(["c"]);
  });
});

describe("dueAfterMission", () => {
  it("avisa só quando o prazo da tarefa passa o da missão", () => {
    expect(dueAfterMission("2026-12-11", "2026-12-10")).toBe(true);
    expect(dueAfterMission("2026-12-10", "2026-12-10")).toBe(false);
  });
});
