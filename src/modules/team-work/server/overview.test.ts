import { describe, expect, it, vi } from "vitest";
import type { HouseClient } from "@/modules/houses";

vi.mock("server-only", () => ({}));
const { readMissionTasks, readOpenWork, readRunTasks, readScheduleTasks } = await import("./overview");

type Result = { data: unknown; error: unknown };
function fake(tables: Record<string, Result>) {
  const filters: [string, string, string[]][] = [];
  const client = {
    from: (table: string) => {
      const query = {
        select: () => query,
        eq: () => query,
        in: (column: string, values: string[]) => (filters.push([table, column, values]), query),
        order: () => query,
        // Como o PostgREST: no máximo 1000 por resposta, sem aviso.
        range: async (from: number, to: number) => {
          const reply = tables[table];
          return Array.isArray(reply?.data) ? { ...reply, data: reply.data.slice(from, Math.min(to + 1, from + 1000)) } : reply;
        },
      };
      return query;
    },
  } as unknown as HouseClient;
  return { client, filters };
}

const ok = (data: unknown): Result => ({ data, error: null });
const empty = { team_missions: ok([]), team_tasks: ok([]) };

describe("readOpenWork", () => {
  it("lê as missões abertas e as tarefas em aberto só das equipes pedidas", async () => {
    const { client, filters } = fake({
      team_missions: ok([{ id: "m1", title: "Feira", unit_id: "a", due_on: "2027-01-10" }]),
      team_tasks: ok([{ unit_id: "a", mission_id: "m1", status: "delivered", assignee_id: null }]),
    });
    expect(await readOpenWork(client, ["a", "b", "a"])).toEqual({ missions: [{ id: "m1", title: "Feira", teamId: "a", dueOn: "2027-01-10" }], tasks: [{ teamId: "a", missionId: "m1", status: "delivered", assigneeId: null }] });
    // Cada página repete a consulta: os filtros, sem repetição.
    expect(new Set(filters.filter(([, column]) => column === "unit_id").map((f) => JSON.stringify(f)))).toEqual(
      new Set([JSON.stringify(["team_missions", "unit_id", ["a", "b"]]), JSON.stringify(["team_tasks", "unit_id", ["a", "b"]])]),
    );
  });

  it("muitas equipes vão em lotes, para o endereço da consulta não estourar", async () => {
    const { client, filters } = fake(empty);
    await readOpenWork(client, Array.from({ length: 250 }, (_, i) => `t${i}`));
    expect(filters.filter(([table, column]) => table === "team_tasks" && column === "unit_id").map(([, , ids]) => ids.length)).toEqual([100, 100, 50]);
  });

  it("lê por páginas: com mais de 1000 tarefas no lote, as contagens não saem menores (#685)", async () => {
    const tasks = Array.from({ length: 2500 }, () => ({ unit_id: "a", mission_id: "m1", status: "todo", assignee_id: null }));
    const missions = Array.from({ length: 1200 }, (_, i) => ({ id: `m${i}`, title: "Feira", unit_id: "a", due_on: "2027-01-10" }));
    const read = await readOpenWork(fake({ team_missions: ok(missions), team_tasks: ok(tasks) }).client, ["a"]);
    expect(read?.tasks).toHaveLength(2500);
    expect(read?.missions).toHaveLength(1200);
  });

  it("sem equipe, não consulta nada", async () => {
    const { client, filters } = fake(empty);
    expect(await readOpenWork(client, [])).toEqual({ missions: [], tasks: [] });
    expect(filters).toEqual([]);
  });

  it("falha de leitura ou formato inesperado: nulo", async () => {
    expect(await readOpenWork(fake({ team_missions: { data: null, error: {} }, team_tasks: ok([]) }).client, ["a"])).toBeNull();
    expect(await readOpenWork(fake({ team_missions: ok([]), team_tasks: ok([{ unit_id: 1 }]) }).client, ["a"])).toBeNull();
  });
});

