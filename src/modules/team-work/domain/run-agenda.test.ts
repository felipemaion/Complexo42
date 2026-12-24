import { describe, expect, it } from "vitest";
import { runAgenda, type RunTask } from "./run-agenda";

const today = "2026-12-16"; // quarta
const task = (id: string, over: Partial<RunTask> = {}): RunTask => ({ id, title: id, teamId: "e", missionId: "m", status: "todo", assigneeId: "beto", dueOn: "2026-12-17", createdBy: "eu", points: 0, ...over });
const shape = (tasks: RunTask[], limit = 40) => {
  const agenda = runAgenda(tasks, new Set(["m"]), "eu", today, limit);
  return { bands: agenda.bands.map((b) => [b.key, b.total, b.items.map((t) => t.id)]), shown: agenda.shown, total: agenda.total };
};

describe("runAgenda", () => {
  it("o que espera a aprovação da pessoa vem primeiro; depois, por prazo", () =>
    expect(shape([task("semana"), task("aprovar", { status: "delivered", dueOn: "2026-12-30" }), task("atrasada", { dueOn: "2026-12-10" }), task("hoje", { dueOn: today })])).toEqual({
      bands: [["pinned", 1, ["aprovar"]], ["overdue", 1, ["atrasada"]], ["today", 1, ["hoje"]], ["week", 1, ["semana"]]],
      shown: 4,
      total: 4,
    }));

  it("a própria entrega não entra em Para aprovar: outra pessoa aprova", () => expect(shape([task("minha", { status: "delivered", assigneeId: "eu" })]).bands).toEqual([["delivered", 1, ["minha"]]]));

  it("só tarefas de missão aberta", () => expect(shape([task("x", { missionId: "encerrada" })]).total).toBe(0));

  it("acima do limite, corta pelo fim e a contagem da faixa continua inteira", () =>
    expect(shape([task("a", { dueOn: "2026-12-10" }), task("b", { dueOn: today }), task("c", { dueOn: today }), task("d")], 2)).toEqual({
      bands: [["overdue", 1, ["a"]], ["today", 2, ["b"]]],
      shown: 2,
      total: 4,
    }));
});
