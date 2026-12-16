import { describe, expect, it } from "vitest";
import { instance } from "@config/instance";
import { mergeCreation, parseTimelineQuery, timelineEvents, timelinePage, whenBr } from "./timeline";

const mission = "11111111-1111-4111-8111-111111111111";

describe("parseTimelineQuery", () => {
  it("aceita missão (uuid) e cursor (número)", () => expect(parseTimelineQuery({ missao: mission, antes: "42" })).toEqual({ missionId: mission, before: 42 }));
  it("ignora o que não for isso", () => {
    expect(parseTimelineQuery({ missao: "x", antes: "-1" })).toEqual({ missionId: null, before: null });
    expect(parseTimelineQuery({ missao: ["a", "b"], antes: "1e9" })).toEqual({ missionId: null, before: null });
    expect(parseTimelineQuery({ antes: "9".repeat(20) })).toEqual({ missionId: null, before: null });
  });
});

describe("timelinePage", () => {
  const rows = [9, 7, 4].map((id) => ({ id, event: "task_started", taskId: "t", at: "x" }));
  it("veio um a mais: mostra o tamanho da página e devolve o cursor", () => expect(timelinePage(rows, 2)).toEqual({ items: rows.slice(0, 2), next: 7 }));
  it("fim da lista: sem cursor", () => expect(timelinePage(rows, 3)).toEqual({ items: rows, next: null }));
});

describe("whenBr", () => {
  it("mostra no horário de Brasília", () => expect(whenBr("2026-12-04T01:30:00+00:00")).toBe("03/12/2026, 22:30"));
});

const row = (id: number, event: string, taskId: string | null = "t1", at = "2026-12-04T01:30:00+00:00") => ({ id, event, taskId, at });

describe("criada e distribuída numa linha só (B3)", () => {
  it("junta o par da mesma tarefa e do mesmo instante", () =>
    expect(mergeCreation([row(3, "task_assigned"), row(2, "task_created"), row(1, "mission_created", null)])).toEqual([
      { ...row(2, "task_created"), assigned: true },
      row(1, "mission_created", null),
    ]));
  it("não junta outra tarefa, outro instante nem distribuição posterior", () => {
    const rows = [row(5, "task_assigned", "t2"), row(4, "task_created"), row(3, "task_assigned", "t1", "2026-12-05T00:00:00+00:00"), row(2, "task_created")];
    expect(mergeCreation(rows)).toEqual(rows);
  });
  it("o par na divisa fica na mesma página", () => {
    const rows = [row(9, "task_started"), row(8, "task_assigned"), row(7, "task_created"), row(6, "mission_created", null)];
    expect(timelinePage(rows, 2)).toEqual({ items: rows.slice(0, 3), next: 7 });
    expect(timelinePage(rows.slice(0, 3), 2)).toEqual({ items: rows.slice(0, 3), next: null });
  });
});

describe("eventos dos subitens (ADR 0025, T3)", () => {
  it("marcar e desmarcar entram na linha do tempo, com rótulo", () => {
    for (const event of ["task_item_done", "task_item_undone"] as const) {
      expect(timelineEvents).toContain(event);
      expect(instance.teamWork.events[event]).toMatch(/\S/);
    }
  });
});

describe("eventos de dependência (ADR 0024)", () => {
  it("a linha do tempo aceita ligar e desligar tarefas e mudar a marca de aprovação, com rótulo", () => {
    for (const event of ["task_dependency_added", "task_dependency_removed", "task_approval_required", "task_approval_not_required"] as const) {
      expect(timelineEvents).toContain(event);
      expect(instance.teamWork.events[event]).toMatch(/\S/);
    }
  });
});
