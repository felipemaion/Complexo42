import { describe, expect, it, vi } from "vitest";
import type { HouseClient } from "@/modules/houses";

vi.mock("server-only", () => ({}));
const { readDeliveredTasks } = await import("./overview");

const ids = Array.from({ length: 150 }, (_, n) => `t${n}`);
const client = (error: unknown = null) => {
  const batches: string[][] = [];
  const rows = Array.from({ length: 1200 }, () => ({ unit_id: "t0", status: "delivered", assignee_id: null }));
  const from = () => {
    const query = {
      select: () => query,
      eq: () => query,
      order: () => query,
      in: (_column: string, values: string[]) => (batches.push(values), query),
      range: async (start: number, end: number) => ({ data: error ? null : batches.at(-1)?.includes("t0") ? rows.slice(start, end + 1) : [], error }),
    };
    return query;
  };
  return { from } as unknown as HouseClient;
};

describe("readDeliveredTasks (#677)", () => {
  it("lê as entregas de todas as equipes, além de 1000 linhas: é o que ordena as páginas", async () => {
    const found = await readDeliveredTasks(client(), ids);
    expect(found).toHaveLength(1200);
    expect(found?.[0]).toEqual({ teamId: "t0", status: "delivered", assigneeId: null });
  });

  it("falha: null", async () => {
    expect(await readDeliveredTasks(client({}), ids)).toBeNull();
  });
});
