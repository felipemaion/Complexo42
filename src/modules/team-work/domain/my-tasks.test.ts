import { describe, expect, it } from "vitest";
import { dueAfterMission, myActions, toRedistribute } from "./my-tasks";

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

describe("toRedistribute", () => {
  const free = task({ id: "b", assigneeId: null, dueOn: "2026-12-20" });
  const sooner = task({ id: "a", assigneeId: null, dueOn: "2026-12-05", assignedBy: "outra" });
  const all = [free, sooner, task({ id: "c" }), task({ id: "d", assigneeId: null, status: "cancelled" })];

  it("quem conduz a equipe vê todas as sem responsável, por prazo", () => expect(toRedistribute(all, "coord", true).map((t) => t.id)).toEqual(["a", "b"]));
  it("quem distribuiu vê só as que distribuiu, mesmo sem conduzir", () => expect(toRedistribute(all, "lider", false).map((t) => t.id)).toEqual(["b"]));
  it("o membro comum não vê lista nenhuma", () => expect(toRedistribute(all, "eu", false)).toEqual([]));
});

describe("dueAfterMission", () => {
  it("avisa só quando o prazo da tarefa passa o da missão", () => {
    expect(dueAfterMission("2026-12-11", "2026-12-10")).toBe(true);
    expect(dueAfterMission("2026-12-10", "2026-12-10")).toBe(false);
  });
});
