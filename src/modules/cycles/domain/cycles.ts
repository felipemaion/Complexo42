// Ciclos (#607, ADR 0016): o que a tela da coordenação nacional lê e envia. Quem decide é o banco
// (`create_cycle`, `start_cycle`, `close_cycle`, `reopen_cycle`, `set_cycle_dates`, `set_cycle_window`); aqui só a
// forma dos dados, a leitura dos formulários e as datas das janelas automáticas, para a tela mostrar.
import { z } from "zod";
import { lookupOwn } from "@/lib/lookup-own";

export const CYCLE_STATUSES = ["planned", "running", "closed"] as const;
export type CycleStatus = (typeof CYCLE_STATUSES)[number];

export const WINDOW_KINDS = ["registration", "swap"] as const;
export type WindowKind = (typeof WINDOW_KINDS)[number];
export const WINDOW_MODES = ["auto", "open", "closed"] as const;
export type WindowMode = (typeof WINDOW_MODES)[number];

/** Os campos dos formulários da tela. */
export const CYCLE_FIELDS = { cycle: "ciclo", start: "inicio", end: "fim", kind: "janela", mode: "modo" } as const;

export type Cycle = {
  id: string;
  number: number;
  status: CycleStatus;
  /** Dia (AAAA-MM-DD) ou nulo: o calendário é opcional. */
  plannedStart: string | null;
  plannedEnd: string | null;
  startedAt: string | null;
  closedAt: string | null;
};

export type WindowState = { mode: WindowMode; open: boolean };
/** `registrationWaiting`: quantas pessoas da lista de autorizados esperam só o cadastro abrir (#701). */
export type WindowsAdmin = Record<WindowKind, WindowState> & { registrationWaiting: number };

export type CycleError = "invalid" | "forbidden" | "planned_exists" | "running_exists" | "wrong_state" | "failed";

const day = z.string().regex(/^\d{4}-\d{2}-\d{2}$/);

const cycleRows = z.array(
  z.object({
    id: z.string(),
    number: z.number().int().positive(),
    status: z.enum(CYCLE_STATUSES),
    planned_start: day.nullable(),
    planned_end: day.nullable(),
    started_at: z.string().nullable(),
    closed_at: z.string().nullable(),
  }),
);

export function parseCycleRows(raw: unknown): Cycle[] {
  return cycleRows.parse(raw).map((row) => ({
    id: row.id,
    number: row.number,
    status: row.status,
    plannedStart: row.planned_start,
    plannedEnd: row.planned_end,
    startedAt: row.started_at,
    closedAt: row.closed_at,
  }));
}

export type CyclesView = { running: Cycle | null; planned: Cycle | null; lastClosed: Cycle | null; canReopen: boolean };

/** O em andamento, o planejado e o último fechado (o de maior número), e se dá para reabrir: só sem outro em andamento. */
export function cyclesView(cycles: readonly Cycle[]): CyclesView {
  const running = cycles.find((c) => c.status === "running") ?? null;
  const planned = cycles.find((c) => c.status === "planned") ?? null;
  const lastClosed = cycles.filter((c) => c.status === "closed").reduce<Cycle | null>((last, c) => (last && last.number > c.number ? last : c), null);
  return { running, planned, lastClosed, canReopen: lastClosed !== null && running === null };
}

const adminRows = z.array(
  z.object({
    registration_mode: z.enum(WINDOW_MODES),
    swap_mode: z.enum(WINDOW_MODES),
    registration_open: z.boolean(),
    swap_open: z.boolean(),
    registration_waiting: z.number().int().nonnegative(),
  }),
);

export function parseWindowsAdmin(raw: unknown): WindowsAdmin | null {
  const [row] = adminRows.parse(raw);
  if (!row) return null;
  return {
    registration: { mode: row.registration_mode, open: row.registration_open },
    swap: { mode: row.swap_mode, open: row.swap_open },
    registrationWaiting: row.registration_waiting,
  };
}

const ERRORS: Record<string, CycleError> = {
  "42501": "forbidden",
  "22023": "invalid",
  C7801: "planned_exists",
  C7802: "running_exists",
  C7803: "wrong_state",
};

/** Só o código curto sobe (R11): o texto do banco fica no banco. */
export function cycleErrorOf(error: unknown): CycleError {
  const code = typeof error === "object" && error !== null && "code" in error ? String((error as { code: unknown }).code) : "";
  return lookupOwn(ERRORS, code) ?? "failed";
}

