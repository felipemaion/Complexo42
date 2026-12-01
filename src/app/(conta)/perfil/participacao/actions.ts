"use server";
// Participação anterior no programa (#397), ação da própria pessoa. Só composição: sessão (JWT, R14), o formulário conferido
// (2020 até o ano anterior, sem repetir) e o servidor, que cifra os anos e chama a função do banco. Salvar os mesmos anos
// não muda nada; alterar depois de aprovada volta a pendente. O motivo da recusa volta como código curto.
import { redirect } from "next/navigation";
import { revalidatePath } from "next/cache";
import { parseAcademyForm, saveOwnAcademy } from "@/modules/academy";
import { sessionHouseClient } from "@/modules/houses";
import { requireUserClient } from "@/server/auth/session";
import { academyYearBlindIndex, decryptField, encryptField } from "@/server/crypto";
import { log } from "@/server/log";

const ACADEMY_PATH = "/perfil/participacao";

export async function saveAcademyAction(formData: FormData): Promise<void> {
  const { user } = await requireUserClient();
  const client = await sessionHouseClient();
  if (!client) redirect(`${ACADEMY_PATH}?erro=failed`);
  const parsed = parseAcademyForm({ participou: formData.get("participou"), anos: formData.getAll("anos") });
  if (!parsed.ok) redirect(`${ACADEMY_PATH}?erro=invalid`);
  const result = await saveOwnAcademy(client, user.id, parsed.years, { encrypt: encryptField, decrypt: decryptField, yearBlindIndex: academyYearBlindIndex });
  if (!result.ok) {
    log.warn("academy_save_refused", { reason: result.error });
    redirect(`${ACADEMY_PATH}?erro=${result.error}`);
  }
  revalidatePath(ACADEMY_PATH);
  redirect(`${ACADEMY_PATH}?salvo=1`);
}
