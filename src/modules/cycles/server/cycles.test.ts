// Ciclos no servidor (#607): leitura dos ciclos (RLS) e do estado das janelas (`cycle_admin_state`), e as funções da
// nacional. O cliente é o do JWT de quem está logado (R14); só o código curto do erro sobe (R11).
import { describe, expect, it } from "vitest";
import {
  closeCycle,
  createCycle,
  readCycles,
  readWindowsAdmin,
  reopenCycle,
  setCycleDates,
  setCycleWindow,
  startCycle,
  type CyclesClient,
} from "./cycles";

const ID = "3f1c2b4a-5d6e-4f70-8a9b-0c1d2e3f4a5b";

function fakeClient(result: { data?: unknown; error?: unknown } = {}) {
  const calls: { fn: string; args: Record<string, unknown> }[] = [];
  const reads: unknown[][] = [];
  const response = { data: result.data ?? null, error: result.error ?? null };
  const client: CyclesClient = {
    rpc: (fn, args) => (calls.push({ fn, args }), Promise.resolve(response)),
    from: (table) => ({
      select: (columns) => {
        const query = {
          order: (column: string, options: { ascending: boolean }) => (reads.push([table, columns, column, options]), query),
          then: (resolve: (value: unknown) => unknown) => Promise.resolve(response).then(resolve),
        };
        return query as unknown as ReturnType<ReturnType<CyclesClient["from"]>["select"]>;
      },
    }),
  };
  return { client, calls, reads };
}

describe("readCycles", () => {
  it("lê os ciclos pela RLS, do mais novo para o mais velho", async () => {
    const { client, reads } = fakeClient({
      data: [{ id: ID, number: 2, status: "running", planned_start: "2027-02-01", planned_end: null, started_at: "2027-02-01T12:00:00Z", closed_at: null }],
    });
    const cycles = await readCycles(client);
    expect(cycles).toHaveLength(1);
    expect(cycles[0]).toMatchObject({ number: 2, status: "running", plannedStart: "2027-02-01" });
    expect(reads).toEqual([["cycles", "id,number,status,planned_start,planned_end,started_at,closed_at", "number", { ascending: false }]]);
  });

  it("erro do banco sobe com o código curto", async () => {
    await expect(readCycles(fakeClient({ error: { code: "42501", message: "detalhe" } }).client)).rejects.toThrow("cycles_read_failed:42501");
  });
});

describe("readWindowsAdmin", () => {
  it("lê os modos e o estado pela função da nacional", async () => {
    const { client, calls } = fakeClient({ data: [{ registration_mode: "auto", swap_mode: "closed", registration_open: true, swap_open: false, registration_waiting: 0 }] });
    expect(await readWindowsAdmin(client)).toEqual({ registration: { mode: "auto", open: true }, swap: { mode: "closed", open: false }, registrationWaiting: 0 });
    expect(calls).toEqual([{ fn: "cycle_admin_state", args: {} }]);
  });

  it("erro sobe com o código curto", async () => {
    await expect(readWindowsAdmin(fakeClient({ error: { code: "42501" } }).client)).rejects.toThrow("cycle_admin_state_failed:42501");
  });
});

describe("funções da nacional", () => {
  it("manda ao banco só o pedido", async () => {
    const { client, calls } = fakeClient();
    expect(await createCycle(client, { start: "2027-02-01", end: null })).toEqual({ ok: true });
    expect(await startCycle(client, ID)).toEqual({ ok: true });
    expect(await closeCycle(client, ID)).toEqual({ ok: true });
    expect(await reopenCycle(client, ID)).toEqual({ ok: true });
    expect(await setCycleDates(client, ID, { start: null, end: null })).toEqual({ ok: true });
    expect(await setCycleWindow(client, { kind: "swap", mode: "auto" })).toEqual({ ok: true });
    expect(calls).toEqual([
      { fn: "create_cycle", args: { p_planned_start: "2027-02-01", p_planned_end: null } },
      { fn: "start_cycle", args: { p_cycle: ID } },
      { fn: "close_cycle", args: { p_cycle: ID } },
      { fn: "reopen_cycle", args: { p_cycle: ID } },
      { fn: "set_cycle_dates", args: { p_cycle: ID, p_planned_start: null, p_planned_end: null } },
      { fn: "set_cycle_window", args: { p_kind: "swap", p_mode: "auto" } },
    ]);
  });

  it("a recusa do banco vira o código curto", async () => {
    expect(await startCycle(fakeClient({ error: { code: "C7802", message: "já há um ciclo" } }).client, ID)).toEqual({ ok: false, error: "running_exists" });
    expect(await createCycle(fakeClient({ error: { code: "C7801" } }).client, { start: null, end: null })).toEqual({ ok: false, error: "planned_exists" });
    expect(await reopenCycle(fakeClient({ error: { code: "C7803" } }).client, ID)).toEqual({ ok: false, error: "wrong_state" });
    expect(await setCycleWindow(fakeClient({ error: { code: "42501" } }).client, { kind: "registration", mode: "open" })).toEqual({ ok: false, error: "forbidden" });
  });
});
