"use server";
// Decisão sobre o pedido de troca de equipe (#607). Só composição: sessão (JWT, R14), o formulário conferido e
// `decide_team_swap`, que confere que quem decide é a gestão com alcance sobre a equipe atual e a de destino (R15),
// move pelo mesmo caminho da tela de equipes e audita.
import { redirect } from "next/navigation";
import { revalidatePath } from "next/cache";
import { sessionHouseClient } from "@/modules/houses";
import { scopedHref } from "@/modules/navigation";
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
  const escopo = form.get("escopo");
  // Volta à lista no mesmo recorte (#661); valor fora do formato é ignorado.
  const back = (params: Record<string, string>) => `${scopedHref(TEAMS_PATH, typeof escopo === "string" ? escopo : null, params)}${ANCHOR}`;
  const decision = parseSwapDecisionForm((key) => form.get(key));
  if (!decision) redirect(back({ "troca-erro": "invalid" }));
  const result = await decideTeamSwap(client, decision);
  if (!result.ok) {
    log.warn("team_swap_decision_refused", { action: decision.action, reason: result.error });
    redirect(back({ "troca-erro": result.error }));
  }
  revalidatePath(TEAMS_PATH);
  redirect(back({ troca: doneByAction[decision.action] }));
}
