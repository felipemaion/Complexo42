"use server";
// Decisão sobre o pedido de troca de equipe (#607). Só composição: sessão (JWT, R14), o formulário conferido e
// `decide_team_swap`, que confere que quem decide é a gestão com alcance sobre a equipe atual e a de destino (R15),
// move pelo mesmo caminho da tela de equipes e audita.
import { redirect } from "next/navigation";
import { revalidatePath } from "next/cache";
import { sessionHouseClient } from "@/modules/houses";
import { decideTeamSwap, parseSwapDecisionForm, type SwapAction } from "@/modules/teams";
import { HOME_PATH } from "@/server/auth/routes";
import { requireUserClient } from "@/server/auth/session";
import { log } from "@/server/log";

const TEAMS_PATH = "/coordenacao/equipes";
const ANCHOR = "#pedidos-de-troca";
const doneByAction: Record<SwapAction, string> = { approve: "approved", move: "moved", refuse: "refused" };

export async function decideSwapAction(form: FormData): Promise<void> {
  await requireUserClient();
  const client = await sessionHouseClient();
  if (!client) redirect(HOME_PATH);
  const decision = parseSwapDecisionForm((key) => form.get(key));
  if (!decision) redirect(`${TEAMS_PATH}?troca-erro=invalid${ANCHOR}`);
  const result = await decideTeamSwap(client, decision);
  if (!result.ok) {
    log.warn("team_swap_decision_refused", { action: decision.action, reason: result.error });
    redirect(`${TEAMS_PATH}?troca-erro=${result.error}${ANCHOR}`);
  }
  revalidatePath(TEAMS_PATH);
  redirect(`${TEAMS_PATH}?troca=${doneByAction[decision.action]}${ANCHOR}`);
}
