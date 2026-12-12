"use server";
// "Marcar como lida" na área de novidades (#307, ADR 0022). Só composição: sessão (JWT, R14) e a função do banco,
// que grava a leitura da própria pessoa e recusa a novidade que ela não vê, a vencida e a arquivada.
import { redirect } from "next/navigation";
import { revalidatePath } from "next/cache";
import { markNewsRead, sessionHouseClient } from "@/modules/houses";
import { HOME_PATH } from "@/server/auth/routes";
import { requireUserClient } from "@/server/auth/session";

export async function markNewsReadAction(formData: FormData): Promise<void> {
  await requireUserClient();
  const client = await sessionHouseClient();
  const result = client ? await markNewsRead(client, formData.get("id")) : { ok: false };
  revalidatePath(HOME_PATH);
  redirect(`${HOME_PATH}?lida=${result.ok ? "1" : "erro"}#novidades`);
}
