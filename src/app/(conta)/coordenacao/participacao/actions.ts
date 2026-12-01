"use server";
// Fila da participação anterior no programa (#397): aprovar ou recusar UM ano. Só composição: o guard da tela vale também na ação
// (R15, a ação é um endpoint: só a coordenação nacional; os outros recebem 404) e a função do banco confere o escopo de novo, só
// grava se a lista ainda é a que foi lida (ano alterado ou já decidido dá `not_pending`) e audita (quem, o perfil e o resultado).
import { redirect } from "next/navigation";
import { revalidatePath } from "next/cache";
import { decideAcademyYear } from "@/modules/academy";
import { requireCoordinationScreen } from "@/modules/houses";
import { academyYearBlindIndex, decryptField, encryptField } from "@/server/crypto";
import { log } from "@/server/log";

const QUEUE_PATH = "/coordenacao/participacao";

export async function decideAcademyAction(formData: FormData): Promise<void> {
  const { client } = await requireCoordinationScreen("academy");
  const decision = formData.get("decisao");
  const yearText = formData.get("ano");
  if ((decision !== "aprovar" && decision !== "recusar") || typeof yearText !== "string" || !/^[0-9]{4}$/.test(yearText)) {
    redirect(`${QUEUE_PATH}?erro=invalid`);
  }
  const result = await decideAcademyYear(
    client,
    { profileId: formData.get("perfil"), year: Number(yearText), approve: decision === "aprovar" },
    { encrypt: encryptField, decrypt: decryptField, yearBlindIndex: academyYearBlindIndex },
  );
  if (!result.ok) {
    log.warn("academy_decision_refused", { reason: result.error });
    redirect(`${QUEUE_PATH}?erro=${result.error}`);
  }
  revalidatePath(QUEUE_PATH);
  redirect(`${QUEUE_PATH}?ok=${decision === "aprovar" ? "aprovada" : "recusada"}`);
}
