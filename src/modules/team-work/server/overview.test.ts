import { describe, expect, it, vi } from "vitest";
import type { HouseClient } from "@/modules/houses";

vi.mock("server-only", () => ({}));
const { readOpenWork } = await import("./overview");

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
        limit: async () => tables[table],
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
    expect(filters.filter(([, column]) => column === "unit_id")).toEqual([
      ["team_missions", "unit_id", ["a", "b"]],
      ["team_tasks", "unit_id", ["a", "b"]],
    ]);
  });

  it("muitas equipes vão em lotes, para o endereço da consulta não estourar", async () => {
    const { client, filters } = fake(empty);
    await readOpenWork(client, Array.from({ length: 250 }, (_, i) => `t${i}`));
    expect(filters.filter(([table, column]) => table === "team_tasks" && column === "unit_id").map(([, , ids]) => ids.length)).toEqual([100, 100, 50]);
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