/** Dia válido no calendário (recusa 30/02), no formato do campo de data (AAAA-MM-DD). */
function validDay(value: string): boolean {
  if (!day.safeParse(value).success) return false;
  const date = new Date(`${value}T00:00:00Z`);
  return !Number.isNaN(date.getTime()) && date.toISOString().slice(0, 10) === value;
}

function optionalDay(form: FormData, field: string): string | null | undefined {
  const value = form.get(field);
  if (value === null || value === "") return null;
  return typeof value === "string" && validDay(value) ? value : undefined;
}

/** As datas previstas (opcionais). Nulo: alguma data inválida, ou o fim não vem depois do início. */
export function parseDatesForm(form: FormData): { start: string | null; end: string | null } | null {
  const start = optionalDay(form, CYCLE_FIELDS.start);
  const end = optionalDay(form, CYCLE_FIELDS.end);
  if (start === undefined || end === undefined) return null;
  if (start !== null && end !== null && end <= start) return null;
  return { start, end };
}

export function parseCycleId(form: FormData): string | null {
  const parsed = z.string().uuid().safeParse(form.get(CYCLE_FIELDS.cycle));
  return parsed.success ? parsed.data : null;
}

export function parseWindowForm(form: FormData): { kind: WindowKind; mode: WindowMode } | null {
  const parsed = z
    .object({ kind: z.enum(WINDOW_KINDS), mode: z.enum(WINDOW_MODES) })
    .safeParse({ kind: form.get(CYCLE_FIELDS.kind), mode: form.get(CYCLE_FIELDS.mode) });
  return parsed.success ? parsed.data : null;
}

function addDays(value: string, days: number): string {
  const date = new Date(`${value}T00:00:00Z`);
  date.setUTCDate(date.getUTCDate() + days);
  return date.toISOString().slice(0, 10);
}

/** Um mês antes, no mesmo dia; se o mês de antes é mais curto, o último dia dele (como `date - interval '1 month'`). */
function monthBefore(value: string): string {
  const [year, month, dayOfMonth] = value.split("-").map(Number) as [number, number, number];
  const lastDay = new Date(Date.UTC(year, month - 1, 0)).getUTCDate();
  const date = new Date(Date.UTC(year, month - 2, Math.min(dayOfMonth, lastDay)));
  return date.toISOString().slice(0, 10);
}

/** As datas das janelas automáticas a partir do início previsto: o mesmo cálculo do banco (`app.registration_open`, `app.swap_window_open`). */
export function autoWindowDates(plannedStart: string): { registrationFrom: string; swapFrom: string; swapTo: string } {
  return { registrationFrom: monthBefore(plannedStart), swapFrom: addDays(plannedStart, -7), swapTo: addDays(plannedStart, 7) };
}

export type WindowNote =
  | { kind: "manual" | "running" | "late" | "no_date" | "past" }
  | { kind: "until" | "opens"; date: string };

/**
 * Por que a janela está aberta ou fechada, para a nacional ler num relance. No automático, o cadastro fica aberto com um
 * ciclo em andamento e, sem ele, segue o início previsto do próximo (`late`: a data passou e o ciclo não foi iniciado,
 * #701); a troca segue as datas do próximo ciclo ou, sem elas, do em andamento. O estado (`open`) é o do banco.
 */
export function windowNoteOf(kind: WindowKind, state: WindowState, view: Pick<CyclesView, "running" | "planned">, today: string): WindowNote {
  if (state.mode !== "auto") return { kind: "manual" };
  if (kind === "registration" && view.running) return { kind: "running" };
  const start = view.planned?.plannedStart ?? (kind === "swap" ? view.running?.plannedStart : null) ?? null;
  if (start === null) return { kind: "no_date" };
  const dates = autoWindowDates(start);
  const [from, to] = kind === "swap" ? [dates.swapFrom, dates.swapTo] : [dates.registrationFrom, start];
  if (state.open) return { kind: "until", date: to };
  if (today < from) return { kind: "opens", date: from };
  return { kind: kind === "registration" ? "late" : "past" };
}

/** AAAA-MM-DD → DD/MM/AAAA, sem fuso (é um dia, não um instante). */
export function formatDay(value: string): string {
  const [year, month, dayOfMonth] = value.split("-");
  return `${dayOfMonth}/${month}/${year}`;
}
