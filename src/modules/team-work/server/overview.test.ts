import { describe, expect, it, vi } from "vitest";
import type { HouseClient } from "@/modules/houses";

vi.mock("server-only", () => ({}));
const { readOpenWork } = await import("./overview");

const client = (tables: Record<string, { data: unknown; error: unknown }>) =>
  ({
    from: (table: string) => {
      const query = { select: () => query, eq: () => query, in: () => query, order: () => query, limit: async () => tables[table] };
      return query;
    },
  }) as unknown as HouseClient;

const ok = (data: unknown) => ({ data, error: null });

describe("readOpenWork", () => {
  it("lê as missões abertas e as tarefas em aberto que o banco deixa ver", async () => {
    const work = await readOpenWork(
      client({
        team_missions: ok([{ id: "m1", title: "Feira", unit_id: "a", due_on: "2027-01-10" }]),
        team_tasks: ok([{ unit_id: "a", status: "delivered", assignee_id: null }]),
      }),
    );
    expect(work).toEqual({ missions: [{ id: "m1", title: "Feira", teamId: "a", dueOn: "2027-01-10" }], tasks: [{ teamId: "a", status: "delivered", assigneeId: null }] });
  });

  it("falha de leitura ou formato inesperado: nulo", async () => {
    expect(await readOpenWork(client({ team_missions: { data: null, error: {} }, team_tasks: ok([]) }))).toBeNull();
    expect(await readOpenWork(client({ team_missions: ok([]), team_tasks: ok([{ unit_id: 1 }]) }))).toBeNull();
  });
});
