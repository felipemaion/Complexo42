"use server";
// Modelos de missão (ADR 0025). Só composição: sessão (JWT, R14), o formulário conferido e a função do banco, que decide
// quem pode (R15). Nada do que a pessoa escreveu vai para log ou URL.
import { redirect } from "next/navigation";
import { revalidatePath } from "next/cache";
import { sessionHouseClient } from "@/modules/houses";
import { parseTemplateForm, runWorkCall, type WorkError } from "@/modules/team-work";
import { isUuid } from "@/modules/teams";
import { HOME_PATH, TEMPLATES_PATH, templatePath } from "@/server/auth/routes";
import { requireUserClient } from "@/server/auth/session";
import { log } from "@/server/log";

/** O que apontar quando a forma não passa: o título, os dias ou nada em particular. */
function shapeError(formData: FormData): WorkError {
  const title = formData.get("titulo");
  if (typeof title === "string" && (title.trim().length < 3 || title.trim().length > 120)) return "text";
  if (formData.has("prazo_dia")) return "templateDays";
  if (formData.has("subitem")) return "itemText";
  return formData.has("titulo") ? "text" : "invalid";
}

async function perform(formData: FormData): Promise<{ url: string; error?: WorkError }> {
  await requireUserClient();
  const client = await sessionHouseClient();
  if (!client) redirect(HOME_PATH);
  // Volta ao editor do modelo do formulário, ou à lista. Nunca texto livre no caminho.
  const back = formData.get("modelo");
  const path = isUuid(back) ? templatePath(back.toLowerCase()) : TEMPLATES_PATH;
  const call = parseTemplateForm(formData);
  if (!call) {
    const error = shapeError(formData);
    return { url: `${path}?erro=${error}`, error };
  }
  const result = await runWorkCall(client, call);
  if (!result.ok) {
    log.warn("mission_template_refused", { reason: result.error });
    return { url: `${path}?erro=${result.error}`, error: result.error };
  }
  revalidatePath(TEMPLATES_PATH, "layout");
  // A ação já foi conferida por `parseTemplateForm`. Criar leva ao editor do modelo novo.
  const action = formData.get("acao") as string;
  const created = action === "tpl_create" && isUuid(result.id) ? templatePath(result.id.toLowerCase()) : null;
  return { url: `${created ?? path}?ok=${action}` };
}

export async function templateAction(formData: FormData): Promise<void> {
  redirect((await perform(formData)).url);
}

/** Igual a `templateAction`, mas a recusa volta como código, para o formulário guardar o que foi digitado (#671). */
export async function keptTemplateAction(formData: FormData): Promise<{ error: WorkError } | undefined> {
  const { url, error } = await perform(formData);
  if (error) return { error };
  redirect(url);
}
