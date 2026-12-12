"use server";
// Envio do "Reportar problema" (#604). Sessão (JWT, R14); o banco decide quem grava e o limite (R15). Não exige a
// casa: o botão também aparece na tela de escolha da casa (ADR 0017).
import { cookies } from "next/headers";
import {
  parseProblemReport,
  PROBLEM_REPORT_FIELDS,
  problemReportsPerHour,
  recentSends,
  retryInMinutes,
  sendProblemReport,
  type FeedbackClient,
  type ProblemReportState,
} from "@/modules/feedback";
import { requireUserClientBeforeHouse } from "@/server/auth/session";

// Só os horários dos envios deste navegador, para dizer quando tentar de novo (a pessoa não lê os próprios relatos).
const SENT_AT_COOKIE = "report_sent_at";

export async function sendProblemReportAction(_state: ProblemReportState, formData: FormData): Promise<ProblemReportState> {
  const { client } = await requireUserClientBeforeHouse();
  const raw = formData.get(PROBLEM_REPORT_FIELDS.message);
  const draft = typeof raw === "string" ? raw : "";
  const parsed = parseProblemReport(formData);
  if (!parsed.ok) return { status: "error", error: parsed.error, draft };
  const result = await sendProblemReport(client as unknown as FeedbackClient, parsed.report);
  const store = await cookies();
  const now = Date.now();
  const sentAt = recentSends((store.get(SENT_AT_COOKIE)?.value ?? "").split(".").map(Number), now);
  if (result === "done") {
    store.set(SENT_AT_COOKIE, [...sentAt, now].slice(-problemReportsPerHour).join("."), { httpOnly: true, sameSite: "lax", secure: process.env.NODE_ENV === "production", maxAge: 3600, path: "/" });
    return { status: "done" };
  }
  const minutes = result === "rate_limited" ? retryInMinutes(sentAt, now) : null;
  return { status: "error", error: result, draft, ...(minutes === null ? {} : { retryInMinutes: minutes }) };
}
