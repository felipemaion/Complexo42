"use server";
// Série e trilha de quem não tem líder da casa acima, pela Nacional (#823, #828). Só composição: sessão com o JWT de quem está logado
// (R14), e as funções do banco decidem e auditam (R15). A volta é para as telas da Nacional.
import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { z } from "zod";
import { reviewSeriesItem, sessionHouseClient, setSeries, setSeriesVideo } from "@/modules/houses";
import { requireUserClient } from "@/server/auth/session";
import { log } from "@/server/log";
import { SERIES_PATH } from "./session";

function personOf(formData: FormData): string {
  const person = z.guid().safeParse(formData.get("pessoa"));
  if (!person.success) redirect(SERIES_PATH);
  return person.data;
}

export async function setLeaderSeriesAction(formData: FormData): Promise<void> {
  await requireUserClient();
  const person = personOf(formData);
  const client = await sessionHouseClient();
  if (!client) redirect(`${SERIES_PATH}?erro_serie=failed`);
  const result = await setSeries(client, person, formData.get("mudanca"));
  if (!result.ok) {
    log.warn("series_change_refused", { reason: result.error });
    redirect(`${SERIES_PATH}?erro_serie=${result.error}`);
  }
  revalidatePath(SERIES_PATH);
  redirect(`${SERIES_PATH}?serie=1`);
}

/** Confirma (sem motivo) ou devolve uma etapa. */
export async function reviewLeaderItemAction(formData: FormData): Promise<void> {
  await requireUserClient();
  const person = personOf(formData);
  const page = `${SERIES_PATH}/${person}`;
  const client = await sessionHouseClient();
  if (!client) redirect(`${page}?erro=failed`);
  const reason = formData.get("motivo");
  const result = await reviewSeriesItem(client, person, formData.get("item"), reason === null ? null : String(reason));
  if (!result.ok) {
    log.warn("series_review_refused", { reason: result.error });
    redirect(`${page}?erro=${result.error}`);
  }
  revalidatePath(SERIES_PATH);
  redirect(`${page}?ok=1`);
}

export async function setLeaderVideoAction(formData: FormData): Promise<void> {
  await requireUserClient();
  const person = personOf(formData);
  const page = `${SERIES_PATH}/${person}`;
  const client = await sessionHouseClient();
  if (!client) redirect(`${page}?erro=failed`);
  const result = await setSeriesVideo(client, person, formData.get("video"));
  if (!result.ok) {
    log.warn("series_video_refused", { reason: result.error });
    redirect(`${page}?erro=${result.error}`);
  }
  revalidatePath(SERIES_PATH);
  redirect(`${page}?ok=video`);
}
