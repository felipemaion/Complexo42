"use server";
// Fila da participação anterior no programa (#397): aprovar ou recusar. Só composição: o guard da tela vale também na ação
// (R15, a ação é um endpoint: só a coordenação nacional; os outros recebem 404) e a função do banco confere o escopo de novo
// e grava o audit_log (quem decidiu e o perfil, sem os anos).
import { redirect } from "next/navigation";
import { revalidatePath } from "next/cache";
import { decideAcademy } from "@/modules/academy";
import { requireCoordinationScreen } from "@/modules/houses";
import { log } from "@/server/log";

const QUEUE_PATH = "/coordenacao/participacao";

export async function decideAcademyAction(formData: FormData): Promise<void> {
  const { client } = await requireCoordinationScreen("academy");
  const decision = formData.get("decisao");
  if (decision !== "aprovar" && decision !== "recusar") redirect(`${QUEUE_PATH}?erro=invalid`);
  const result = await decideAcademy(client, { profileId: formData.get("perfil"), approve: decision === "aprovar" });
  if (!result.ok) {
    log.warn("academy_decision_refused", { reason: result.error });
    redirect(`${QUEUE_PATH}?erro=${result.error}`);
  }
  revalidatePath(QUEUE_PATH);
  redirect(`${QUEUE_PATH}?ok=${decision === "aprovar" ? "aprovada" : "recusada"}`);
}
