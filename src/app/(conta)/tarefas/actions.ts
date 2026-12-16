"use server";
// Missões e tarefas de equipe (#431). Só composição: sessão (JWT, R14), o formulário conferido e a função do banco, que
// decide quem pode (R15) e grava a trilha. Nada do que a pessoa escreveu vai para log ou URL.
import { redirect } from "next/navigation";
import { revalidatePath } from "next/cache";
import { sessionHouseClient } from "@/modules/houses";
import { formToReopen, parseWorkForm, runWorkCall } from "@/modules/team-work";
import { isUuid } from "@/modules/teams";
import { HOME_PATH, missionBoardPath, TASKS_PATH, teamWorkPath } from "@/server/auth/routes";
import { requireUserClient } from "@/server/auth/session";
import { log } from "@/server/log";

export async function workAction(formData: FormData): Promise<void> {
  await requireUserClient();
  const client = await sessionHouseClient();
  if (!client) redirect(HOME_PATH);
  // Para onde voltar: o quadro ou a tela da equipe do formulário, ou "Minhas tarefas". Nunca texto livre no caminho.
  const team = formData.get("volta");
  const mission = formData.get("quadro");
  let path = TASKS_PATH;
  if (isUuid(team)) path = isUuid(mission) ? missionBoardPath(team.toLowerCase(), mission.toLowerCase()) : teamWorkPath(team.toLowerCase());
  const filter = formData.get("minhas") === "1" ? "&minhas=1" : "";
  // Só a tela da equipe tem os formulários de criar: reabre o que o envio pede (#666) e leva a página até ele.
  const reopen = (outcome: { ok: boolean; id?: string }) => {
    const form = formToReopen(formData.get("acao"), formData.get("alvo"), outcome);
    return form ? `&abrir=${form}#${form === "missao" ? "nova-missao" : `missao-${form}`}` : "";
  };
  const call = parseWorkForm(formData);
  if (!call) redirect(`${path}?erro=invalid${filter}${reopen({ ok: false })}`);
  const result = await runWorkCall(client, call);
  if (!result.ok) {
    log.warn("team_work_refused", { reason: result.error });
    redirect(`${path}?erro=${result.error}${filter}${reopen(result)}`);
  }
  revalidatePath(path);
  redirect(`${path}?ok=${formData.get("acao") as string}${filter}${reopen(result)}`);
}
