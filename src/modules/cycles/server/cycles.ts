// Ciclos no servidor (#607, ADR 0016). Tudo com o cliente do JWT de quem está logado (R14): os ciclos
// pela RLS (todo membro lê número, estado e datas) e as funções do banco, que conferem que quem chama é a coordenação
// nacional (R15) e auditam. Só o código curto do erro sobe (R11).
import "server-only";
import {
  cycleErrorOf,
  parseCycleRows,
  parseWindowsAdmin,
  type Cycle,
  type CycleError,
  type WindowKind,
  type WindowMode,
  type WindowsAdmin,
} from "../domain/cycles";

type Response = { data: unknown; error: unknown };
type CyclesQuery = PromiseLike<Response> & { order(column: string, options: { ascending: boolean }): CyclesQuery };

/** O subconjunto do cliente do Supabase que este módulo usa: o do servidor, com o JWT de quem está logado. */
export type CyclesClient = {
  rpc(fn: string, args: Record<string, unknown>): PromiseLike<Response>;
  from(table: string): { select(columns: string): CyclesQuery };
};

export type CycleResult = { ok: true } | { ok: false; error: CycleError };

const codeOf = (error: unknown) =>
  typeof error === "object" && error !== null && "code" in error ? String((error as { code: unknown }).code) : "unknown";

export async function readCycles(client: CyclesClient): Promise<Cycle[]> {
  const { data, error } = await client
    .from("cycles")
    .select("id,number,status,planned_start,planned_end,started_at,closed_at")
    .order("number", { ascending: false });
  if (error) throw new Error(`cycles_read_failed:${codeOf(error)}`);
  return parseCycleRows(data ?? []);
}

/** Os modos e o estado calculado das janelas; só a nacional (os outros recebem erro do banco). */
export async function readWindowsAdmin(client: CyclesClient): Promise<WindowsAdmin | null> {
  const { data, error } = await client.rpc("cycle_admin_state", {});
  if (error) throw new Error(`cycle_admin_state_failed:${codeOf(error)}`);
  return parseWindowsAdmin(data ?? []);
}

async function call(client: CyclesClient, fn: string, args: Record<string, unknown>): Promise<CycleResult> {
  const { error } = await client.rpc(fn, args);
  return error ? { ok: false, error: cycleErrorOf(error) } : { ok: true };
}

type Dates = { start: string | null; end: string | null };

export const createCycle = (client: CyclesClient, dates: Dates) =>
  call(client, "create_cycle", { p_planned_start: dates.start, p_planned_end: dates.end });
export const startCycle = (client: CyclesClient, id: string) => call(client, "start_cycle", { p_cycle: id });
export const closeCycle = (client: CyclesClient, id: string) => call(client, "close_cycle", { p_cycle: id });
export const reopenCycle = (client: CyclesClient, id: string) => call(client, "reopen_cycle", { p_cycle: id });
export const setCycleDates = (client: CyclesClient, id: string, dates: Dates) =>
  call(client, "set_cycle_dates", { p_cycle: id, p_planned_start: dates.start, p_planned_end: dates.end });
export const setCycleWindow = (client: CyclesClient, window: { kind: WindowKind; mode: WindowMode }) =>
  call(client, "set_cycle_window", { p_kind: window.kind, p_mode: window.mode });
