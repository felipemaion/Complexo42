// Denúncias na coordenação (ADR 0023 §9). Cliente com o JWT de quem está logado (R14): quem pode listar, abrir e
// encerrar é o banco que decide, e cada abertura fica auditada lá. Nada daqui escreve texto ou nome em log (R11).
import "server-only";
import { z } from "zod";
import type { ReportOutcome, ReportReason } from "../domain/message";
import { defaultDeps, errorCode, openBody, openName, type MessagesClient, type Outcome } from "./messages";

type Deps = Pick<typeof defaultDeps, "decrypt" | "log">;

const reportRows = z.array(
  z.object({
    id: z.string(),
    reason: z.enum(["harassment", "threat", "spam", "other"]).nullable(),
    about_message: z.boolean(),
    created_at: z.string(),
    reporter_id: z.string().nullable(),
    reporter_name_enc: z.string().nullable(),
    reported_id: z.string().nullable(),
    reported_name_enc: z.string().nullable(),
  }),
);

/** Nulo: conta excluída. */
type Person = { id: string; name: string | null } | null;
export type Report = { id: string; reason: ReportReason | null; aboutMessage: boolean; at: string; reporter: Person; reported: Person };

/** As denúncias abertas que quem pede pode abrir. Nulo se a leitura falhou. */
export async function readReports(client: MessagesClient, deps: Deps = defaultDeps): Promise<Report[] | null> {
  const { data, error } = await client.rpc("message_reports_to_review");
  const rows = reportRows.safeParse(data);
  if (error || !rows.success) {
    deps.log.error("message_reports_failed", { reason: error ? errorCode(error) : "shape" });
    return null;
  }
  const person = async (id: string | null, name: string | null): Promise<Person> =>
    id === null ? null : { id, name: await openName(name, id, deps as typeof defaultDeps) };
  return Promise.all(
    rows.data.map(async (row) => ({
      id: row.id,
      reason: row.reason,
      aboutMessage: row.about_message,
      at: row.created_at,
      reporter: await person(row.reporter_id, row.reporter_name_enc),
      reported: await person(row.reported_id, row.reported_name_enc),
    })),
  );
}

/** [id, quem mandou, texto cifrado, quando]; `about` é a mensagem denunciada. */
const openedShape = z.object({
  about: z.string().nullable(),
  messages: z.array(z.tuple([z.string(), z.string().nullable(), z.string().nullable(), z.string()])),
});

export type OpenedMessage = { id: string; author: "reporter" | "reported" | "gone"; text: string | null; at: string; reported: boolean };
export type Opened = { status: "open"; messages: OpenedMessage[] } | { status: "error"; error: "unavailable" | "failed" };

export async function openReportedConversation(
  client: MessagesClient,
  report: { id: string; reporterId: string | null; reportedId: string | null },
  reason: ReportReason,
  deps: Deps = defaultDeps,
): Promise<Opened> {
  const { data, error } = await client.rpc("open_reported_conversation", { p_report: report.id, p_reason: reason });
  const opened = openedShape.safeParse(data);
  if (error || !opened.success) {
    if (error?.code === "PT422") return { status: "error", error: "unavailable" };
    deps.log.error("message_report_open_failed", { reason: error ? errorCode(error) : "shape" });
    return { status: "error", error: "failed" };
  }
  const messages = await Promise.all(
    opened.data.messages.map(async ([id, sender, body, at]): Promise<OpenedMessage> => ({
      id,
      author: sender === null ? "gone" : sender === report.reporterId ? "reporter" : "reported",
      text: await openBody(body, id, deps as typeof defaultDeps),
      at,
      reported: id === opened.data.about,
    })),
  );
  return { status: "open", messages };
}

export async function resolveReport(client: MessagesClient, report: string, outcome: ReportOutcome, deps: Deps = defaultDeps): Promise<Outcome> {
  const { error } = await client.rpc("resolve_message_report", { p_report: report, p_outcome: outcome });
  if (!error) return { status: "done" };
  if (error.code === "PT422") return { status: "error", error: "unavailable" };
  deps.log.error("message_report_resolve_failed", { reason: errorCode(error) });
  return { status: "error", error: "failed" };
}
