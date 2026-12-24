import { describe, expect, it } from "vitest";
import { dayBr, dueAfterMission, isOverdue, myActions, taskWorth, teamDigest, todayBr, toRedistribute, type TeamDigest } from "./my-tasks";

const task = (over: Partial<Parameters<typeof myActions>[0] & { teamId: string }> = {}) => ({
  id: "t", status: "todo" as const, assigneeId: "eu", assignedBy: "lider", dueOn: "2026-12-10", teamId: "e1", ...over,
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

describe("teamDigest", () => {
  const teams = [{ id: "e1", name: "Praça" }, { id: "e2", name: "Sarau" }];
  const tasks = [
    task({ id: "c", dueOn: "2026-12-20", teamId: "e1" }),
    task({ id: "a", dueOn: "2026-12-05", teamId: "e1", status: "doing" }),
    task({ id: "d", dueOn: "2026-12-25", teamId: "e1" }),
    task({ id: "b", dueOn: "2026-12-10", teamId: "e1" }),
    task({ id: "x", dueOn: "2026-12-01", teamId: "e1", status: "delivered" }),
    task({ id: "y", dueOn: "2026-12-01", teamId: "e1", status: "approved" }),
    task({ id: "z", dueOn: "2026-12-01", teamId: "fora" }),
  ];
  const [praca, sarau] = teamDigest(teams, tasks) as [TeamDigest<ReturnType<typeof task>>, TeamDigest<ReturnType<typeof task>>];

  it("conta só as abertas (a fazer e fazendo) de cada equipe", () => expect(praca.openCount).toBe(4));
  it("mostra as três mais próximas pelo prazo", () => expect(praca.next.map((t) => t.id)).toEqual(["a", "b", "c"]));
  it("equipe sem tarefa aberta continua na lista, com zero", () => expect(sarau).toEqual({ id: "e2", name: "Sarau", openCount: 0, next: [] }));
  it("tarefa de equipe que não é da pessoa fica de fora", () => expect(teamDigest([], tasks)).toEqual([]));
});

describe("isOverdue (A1)", () => {
  it.each([null, "todo", "doing"])("aberta (%s) e com prazo passado: atrasada", (status) => expect(isOverdue("2026-12-10", status, "2026-12-16")).toBe(true));
  it("no dia do prazo ainda não atrasou", () => expect(isOverdue("2026-12-16", "todo", "2026-12-16")).toBe(false));
  it.each(["delivered", "approved", "cancelled", "refused"])("%s não atrasa", (status) => expect(isOverdue("2026-12-10", status, "2026-12-16")).toBe(false));
  it("o dia é o de Brasília", () => expect(todayBr(new Date("2026-12-17T01:00:00Z"))).toBe("2026-12-16"));
  it("o dia de criação também: a tarefa criada às 22h de Brasília é do mesmo dia, não do seguinte em UTC", () => {
    expect(dayBr("2026-12-17T01:00:00+00:00")).toBe("2026-12-16");
    expect(dayBr("2026-12-16T22:00:00.123456-03:00")).toBe("2026-12-16");
    expect(dayBr("2026-12-17T03:00:00+00:00")).toBe("2026-12-17");
  });
});

describe("taskWorth", () => {
  it("vale para o responsável; quem criou não ganha os próprios pontos", () => {
    expect(taskWorth({ points: 20, createdBy: "ana", assigneeId: "beto" })).toBe(20);
    expect(taskWorth({ points: 20, createdBy: "ana", assigneeId: "ana" })).toBe(0);
    expect(taskWorth({ points: 20, createdBy: null, assigneeId: null })).toBe(20);
  });
});
