"use server";
// Missões e tarefas de equipe (#431). Só composição: sessão (JWT, R14), o formulário conferido e a função do banco, que
// decide quem pode (R15) e grava a trilha. Nada do que a pessoa escreveu vai para log ou URL.
import { redirect } from "next/navigation";
import { revalidatePath } from "next/cache";
import { sessionHouseClient } from "@/modules/houses";
import { parseWorkForm, runWorkCall } from "@/modules/team-work";
import { isUuid } from "@/modules/teams";
import { HOME_PATH, TASKS_PATH, teamWorkPath } from "@/server/auth/routes";
import { requireUserClient } from "@/server/auth/session";
import { log } from "@/server/log";

export async function workAction(formData: FormData): Promise<void> {
  await requireUserClient();
  const client = await sessionHouseClient();
  if (!client) redirect(HOME_PATH);
  // Para onde voltar: a tela da equipe do formulário, ou "Minhas tarefas". Nunca texto livre no caminho.
  const team = formData.get("volta");
  const path = isUuid(team) ? teamWorkPath(team.toLowerCase()) : TASKS_PATH;
  const call = parseWorkForm(formData);
  if (!call) redirect(`${path}?erro=invalid`);
  const result = await runWorkCall(client, call);
  if (!result.ok) {
    log.warn("team_work_refused", { reason: result.error });
    redirect(`${path}?erro=${result.error}`);
  }
  revalidatePath(path);
  redirect(`${path}?ok=${formData.get("acao") as string}`);
}
