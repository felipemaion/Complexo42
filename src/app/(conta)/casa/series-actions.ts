"use server";
// A trilha da série inicial (#762, ADR 0029): salvar ou enviar um item. Só composição: a validação e a cifra são do módulo,
// e o banco decide quem pode (R15).
import { redirect } from "next/navigation";
import { revalidatePath } from "next/cache";
import { saveSeriesItem, sessionHouseClient } from "@/modules/houses";
import { requireUserClient } from "@/server/auth/session";
import { log } from "@/server/log";

/** O valor como cada item o espera: links por campo, colunas marcadas ou um texto. */
function itemValue(item: string, formData: FormData): unknown {
  if (item === "networks") return Object.fromEntries([...formData].filter(([key]) => key.startsWith("link_")).map(([key, v]) => [key, String(v)]));
  if (item === "columns") return formData.getAll("coluna").map(String);
  return String(formData.get("valor") ?? "");
}

export async function saveSeriesItemAction(formData: FormData): Promise<void> {
  const { user } = await requireUserClient();
  const client = await sessionHouseClient();
  if (!client) redirect("/casa?trilha_erro=failed");
  const item = String(formData.get("item") ?? "");
  const deliver = formData.get("enviar") !== "nao";
  const result = await saveSeriesItem(client, { userId: user.id, item, value: itemValue(item, formData), deliver });
  if (!result.ok) {
    log.warn("series_item_refused", { reason: result.error });
    redirect(`/casa?trilha_erro=${result.error}`);
  }
  revalidatePath("/casa");
  redirect(`/casa?trilha_ok=${deliver ? "sent" : "saved"}`);
}
