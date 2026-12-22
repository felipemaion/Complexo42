"use server";
// "Quem vê meu perfil" (#305). Só composição: sessão (JWT, R14), leitura do formulário e o serviço do módulo.
import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { sessionHouseClient } from "@/modules/houses";
import { ITEM_VISIBILITY_PATH, ITEM_VISIBILITY_STATUS_PARAM, parseItemVisibilityForm, setItemVisibility } from "@/modules/public-profile";
import { requireUserClient } from "@/server/auth/session";

export async function setItemVisibilityAction(formData: FormData): Promise<void> {
  await requireUserClient();
  const client = await sessionHouseClient();
  const choice = parseItemVisibilityForm(formData);
  const saved = client !== null && choice !== null && (await setItemVisibility(client, choice));
  revalidatePath(ITEM_VISIBILITY_PATH);
  redirect(`${ITEM_VISIBILITY_PATH}?${ITEM_VISIBILITY_STATUS_PARAM}=${saved ? "salva" : "erro"}`);
}
