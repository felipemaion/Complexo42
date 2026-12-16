import { describe, expect, it, vi } from "vitest";
import type { HouseClient } from "@/modules/houses";

vi.mock("server-only", () => ({}));
const { cancelTeamSwap, decideTeamSwap, readMyTeamSwap, readTeamSwapQueue, requestTeamSwap } = await import("./team-swap");

const TEAM = "11111111-1111-4111-8111-111111111111";
const OTHER = "22222222-2222-4222-8222-222222222222";
const REQUEST = "33333333-3333-4333-8333-333333333333";
const PERSON = "44444444-4444-4444-8444-444444444444";

type HouseQuery = ReturnType<ReturnType<HouseClient["from"]>["select"]>;
type Reply = { data?: unknown; error?: unknown };
function fake(rpc: Reply = {}, tables: Record<string, Reply> = {}) {
  const rpcCalls: { fn: string; args: Record<string, unknown> }[] = [];
  const reads: { table: string; filters: unknown[][] }[] = [];
  const client: HouseClient = {
    rpc: (fn, args) => {
      rpcCalls.push({ fn, args });
      const reply = { data: rpc.data ?? null, error: rpc.error ?? null };
      // Como o PostgREST: no máximo 1000 por resposta, sem aviso; `range` pede a fatia.
      const slice = (from: number, to: number) => ({ ...reply, data: Array.isArray(reply.data) ? reply.data.slice(from, Math.min(to + 1, from + 1000)) : reply.data });
      return { range: async (from: number, to: number) => slice(from, to), then: (resolve, reject) => Promise.resolve(slice(0, 999)).then(resolve, reject) };
    },
    from: (table) => ({
      select: () => {
        const filters: unknown[][] = [];
        reads.push({ table, filters });
        const reply = { data: tables[table]?.data ?? null, error: tables[table]?.error ?? null };
        const query: HouseQuery = {
          eq: (...a) => (filters.push(["eq", ...a]), query),
          is: (...a) => (filters.push(["is", ...a]), query),
          not: (...a) => (filters.push(["not", ...a]), query),
          neq: (...a) => (filters.push(["neq", ...a]), query),
          in: (...a) => (filters.push(["in", ...a]), query),
          order: (...a) => (filters.push(["order", ...a]), query),
          limit: (...a) => (filters.push(["limit", ...a]), query),
          maybeSingle: async () => reply,
          // oxlint-disable-next-line unicorn/no-thenable
          then: (resolve, reject) => Promise.resolve(reply).then(resolve, reject),
        };
        return query;
      },
    }),
  };
  return { client, rpcCalls, reads };
}

const swap = { window_open: true, window_until: null, team: { id: TEAM, name: "Equipe A1" }, options: [], request: null };

describe("readMyTeamSwap", () => {
  it("lê o estado do membro", async () => {
    const { client, rpcCalls } = fake({ data: swap });
    expect(await readMyTeamSwap(client)).toEqual({
      ok: true,
      swap: { windowOpen: true, windowUntil: null, team: { id: TEAM, name: "Equipe A1" }, options: [], request: null },
    });
    expect(rpcCalls).toEqual([{ fn: "my_team_swap", args: {} }]);
  });

  it("nulo do banco (não é membro ativo) e erro", async () => {
    expect(await readMyTeamSwap(fake({ data: null }).client)).toEqual({ ok: true, swap: null });
    expect(await readMyTeamSwap(fake({ error: { code: "XX000" } }).client)).toEqual({ ok: false });
    expect(await readMyTeamSwap(fake({ data: { window_open: 1 } }).client)).toEqual({ ok: false });
  });
});

describe("requestTeamSwap e cancelTeamSwap", () => {
  it("pede uma equipe ou qualquer outra", async () => {
    const one = fake({ data: REQUEST });
    expect(await requestTeamSwap(one.client, OTHER)).toEqual({ ok: true });
    expect(one.rpcCalls).toEqual([{ fn: "request_team_swap", args: { p_to_team: OTHER } }]);
    const any = fake({ data: REQUEST });
    expect(await requestTeamSwap(any.client, null)).toEqual({ ok: true });
    expect(any.rpcCalls).toEqual([{ fn: "request_team_swap", args: { p_to_team: null } }]);
  });

  it("id inválido não chega ao banco", async () => {
    const { client, rpcCalls } = fake();
    expect(await requestTeamSwap(client, "x")).toEqual({ ok: false, error: "invalid" });
    expect(rpcCalls).toEqual([]);
  });

  it("os motivos do banco", async () => {
    expect(await requestTeamSwap(fake({ error: { code: "C7605" } }).client, null)).toEqual({ ok: false, error: "window_closed" });
    expect(await requestTeamSwap(fake({ error: { code: "PT409" } }).client, null)).toEqual({ ok: false, error: "exists" });
    expect(await requestTeamSwap(fake({ error: { code: "PT422" } }).client, null)).toEqual({ ok: false, error: "unavailable" });
  });

  it("desiste", async () => {
    const { client, rpcCalls } = fake();
    expect(await cancelTeamSwap(client)).toEqual({ ok: true });
    expect(rpcCalls).toEqual([{ fn: "cancel_team_swap", args: {} }]);
    expect(await cancelTeamSwap(fake({ error: { code: "PT422" } }).client)).toEqual({ ok: false, error: "unavailable" });
  });
});