describe("readMissionTasks", () => {
  it("lê a situação das tarefas só das missões pedidas, em lotes e por páginas", async () => {
    const rows = Array.from({ length: 1500 }, () => ({ mission_id: "m1", status: "approved", due_on: "2027-01-10" }));
    const { client, filters } = fake({ team_tasks: ok(rows) });
    const read = await readMissionTasks(client, ["m1", "m1"]);
    expect(read).toHaveLength(1500);
    expect(read?.[0]).toEqual({ missionId: "m1", status: "approved", dueOn: "2027-01-10" });
    // A proposta (#704) não tem prazo nem conta: se viesse, a leitura inteira seria recusada.
    expect(filters.slice(0, 2)).toEqual([["team_tasks", "mission_id", ["m1"]], ["team_tasks", "status", ["todo", "doing", "delivered", "approved"]]]);
  });

  it("sem missão, não consulta; falha ou formato inesperado: nulo", async () => {
    const { client, filters } = fake({ team_tasks: ok([]) });
    expect(await readMissionTasks(client, [])).toEqual([]);
    expect(filters).toEqual([]);
    expect(await readMissionTasks(fake({ team_tasks: { data: null, error: {} } }).client, ["m1"])).toBeNull();
    expect(await readMissionTasks(fake({ team_tasks: ok([{ mission_id: 1 }]) }).client, ["m1"])).toBeNull();
  });
});

describe("readRunTasks", () => {
  it("lê as tarefas em aberto das equipes pedidas, por páginas, com título e prazo", async () => {
    const rows = Array.from({ length: 1200 }, (_, i) => ({ id: `t${i}`, title: "Levar", unit_id: "a", mission_id: "m1", status: "delivered", assignee_id: null, due_on: "2027-01-10", created_by: "eu", points: 10 }));
    const { client, filters } = fake({ team_tasks: ok(rows) });
    const read = await readRunTasks(client, ["a", "a"]);
    expect(read).toHaveLength(1200);
    expect(read?.[0]).toEqual({ id: "t0", title: "Levar", teamId: "a", missionId: "m1", status: "delivered", assigneeId: null, dueOn: "2027-01-10", createdBy: "eu", points: 10 });
    expect(filters.slice(0, 2)).toEqual([["team_tasks", "unit_id", ["a"]], ["team_tasks", "status", ["todo", "doing", "delivered"]]]);
  });

  it("falha ou formato inesperado: nulo", async () => {
    expect(await readRunTasks(fake({ team_tasks: { data: null, error: {} } }).client, ["a"])).toBeNull();
    expect(await readRunTasks(fake({ team_tasks: ok([{ id: 1 }]) }).client, ["a"])).toBeNull();
  });
});

describe("readScheduleTasks", () => {
  const row = (id: string) => ({ id, title: `Tarefa ${id}`, mission_id: "m1", status: "todo", assignee_id: null, due_on: "2027-01-10", starts_on: null, created_at: "2027-01-02T01:00:00Z", requires_approval: false });

  it("lê as tarefas das missões pedidas com as dependências e o dia da criação em Brasília", async () => {
    const { client, filters } = fake({ team_tasks: ok([row("t1"), row("t2")]), team_task_dependencies: ok([{ task_id: "t2", depends_on: "t1" }]) });
    const read = await readScheduleTasks(client, ["m1", "m1"]);
    expect(read?.map((t) => t.dependsOn)).toEqual([[], ["t1"]]);
    expect(read?.[0]).toMatchObject({ missionId: "m1", dueOn: "2027-01-10", createdOn: "2027-01-01" });
    expect(filters).toContainEqual(["team_tasks", "mission_id", ["m1"]]);
    expect(filters).toContainEqual(["team_task_dependencies", "mission_id", ["m1"]]);
  });

  it("falha nas tarefas ou nas dependências: nulo, para não esconder uma espera", async () => {
    expect(await readScheduleTasks(fake({ team_tasks: { data: null, error: {} }, team_task_dependencies: ok([]) }).client, ["m1"])).toBeNull();
    expect(await readScheduleTasks(fake({ team_tasks: ok([row("t1")]), team_task_dependencies: { data: null, error: {} } }).client, ["m1"])).toBeNull();
  });
});
