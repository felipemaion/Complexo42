import { describe, expect, it } from "vitest";
import { boardColumns, boardMoves } from "./board";

const task = (over: Partial<Parameters<typeof boardMoves>[0]> & { id?: string } = {}) => ({
  id: "t", status: "todo" as const, assigneeId: "eu", assignedBy: "lider", createdBy: "lider", dueOn: "2026-12-10", ...over,
});

describe("boardColumns", () => {
  const all = [
    task({ id: "b", dueOn: "2026-12-20" }),
    task({ id: "a", dueOn: "2026-12-05", assigneeId: null }),
    task({ id: "c", status: "doing", assigneeId: "outra" }),
    task({ id: "d", status: "approved" }),
    task({ id: "x", status: "cancelled" }),
  ];
  const ids = (columns: ReturnType<typeof boardColumns>) => columns.map((c) => [c.status, c.tasks.map((t) => t.id)]);

  it("quatro colunas iguais ao status, por prazo; cancelada não aparece", () =>
    expect(ids(boardColumns(all, "eu", false))).toEqual([["todo", ["a", "b"]], ["doing", ["c"]], ["delivered", []], ["approved", ["d"]]]));
  it("só as minhas", () => expect(ids(boardColumns(all, "eu", true))).toEqual([["todo", ["b"]], ["doing", []], ["delivered", []], ["approved", ["d"]]]));
});

describe("boardMoves (só conforto: o banco decide)", () => {
  it("o responsável inicia e entrega", () => {
    expect(boardMoves(task(), "eu", false)).toEqual(["start"]);
    expect(boardMoves(task({ status: "doing" }), "eu", false)).toEqual(["deliver"]);
  });
  it("quem conduz aprova ou devolve a entrega de outra pessoa", () => expect(boardMoves(task({ status: "delivered" }), "lider", true)).toEqual(["approve", "return"]));
  it("ninguém aprova a própria; o membro não move tarefa alheia", () => {
    expect(boardMoves(task({ status: "delivered" }), "eu", true)).toEqual([]);
    expect(boardMoves(task(), "outra", false)).toEqual([]);
    expect(boardMoves(task({ status: "delivered" }), "outra", false)).toEqual([]);
  });
  it("aprovada não se move", () => expect(boardMoves(task({ status: "approved" }), "lider", true)).toEqual([]));
});
