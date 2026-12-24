import { describe, expect, it } from "vitest";
import { missionsSchedule, spanOn, type ScheduleTask } from "./missions-schedule";

const today = "2026-12-16"; // quarta-feira
const mission = (id: string, dueOn: string) => ({ id, title: `Missão ${id}`, teamId: "e", dueOn });
const task = (id: string, missionId: string, over: Partial<ScheduleTask> = {}): ScheduleTask => ({
  id, missionId, title: `Tarefa ${id}`, status: "todo", dueOn: "2026-12-20", startsOn: null, createdOn: "2026-12-14", dependsOn: [], requiresApproval: false, assigneeId: "eu", ...over,
});

describe("cronograma de todas as missões (#719)", () => {
  it("ordena por prazo e separa as tarefas de cada missão, com a contagem", () => {
    const { groups } = missionsSchedule([mission("b", "2027-01-10"), mission("a", "2026-12-22")], [task("1", "b", { status: "approved" }), task("2", "a"), task("3", "b", { dueOn: "2026-12-15" })], today);
    expect(groups.map((g) => g.mission.id)).toEqual(["a", "b"]);
    expect(groups[1]!.entries.map((e) => e.task.id).toSorted()).toEqual(["1", "3"]);
    expect(groups[1]!.summary).toMatchObject({ total: 2, approved: 1, overdue: 1 });
  });

  it("a missão começa na primeira tarefa; sem tarefa, tem só o dia do prazo", () => {
    const { groups } = missionsSchedule([mission("a", "2026-12-22"), mission("b", "2026-12-30")], [task("1", "a", { startsOn: "2026-12-18" }), task("2", "a")], today);
    expect(groups.map((g) => g.start)).toEqual(["2026-12-14", "2026-12-30"]);
  });

  it("o eixo vai de segunda a domingo, com uma marca por semana e hoje no lugar", () => {
    const { axis } = missionsSchedule([mission("a", "2026-12-23")], [task("1", "a")], today);
    expect(axis).toMatchObject({ first: "2026-12-14", last: "2026-12-27" });
    expect(axis.ticks.map((t) => t.date)).toEqual(["2026-12-14", "2026-12-21"]);
    expect(axis.today).toBeCloseTo((2 / 14) * 100);
  });

  it("prazo longo troca as marcas para o começo de cada mês, e o eixo tem limite nos dois lados", () => {
    const { axis } = missionsSchedule([mission("a", "2029-01-01")], [task("1", "a", { createdOn: "2025-01-01" })], today);
    expect(axis.first).toBe("2026-11-16");
    expect(axis.last).toBe("2027-03-14");
    expect(axis.ticks.map((t) => t.date)).toEqual(["2026-12-01", "2027-01-01", "2027-02-01", "2027-03-01"]);
  });

  it("a barra inclui o dia do prazo, é cortada nas bordas e some quando fica fora", () => {
    const { axis } = missionsSchedule([mission("a", "2026-12-27")], [task("1", "a")], today);
    expect(spanOn(axis, "2026-12-14", "2026-12-27")).toEqual({ left: 0, width: 100, isCutStart: false, isCutEnd: false });
    const cut = spanOn(axis, "2026-12-01", "2026-12-20");
    expect(cut).toMatchObject({ left: 0, isCutStart: true, isCutEnd: false });
    expect(spanOn(axis, "2026-12-20", "2027-02-01")).toMatchObject({ isCutStart: false, isCutEnd: true });
    expect(cut!.width).toBeCloseTo(50);
    expect(spanOn(axis, "2026-12-01", "2026-12-13")).toBeNull();
    expect(spanOn(axis, "2027-02-01", "2027-02-03")).toBeNull();
  });

  it("sem missão, o eixo é a semana de hoje", () => {
    expect(missionsSchedule([], [], today).axis).toMatchObject({ first: "2026-12-14", last: "2026-12-20" });
  });
});
