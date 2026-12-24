"use server";
// Cursos da casa (#740, ADR 0026). Só composição: sessão (JWT, R14), o formulário conferido e a função do banco, que
// decide quem pode (R15) e grava a trilha. Nada do que a pessoa escreveu vai para log ou URL.
import { redirect } from "next/navigation";
import { revalidatePath } from "next/cache";
import { instance } from "@config/instance";
import { parseCourseForm, runActivityCall, type ActivityError } from "@/modules/activities";
import { sessionHouseClient } from "@/modules/houses";
import { isUuid } from "@/modules/teams";
import { HOUSE_PATH } from "@/server/auth/house-gate";
import { HOME_PATH } from "@/server/auth/routes";
import { requireUserClient } from "@/server/auth/session";
import { log } from "@/server/log";

const back = (query: string): string => `${HOUSE_PATH}?${query}#cursos`;

export async function courseAction(formData: FormData): Promise<void> {
  await requireUserClient();
  const client = await sessionHouseClient();
  if (!client) redirect(HOME_PATH);
  const action = formData.get("acao");

  let error: ActivityError | null = null;
  if (action === "course_done") {
    // "Marcar como feito" é começar (se ainda não começou) e entregar, as mesmas funções da atividade.
    const id = formData.get("curso");
    if (!isUuid(id)) redirect(back("curso_erro=invalid"));
    const args = { p_activity: id.toLowerCase() };
    // O estado oculto pode estar velho (outra aba): se "começar" falha por já ter começado (22023), segue para entregar.
    // Antes do início, a entrega também falha e a pessoa vê o erro.
    if (formData.get("estado") !== "doing") {
      const started = await runActivityCall(client, { action: "start", rpc: "start_activity", args });
      if (!started.ok && started.error !== "invalid") error = started.error;
    }
    if (!error) {
      const delivered = await runActivityCall(client, { action: "deliver", rpc: "deliver_activity", args });
      if (!delivered.ok) error = delivered.error;
    }
  } else {
    const call = parseCourseForm(formData, { audiences: instance.courses.audiences, hosts: instance.courses.linkHosts, points: instance.points.options });
    if (!call) redirect(back("curso_erro=invalid"));
    const result = await runActivityCall(client, call);
    if (!result.ok) error = result.error;
  }
  if (error) {
    log.warn("course_refused", { reason: error });
    redirect(back(`curso_erro=${error}`));
  }
  revalidatePath(HOUSE_PATH);
  redirect(back(`curso_ok=${typeof action === "string" ? action : ""}`));
}
