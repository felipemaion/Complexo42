import { describe, expect, it, vi } from "vitest";
import type { HouseClient } from "@/modules/houses";

vi.mock("server-only", () => ({}));
const { readPersonHistory } = await import("./history");

const id = "00000000-0000-4000-8000-000000000069";
const spk = "00000000-0000-4000-8000-0000000000aa";
const decrypt = vi.fn(async (value: string) => `nome de ${value}`);

function client(reply: { data?: unknown; error?: unknown }) {
  const calls: unknown[] = [];
  const c: HouseClient = {
    rpc: async (fn, args) => (calls.push([fn, args]), { data: reply.data ?? null, error: reply.error ?? null }),
    from: () => {
      throw new Error("não lê tabela");
    },
  };
  return { c, calls };
}

describe("readPersonHistory (#69)", () => {
  it("recusa id que não é uuid, sem chamar o banco", async () => {
    const { c, calls } = client({ data: [] });
    expect(await readPersonHistory(c, "../etc", decrypt)).toEqual({ ok: false, error: "invalid" });
    expect(calls).toEqual([]);
  });

  it("período no escopo traz unidade, motivo e porta-vozes decifrados; fora do escopo, só as datas", async () => {
    const { c, calls } = client({
      data: [
        { joined_at: "2026-10-01", left_at: "2026-11-01", in_scope: true, unit_name: "Equipe A", left_reason: "moved", spokespersons: [{ profile_id: spk, display_name_enc: "cifra" }] },
        { joined_at: "2026-11-01T03:00:00+00:00", left_at: null, in_scope: false, unit_name: null, left_reason: null, spokespersons: [] },
      ],
    });
    expect(await readPersonHistory(c, id, decrypt)).toEqual({
      ok: true,
      periods: [
        { inScope: true, unit: "Equipe A", joinedAt: "2026-10-01", leftAt: "2026-11-01", reason: "moved", spokespersons: ["nome de cifra"] },
        { inScope: false, joinedOn: "2026-11-01", leftOn: null },
      ],
    });
    expect(calls).toEqual([["person_history", { p_person: id }]]);
  });

  it("defesa em profundidade: fora do escopo não passa nome mesmo se o banco mandasse", async () => {
    const { c } = client({ data: [{ joined_at: "2026-10-01T17:42:13.123+00:00", left_at: "2026-11-02T01:30:00+00:00", in_scope: false, unit_name: "Vazou", left_reason: "moved", spokespersons: [] }] });
    // E só o dia em Brasília, mesmo que o banco mandasse a hora (01:30 UTC de 2/11 ainda é 1/11 em Brasília).
    expect(await readPersonHistory(c, id, decrypt)).toEqual({ ok: true, periods: [{ inScope: false, joinedOn: "2026-10-01", leftOn: "2026-11-01" }] });
  });

  it("nome que não decifra vira nulo; 42501 é forbidden; motivo fora da lista ou resposta estranha é failed", async () => {
    const bad = vi.fn(async () => {
      throw new Error("x");
    });
    const { c } = client({ data: [{ joined_at: "a", left_at: null, in_scope: true, unit_name: "E", left_reason: null, spokespersons: [{ profile_id: spk, display_name_enc: "c" }] }] });
    expect(await readPersonHistory(c, id, bad)).toEqual({ ok: true, periods: [{ inScope: true, unit: "E", joinedAt: "a", leftAt: null, reason: null, spokespersons: [null] }] });
    expect(await readPersonHistory(client({ error: { code: "42501" } }).c, id, decrypt)).toEqual({ ok: false, error: "forbidden" });
    expect(await readPersonHistory(client({ error: { code: "57014" } }).c, id, decrypt)).toEqual({ ok: false, error: "failed" });
    const free = client({ data: [{ joined_at: "a", left_at: "b", in_scope: true, unit_name: "E", left_reason: "saiu chateado", spokespersons: [] }] });
    expect(await readPersonHistory(free.c, id, decrypt)).toEqual({ ok: false, error: "failed" });
  });
});
