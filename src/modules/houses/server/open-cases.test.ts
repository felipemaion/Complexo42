import { describe, expect, it, vi } from "vitest";
import type { HouseClient } from "../types";
import { hasOpenCases } from "./open-cases";

vi.mock("server-only", () => ({}));

// O menu só oferece a fila de casos quando há caso (#711, levantamento de UX de 2026-12-16). Só a existência: nada é decifrado.
function client(result: { data: unknown; error: unknown }) {
  const calls: unknown[][] = [];
  const query = {
    select: (columns: string) => (calls.push(["select", columns]), query),
    eq: (column: string, value: string) => (calls.push(["eq", column, value]), query),
    limit: (count: number) => (calls.push(["limit", count]), Promise.resolve(result)),
  };
  return { calls, client: { from: (table: string) => (calls.push(["from", table]), query) } as unknown as HouseClient };
}

describe("hasOpenCases", () => {
  it("com um caso aberto, sim; e só pede o id de um", async () => {
    const fake = client({ data: [{ id: "x" }], error: null });
    expect(await hasOpenCases(fake.client)).toBe(true);
    expect(fake.calls).toEqual([["from", "house_analysis_requests"], ["select", "id"], ["eq", "status", "open"], ["limit", 1]]);
  });

  it("sem caso aberto, não", async () => {
    expect(await hasOpenCases(client({ data: [], error: null }).client)).toBe(false);
  });

  it("se a leitura falhar, o item continua: erro não esconde a fila", async () => {
    expect(await hasOpenCases(client({ data: null, error: { code: "XX000" } }).client)).toBe(true);
  });
});
