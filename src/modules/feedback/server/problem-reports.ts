// "Reportar problema" (#604) no servidor. JWT da pessoa (R14): quem grava e quem lê é decidido pela RLS. A mensagem
// nunca vai para log (R11): só o código do erro.
import "server-only";
import { z } from "zod";
import { decryptField } from "@/server/crypto";
import { log as appLog, type Logger } from "@/server/log";
import type { ProblemReport, QueueCursor, QueueQuery } from "../domain/problem-report";

type Result = PromiseLike<{ data: unknown; error: { code?: string; details?: string } | null }>;
export type FeedbackClient = {
  from(table: "problem_reports"): {
    insert(row: ProblemReport): Result;
    update(row: { status: ProblemReportStatus }): { eq(column: "id", value: string): { select(columns: "id"): Result } };
  };
  rpc(name: "problem_report_queue" | "can_read_problem_reports", args?: Record<string, unknown>): Result;
};

export type ProblemReportStatus = "new" | "handled";
export type QueuedReport = {
  id: string;
  author: string | null;
  route: string;
  message: string;
  status: ProblemReportStatus;
  createdAt: string;
};
type Deps = { log: Logger; decrypt: typeof decryptField };
const defaultDeps: Deps = { log: appLog, decrypt: decryptField };

const errorCode = (error: { code?: string }) => error.code?.slice(0, 16) ?? "unknown";

export type SendResult = { status: "done" } | { status: "failed" } | { status: "rate_limited"; retryInMinutes?: number };

// No limite, o DETAIL do gatilho traz os minutos que faltam (1 a 60). Qualquer outra coisa é ignorada.
const minutesSchema = z.coerce.number().int().min(1).max(60);

export async function sendProblemReport(client: FeedbackClient, report: ProblemReport, deps: Deps = defaultDeps): Promise<SendResult> {
  const { error } = await client.from("problem_reports").insert(report);
  if (!error) return { status: "done" };
  if (error.code === "54000") {
    const minutes = minutesSchema.safeParse(error.details);
    return { status: "rate_limited", ...(minutes.success ? { retryInMinutes: minutes.data } : {}) };
  }
  deps.log.error("problem_report_failed", { reason: errorCode(error) });
  return { status: "failed" };
}

/** Só conforto para mostrar o link e a página (R15). Erro de consulta: esconde (falha fechada). */
export async function canReadProblemReports(client: FeedbackClient): Promise<boolean> {
  const { data, error } = await client.rpc("can_read_problem_reports");
  return !error && data === true;
}

const rowsSchema = z.array(
  z.object({
    id: z.uuid(),
    reporter_id: z.uuid(),
    display_name_enc: z.string().nullable(),
    route: z.string(),
    message: z.string(),
    status: z.enum(["new", "handled"]),
    created_at: z.string(),
  }),
);

const pageSize = 20;
export type ReportPage = { reports: QueuedReport[]; next: QueueCursor | null };

/** Uma página da fila, os novos primeiro. Erro de leitura é erro na tela, nunca fila vazia. */
export async function readProblemReportQueue(client: FeedbackClient, { filters, cursor }: QueueQuery, deps: Deps = defaultDeps, now = new Date()): Promise<ReportPage> {
  const { data, error } = await client.rpc("problem_report_queue", {
    p_status: filters.status,
    p_since: filters.days === null ? null : new Date(now.getTime() - filters.days * 86_400_000).toISOString(),
    p_after_handled: cursor?.handled ?? null,
    p_after_created: cursor?.createdAt ?? null,
    p_after_id: cursor?.id ?? null,
    // Uma a mais: é o que diz se há próxima página.
    p_limit: pageSize + 1,
  });
  if (error) {
    deps.log.error("problem_report_queue_failed", { reason: errorCode(error) });
    throw new Error("problem_report_queue_failed");
  }
  const rows = rowsSchema.parse(data);
  const shown = rows.slice(0, pageSize);
  const last = rows.length > pageSize ? shown.at(-1) : undefined;
  const reports = await Promise.all(
    shown.map(async (row) => ({
      id: row.id,
      author: row.display_name_enc
        ? await deps.decrypt(row.display_name_enc, { table: "profiles", column: "display_name_enc", rowId: row.reporter_id }).catch(() => {
            deps.log.warn("problem_report_decrypt_failed");
            return null;
          })
        : null,
      route: row.route,
      message: row.message,
      status: row.status,
      createdAt: row.created_at,
    })),
  );
  return { reports, next: last ? { handled: last.status === "handled", createdAt: last.created_at, id: last.id } : null };
}

/** `false` quando nada mudou (sem permissão, a RLS não acha a linha) ou a gravação falhou. */
export async function setProblemReportStatus(
  client: FeedbackClient,
  input: { id: unknown; status: unknown },
  deps: Deps = defaultDeps,
): Promise<boolean> {
  const parsed = z.object({ id: z.uuid(), status: z.enum(["new", "handled"]) }).safeParse(input);
  if (!parsed.success) return false;
  const { data, error } = await client.from("problem_reports").update({ status: parsed.data.status }).eq("id", parsed.data.id).select("id");
  if (error) {
    deps.log.error("problem_report_update_failed", { reason: errorCode(error) });
    return false;
  }
  return Array.isArray(data) && data.length === 1;
}