describe("readTeamSwapQueue", () => {
  const row = {
    id: REQUEST,
    profile_id: PERSON,
    from_team_id: TEAM,
    from_team_name: "Equipe A1",
    to_team_id: OTHER,
    to_team_name: "Equipe A2",
    created_at: "2026-12-12T13:00:00+00:00",
  };
  const decrypt = vi.fn(async (value: string) => `nome de ${value}`);

  it("a fila com o nome decifrado de cada pessoa", async () => {
    const { client, reads } = fake({ data: [row] }, { profiles: { data: [{ id: PERSON, display_name_enc: "cifra" }] } });
    expect(await readTeamSwapQueue(client, decrypt)).toEqual([
      { id: REQUEST, profileId: PERSON, fromTeamId: TEAM, fromTeamName: "Equipe A1", toTeamId: OTHER, toTeamName: "Equipe A2", createdAt: row.created_at, name: "nome de cifra" },
    ]);
    expect(reads).toEqual([{ table: "profiles", filters: [["in", "id", [PERSON]]] }]);
    expect(decrypt).toHaveBeenCalledWith("cifra", { table: "profiles", column: "display_name_enc", rowId: PERSON });
  });

  it("fila vazia não lê nomes; nome ilegível fica nulo", async () => {
    const empty = fake({ data: [] });
    expect(await readTeamSwapQueue(empty.client, decrypt)).toEqual([]);
    expect(empty.reads).toEqual([]);
    const broken = fake({ data: [row] }, { profiles: { data: [{ id: PERSON, display_name_enc: "cifra" }] } });
    expect(await readTeamSwapQueue(broken.client, async () => Promise.reject(new Error("chave")))).toMatchObject([{ name: null }]);
  });

  it("lê a fila por páginas e os nomes em lotes: com mais de 1000 pedidos, nenhum some (#685)", async () => {
    const people = Array.from({ length: 1500 }, (_, n) => `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`);
    const rows = people.map((id) => ({ ...row, id: id.replace("8000", "9000"), profile_id: id }));
    const { client, reads } = fake({ data: rows }, { profiles: { data: people.map((id) => ({ id, display_name_enc: null })) } });
    expect(await readTeamSwapQueue(client, decrypt)).toHaveLength(1500);
    const lots = reads.map((read) => (read.filters.find(([step]) => step === "in")?.[2] as string[]).length);
    expect(Math.max(...lots)).toBeLessThanOrEqual(100);
    expect(lots.reduce((a, b) => a + b, 0)).toBe(1500);
  });

  it("erro na fila ou nos nomes: nulo", async () => {
    expect(await readTeamSwapQueue(fake({ error: { code: "XX000" } }).client, decrypt)).toBeNull();
    expect(await readTeamSwapQueue(fake({ data: [row] }, { profiles: { error: { code: "XX000" } } }).client, decrypt)).toBeNull();
  });
});

describe("decideTeamSwap", () => {
  it("manda a decisão como o banco espera", async () => {
    const move = fake();
    expect(await decideTeamSwap(move.client, { requestId: REQUEST, action: "move", teamId: OTHER })).toEqual({ ok: true });
    expect(move.rpcCalls).toEqual([{ fn: "decide_team_swap", args: { p_request: REQUEST, p_action: "move", p_team: OTHER } }]);
    const refuse = fake();
    expect(await decideTeamSwap(refuse.client, { requestId: REQUEST, action: "refuse", teamId: null })).toEqual({ ok: true });
    expect(refuse.rpcCalls).toEqual([{ fn: "decide_team_swap", args: { p_request: REQUEST, p_action: "refuse", p_team: null } }]);
  });

  it("os motivos do banco: já decidido é `closed`", async () => {
    const decision = { requestId: REQUEST, action: "approve", teamId: null } as const;
    expect(await decideTeamSwap(fake({ error: { code: "PT409" } }).client, decision)).toEqual({ ok: false, error: "closed" });
    expect(await decideTeamSwap(fake({ error: { code: "PT422" } }).client, decision)).toEqual({ ok: false, error: "unavailable" });
    expect(await decideTeamSwap(fake({ error: { code: "C7605" } }).client, decision)).toEqual({ ok: false, error: "window_closed" });
  });
});
