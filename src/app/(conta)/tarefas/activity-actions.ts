"use server";
// Atividades (#527). Só composição: sessão (JWT, R14), o formulário conferido e a função do banco, que decide quem pode
// (R15) e grava a trilha. Nada do que a pessoa escreveu vai para log ou URL.
import { redirect } from "next/navigation";
import { revalidatePath } from "next/cache";
import { parseActivityForm, runActivityCall } from "@/modules/activities";
import { sessionHouseClient } from "@/modules/houses";
import { isUuid } from "@/modules/teams";
import { ACTIVITIES_PATH, activityPath, HOME_PATH, TASKS_PATH } from "@/server/auth/routes";
import { requireUserClient } from "@/server/auth/session";
import { log } from "@/server/log";

export async function activityAction(formData: FormData): Promise<void> {
  await requireUserClient();
  const client = await sessionHouseClient();
  if (!client) redirect(HOME_PATH);
  // Para onde voltar: "Minhas tarefas", a lista de quem publica ou o detalhe. Nunca texto livre no caminho.
  const back = formData.get("volta");
  let path = TASKS_PATH;
  if (back === "lista") path = ACTIVITIES_PATH;
  else if (isUuid(back)) path = activityPath(back.toLowerCase());
  const call = parseActivityForm(formData);
  // Em "Minhas tarefas" há dois tipos de resultado: a volta diz que este é de uma atividade.
  const from = path === TASKS_PATH ? "&de=atividade" : "";
  if (!call) redirect(`${path}?erro=invalid${from}`);
  const result = await runActivityCall(client, call);
  if (!result.ok) {
    log.warn("activity_refused", { reason: result.error });
    redirect(`${path}?erro=${result.error}${from}`);
  }
  revalidatePath(path);
  redirect(`${path}?ok=${call.action}${from}`);
}
