import { describe, expect, it } from "vitest";
import { dependencyControls, type LinkableTask } from "./dependencies";

const base = { assigneeId: "m1", assignedBy: "lider", createdBy: "lider", dueOn: "2026-12-20", dependsOn: [] as string[], requiresApproval: false };
const t = (id: string, over: Partial<LinkableTask> = {}): LinkableTask => ({ id, title: `tarefa-${id}`, status: "todo", ...base, ...over });

describe("dependencyControls (ADR 0024 §4; só conforto: o banco decide)", () => {
  const tasks: [LinkableTask, LinkableTask, LinkableTask, LinkableTask, LinkableTask] = [t("a"), t("b", { dependsOn: ["a"] }), t("c", { status: "doing" }), t("d", { status: "cancelled" }), t("e", { status: "approved" })];

  it("quem conduz liga a tarefa em A fazer a qualquer outra aberta ou terminada da missão, menos as já ligadas", () => {
    const c = dependencyControls(tasks[1], tasks, "lider", true, true);
    expect(c.linkOptions.map((o) => o.id)).toEqual(["c", "e"]);
    expect(c.unlinkable.map((o) => o.id)).toEqual(["a"]);
    expect(c.canToggleApproval).toBe(true);
  });
  it("tarefa já iniciada não ganha anterior, mas a marca ainda muda", () => {
    const c = dependencyControls(tasks[2], tasks, "lider", true, true);
    expect(c.linkOptions).toEqual([]);
    expect(c.canToggleApproval).toBe(true);
  });
  it("entregue: a marca não muda mais; aprovada não perde anterior", () => {
    expect(dependencyControls(t("x", { status: "delivered" }), tasks, "lider", true, true).canToggleApproval).toBe(false);
    expect(dependencyControls(t("y", { status: "approved", dependsOn: ["a"] }), tasks, "lider", true, true).unlinkable).toEqual([]);
  });
  it("membro: só entre as tarefas que criou para si", () => {
    const own = { assigneeId: "m1", createdBy: "m1" };
    const list: [LinkableTask, LinkableTask, LinkableTask] = [t("p", own), t("q", own), t("r")];
    const c = dependencyControls(list[0], list, "m1", false, true);
    expect(c.linkOptions.map((o) => o.id)).toEqual(["q"]);
    expect(c.canToggleApproval).toBe(true);
    expect(dependencyControls(list[2], list, "m1", false, true)).toEqual({ linkOptions: [], unlinkable: [], canToggleApproval: false });
  });
  it("não oferece a proposta (#717) nem as tarefas que já esperam esta, direta ou indiretamente (dariam ciclo)", () => {
    const chain = [t("a"), t("b", { dependsOn: ["a"] }), t("c", { dependsOn: ["b"] }), t("p", { status: "proposed" as LinkableTask["status"] }), t("z")];
    expect(dependencyControls(chain[0]!, chain, "lider", true, true).linkOptions.map((o) => o.id)).toEqual(["z"]);
  });
  it("missão fechada ou dez anteriores: nada a ligar", () => {
    expect(dependencyControls(tasks[0], tasks, "lider", true, false)).toEqual({ linkOptions: [], unlinkable: [], canToggleApproval: false });
    const many = Array.from({ length: 10 }, (_, i) => t(`k${i}`));
    const full = t("z", { dependsOn: many.map((m) => m.id) });
    expect(dependencyControls(full, [...many, full, t("w")], "lider", true, true).linkOptions).toEqual([]);
  });
});
