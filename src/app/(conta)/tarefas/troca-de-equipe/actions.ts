"use server";
// Pedido de troca de equipe, do lado do membro (#607). Só composição: sessão (JWT, R14), o formulário conferido e as
// funções do banco, que decidem a janela e as opções (R15) e auditam. A tela só escolhe a mensagem.
import { redirect } from "next/navigation";
import { revalidatePath } from "next/cache";
import { sessionHouseClient, type HouseClient } from "@/modules/houses";
import { cancelTeamSwap, parseSwapRequestForm, requestTeamSwap, type TeamSwapResult } from "@/modules/teams";
import { HOME_PATH } from "@/server/auth/routes";
import { requireUserClient } from "@/server/auth/session";
import { log } from "@/server/log";

const SWAP_PATH = "/tarefas/troca-de-equipe";

async function requireClient(): Promise<HouseClient> {
  await requireUserClient();
  const client = await sessionHouseClient();
  if (!client) redirect(HOME_PATH);
  return client;
}

function finish(result: TeamSwapResult, done: "sent" | "cancelled"): never {
  if (!result.ok) {
    log.warn("team_swap_member_refused", { action: done, reason: result.error });
    redirect(`${SWAP_PATH}?erro=${result.error}`);
  }
  revalidatePath(SWAP_PATH);
  revalidatePath(HOME_PATH);
  redirect(`${SWAP_PATH}?ok=${done}`);
}

export async function requestSwapAction(form: FormData): Promise<void> {
  const client = await requireClient();
  const choice = parseSwapRequestForm(form.get("equipe"));
  if (!choice.ok) redirect(`${SWAP_PATH}?erro=invalid`);
  finish(await requestTeamSwap(client, choice.teamId), "sent");
}

export async function cancelSwapAction(): Promise<void> {
  const client = await requireClient();
  finish(await cancelTeamSwap(client), "cancelled");
}
