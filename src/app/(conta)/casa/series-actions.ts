"use server";
// A trilha da série inicial (#762, ADR 0029): salvar ou enviar um item. Só composição: a validação e a cifra são do módulo,
// e o banco decide quem pode (R15).
import { redirect } from "next/navigation";
import { revalidatePath } from "next/cache";
import { instance } from "@config/instance";
import { lookupOwn } from "@/lib/lookup-own";
import { saveSeriesItem, sessionHouseClient } from "@/modules/houses";
import { requireUserClient } from "@/server/auth/session";
import { log } from "@/server/log";
import type { TrailFormState, TrailValues } from "./series-trail-form";

const errors = instance.series.trail.text.errors;

/** O valor como cada item o espera: links por campo, colunas marcadas ou um texto. */
function itemValue(item: string, formData: FormData): unknown {
  if (item === "networks") return Object.fromEntries([...formData].filter(([key]) => key.startsWith("link_")).map(([key, v]) => [key, String(v)]));
  if (item === "columns") return formData.getAll("coluna").map(String);
  return String(formData.get("valor") ?? "");
}

/** O que foi digitado, para a tela devolver na recusa. */
function typed(formData: FormData): TrailValues {
  const links = [...formData].filter(([key]) => key.startsWith("link_")).map(([key, v]) => [key.slice("link_".length), String(v)]);
  return { links: Object.fromEntries(links), columns: formData.getAll("coluna").map(String), text: String(formData.get("valor") ?? "") };
}

export async function saveSeriesItemAction(_state: TrailFormState, formData: FormData): Promise<TrailFormState> {
  const { user } = await requireUserClient();
  const refused = (reason: string): TrailFormState => {
    log.warn("series_item_refused", { reason });
    return { error: lookupOwn(errors, reason) ?? errors.failed, values: typed(formData) };
  };
  const client = await sessionHouseClient();
  if (!client) return refused("failed");
  const item = String(formData.get("item") ?? "");
  const deliver = formData.get("enviar") !== "nao";
  const result = await saveSeriesItem(client, { userId: user.id, item, value: itemValue(item, formData), deliver });
  if (!result.ok) return refused(result.error);
  revalidatePath("/casa");
  redirect(`/casa?trilha_ok=${deliver ? "sent" : "saved"}&trilha_etapa=${encodeURIComponent(item)}`);
}
