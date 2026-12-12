// "Reportar problema" (#604). Regras puras: o que se guarda da tela e a validação do formulário. O banco confere de
// novo (RLS, tamanho, limite de envios).
import { z } from "zod";

export const problemReportMaxLength = 1000;
const routeMaxLength = 200;

/** Nomes dos campos do formulário. */
export const PROBLEM_REPORT_FIELDS = { route: "rota", message: "mensagem" } as const;
/** A fila de triagem (só o tech_admin). */
export const PROBLEM_REPORTS_PATH = "/conta/relatos";

export type ProblemReport = { route: string; message: string };
export type ProblemReportError = "invalid" | "rate_limited" | "failed";
export type ProblemReportState =
  | { status: "idle" }
  | { status: "done" }
  /** `retryInMinutes`: só no limite, quando o banco informa quanto falta. */
  | { status: "error"; error: ProblemReportError; draft: string; retryInMinutes?: number };

// Um trecho que identifica alguém ou é credencial: uuid, e-mail ou um código longo com dígito (token).
const identifier = /^(?:[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}|.*(?:@|%40).*|(?=.*\d)[A-Za-z0-9_.~=-]{20,})$/i;

/** Só o caminho, sem query string, fragmento nem identificadores. `null` se não for um caminho do app. */
export function sanitizeRoute(raw: unknown): string | null {
  if (typeof raw !== "string") return null;
  const path = raw.split(/[?#]/, 1)[0] ?? "";
  if (!path.startsWith("/") || path.startsWith("//")) return null;
  const clean = path
    .split("/")
    .map((segment) => (identifier.test(segment) ? "[id]" : segment))
    .join("/");
  return clean.length <= routeMaxLength ? clean : null;
}

const formSchema = z.object({
  route: z.string().max(2000),
  message: z.string().trim().min(1).max(problemReportMaxLength),
});

export function parseProblemReport(formData: FormData): { ok: true; report: ProblemReport } | { ok: false; error: "invalid" } {
  const parsed = formSchema.safeParse({
    route: formData.get(PROBLEM_REPORT_FIELDS.route),
    message: formData.get(PROBLEM_REPORT_FIELDS.message),
  });
  const route = parsed.success ? sanitizeRoute(parsed.data.route) : null;
  if (!parsed.success || route === null) return { ok: false, error: "invalid" };
  return { ok: true, report: { route, message: parsed.data.message } };
}

// Filtro e posição da fila (#627). Vão no endereço, para a fila filtrada ser compartilhável; nada ali identifica alguém.
export const problemReportPeriods = [7, 30, 90] as const;
export type QueueFilters = { status: "new" | "handled" | null; days: (typeof problemReportPeriods)[number] | null };
/** O último relato mostrado: a página seguinte começa depois dele (paginação por chave). */
export type QueueCursor = { handled: boolean; createdAt: string; id: string };
export type QueueQuery = { filters: QueueFilters; cursor: QueueCursor | null };

/** Valores de `estado` no endereço. */
export const QUEUE_STATUS_WORDS = { new: "novo", handled: "tratado" } as const;
const statusOf = (word: unknown) => (word === QUEUE_STATUS_WORDS.new ? "new" : word === QUEUE_STATUS_WORDS.handled ? "handled" : null);
const cursorSchema = z.object({ createdAt: z.iso.datetime({ offset: true }), id: z.uuid(), group: z.enum(["novo", "tratado"]) });

/** O que não se entende é ignorado: um endereço estragado mostra a fila sem aquele filtro. */
export function parseQueueQuery(params: Readonly<Record<string, string | string[] | undefined>>): QueueQuery {
  const cursor = cursorSchema.safeParse({ createdAt: params.apos, id: params.apos_id, group: params.apos_estado });
  return {
    filters: { status: statusOf(params.estado), days: problemReportPeriods.find((days) => String(days) === params.periodo) ?? null },
    cursor: cursor.success ? { handled: cursor.data.group === QUEUE_STATUS_WORDS.handled, createdAt: cursor.data.createdAt, id: cursor.data.id } : null,
  };
}

export function queueHref({ filters, cursor }: QueueQuery, extra: Record<string, string> = {}): string {
  const query = new URLSearchParams();
  if (filters.status) query.set("estado", QUEUE_STATUS_WORDS[filters.status]);
  if (filters.days) query.set("periodo", String(filters.days));
  if (cursor) {
    query.set("apos", cursor.createdAt);
    query.set("apos_id", cursor.id);
    query.set("apos_estado", QUEUE_STATUS_WORDS[cursor.handled ? "handled" : "new"]);
  }
  for (const [key, value] of Object.entries(extra)) query.set(key, value);
  const text = query.toString();
  return text ? `${PROBLEM_REPORTS_PATH}?${text}` : PROBLEM_REPORTS_PATH;
}
