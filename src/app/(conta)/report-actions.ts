"use server";
// Envio do "Reportar problema" (#604). Sessão (JWT, R14); o banco decide quem grava e o limite (R15). Não exige a
// casa: o botão também aparece na tela de escolha da casa (ADR 0017).
import { parseProblemReport, PROBLEM_REPORT_FIELDS, sendProblemReport, type FeedbackClient, type ProblemReportState } from "@/modules/feedback";
import { requireUserClientBeforeHouse } from "@/server/auth/session";

export async function sendProblemReportAction(_state: ProblemReportState, formData: FormData): Promise<ProblemReportState> {
  const { client } = await requireUserClientBeforeHouse();
  const raw = formData.get(PROBLEM_REPORT_FIELDS.message);
  const draft = typeof raw === "string" ? raw : "";
  const parsed = parseProblemReport(formData);
  if (!parsed.ok) return { status: "error", error: parsed.error, draft };
  const result = await sendProblemReport(client as unknown as FeedbackClient, parsed.report);
  if (result.status === "done") return { status: "done" };
  const { status: error, ...limit } = result;
  return { status: "error", error, draft, ...limit };
}
