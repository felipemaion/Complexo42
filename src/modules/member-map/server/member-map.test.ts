import { describe, expect, it, vi } from "vitest";
import type { HouseClient } from "@/modules/houses";

type HouseQuery = ReturnType<ReturnType<HouseClient["from"]>["select"]>;

vi.mock("server-only", () => ({}));
const { readMemberMap } = await import("./member-map");

type Reply = { data?: unknown; error?: unknown };

function fake(rpc: Reply, names: Reply) {
  const calls: { rpc?: [string, Record<string, unknown>]; table?: string; filters: unknown[][] } = { filters: [] };
  const client: HouseClient = {
    rpc: async (fn, args) => ((calls.rpc = [fn, args]), { data: rpc.data ?? null, error: rpc.error ?? null }),
    from: (table) => ({
      select: () => {
        calls.table = table;
        const reply = { data: names.data ?? null, error: names.error ?? null };
        const query = {
          eq: (...a: unknown[]) => (calls.filters.push(["eq", ...a]), query),
          then: (ok: (v: typeof reply) => unknown) => Promise.resolve(reply).then(ok),
        } as unknown as HouseQuery;
        return query;
      },
    }),
  };
  return { client, calls };
}

describe("readMemberMap (#24)", () => {
  it("junta a faixa do banco ao nome da área, em ordem alfabética", async () => {
    const { client, calls } = fake(
      { data: [{ area_code: 3550308, band: "10–19" }, { area_code: 3503901, band: "< 5" }] },
      { data: [{ code: 3550308, name: "São Paulo" }, { code: 3503901, name: "Arujá" }] },
    );
    expect(await readMemberMap(client, "rmsp")).toEqual({
      ok: true,
      areas: [{ code: 3503901, name: "Arujá", band: "< 5" }, { code: 3550308, name: "São Paulo", band: "10–19" }],
    });
    expect(calls.rpc).toEqual(["member_map", { p_map: "rmsp" }]);
    expect(calls.table).toBe("municipalities");
    expect(calls.filters).toEqual([["eq", "metro_region", "rmsp"]]);
  });

  it("os distritos vêm da tabela de distritos da capital", async () => {
    const { client, calls } = fake({ data: [] }, { data: [] });
    await readMemberMap(client, "sp");
    expect(calls.table).toBe("districts");
    expect(calls.filters).toEqual([["eq", "municipality_code", "3550308"]]);
  });

  it("um número no lugar da faixa não passa: a área fica sem faixa", async () => {
    const { client } = fake({ data: [{ area_code: 1, band: "3" }] }, { data: [{ code: 1, name: "X" }] });
    expect(await readMemberMap(client, "rmsp")).toEqual({ ok: true, areas: [{ code: 1, name: "X", band: null }] });
  });

  it("sem permissão (42501) é forbidden; outro erro ou resposta estranha é failed", async () => {
    expect(await readMemberMap(fake({ error: { code: "42501" } }, { data: [] }).client, "rmsp")).toEqual({ ok: false, error: "forbidden" });
    expect(await readMemberMap(fake({ error: { code: "57014" } }, { data: [] }).client, "rmsp")).toEqual({ ok: false, error: "failed" });
    expect(await readMemberMap(fake({ data: [{ area_code: "x" }] }, { data: [] }).client, "rmsp")).toEqual({ ok: false, error: "failed" });
    expect(await readMemberMap(fake({ data: [] }, { error: { code: "x" } }).client, "rmsp")).toEqual({ ok: false, error: "failed" });
  });
});
