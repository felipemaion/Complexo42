"use server";
// Triagem dos relatos (#604). Só composição: sessão (JWT, R14) e o serviço do módulo; a RLS decide quem marca (R15).
import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { PROBLEM_REPORTS_PATH, setProblemReportStatus, type FeedbackClient } from "@/modules/feedback";
import { requireUserClient } from "@/server/auth/session";

export async function setProblemReportStatusAction(formData: FormData): Promise<void> {
  const { client } = await requireUserClient();
  const ok = await setProblemReportStatus(client as unknown as FeedbackClient, { id: formData.get("id"), status: formData.get("estado") });
  revalidatePath(PROBLEM_REPORTS_PATH);
  // O aviso volta na própria fila: o cartão muda de lugar, então a pessoa precisa saber o que aconteceu.
  const outcome = !ok ? "erro" : formData.get("estado") === "handled" ? "tratado" : "novo";
  redirect(`${PROBLEM_REPORTS_PATH}?feito=${outcome}`);
}
