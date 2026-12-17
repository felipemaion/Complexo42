"use server";
// Modelos de missão (ADR 0025). Só composição: sessão (JWT, R14), o formulário conferido e a função do banco, que decide
// quem pode (R15). Nada do que a pessoa escreveu vai para log ou URL.
import { redirect } from "next/navigation";
import { revalidatePath } from "next/cache";
import { sessionHouseClient } from "@/modules/houses";
import { parseTemplateForm, parseUseTemplateForm, runWorkCall, type WorkError } from "@/modules/team-work";
import { isUuid } from "@/modules/teams";
import { HOME_PATH, missionBoardPath, TEMPLATES_PATH, templatePath, templateUsePath } from "@/server/auth/routes";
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
  const created = (action === "tpl_create" || action === "tpl_from_mission") && isUuid(result.id) ? templatePath(result.id.toLowerCase()) : null;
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

const DATE = /^\d{4}-\d{2}-\d{2}$/;
const field = (formData: FormData, key: string) => {
  const value = formData.get(key);
  return typeof value === "string" ? value : "";
};

/** Forma recusada no uso: título, datas trocadas ou o resto. */
function shapeOfUseError(formData: FormData): WorkError {
  const title = field(formData, "titulo").trim();
  if (title.length < 3 || title.length > 120) return "text";
  const start = field(formData, "inicio");
  const due = field(formData, "prazo");
  if (DATE.test(start) && DATE.test(due) && start > due) return "beforeStart";
  const swapped = formData.getAll("tarefa").some((task) => {
    const s = field(formData, `inicio:${String(task)}`);
    const d = field(formData, `prazo:${String(task)}`);
    return DATE.test(s) && DATE.test(d) && s > d;
  });
  return swapped ? "beforeStart" : "invalid";
}

// Fatia 12: o modelo vira missão. Na recusa, volta à segunda etapa com a mesma equipe e o mesmo período; no sucesso,
// abre o quadro da missão nova. Só uuid e data vão para a URL, nunca texto livre.
async function performUse(formData: FormData): Promise<{ url: string; error?: WorkError }> {
  await requireUserClient();
  const client = await sessionHouseClient();
  if (!client) redirect(HOME_PATH);
  const template = field(formData, "modelo");
  const team = field(formData, "equipe");
  if (!isUuid(template)) return { url: `${TEMPLATES_PATH}?erro=invalid`, error: "invalid" };
  const params = new URLSearchParams();
  if (isUuid(team)) params.set("equipe", team.toLowerCase());
  for (const key of ["inicio", "prazo"]) if (DATE.test(field(formData, key))) params.set(key, field(formData, key));
  const back = (error: WorkError) => {
    params.set("erro", error);
    return { url: `${templateUsePath(template.toLowerCase())}?${params.toString()}`, error };
  };
  const call = parseUseTemplateForm(formData);
  if (!call) return back(shapeOfUseError(formData));
  const result = await runWorkCall(client, call);
  if (!result.ok) {
    log.warn("mission_template_use_refused", { reason: result.error });
    return back(result.error);
  }
  revalidatePath(TEMPLATES_PATH, "layout");
  if (!isUuid(result.id) || !isUuid(team)) return { url: `${TEMPLATES_PATH}?ok=tpl_use` };
  return { url: `${missionBoardPath(team.toLowerCase(), result.id.toLowerCase())}?ok=tpl_use` };
}

export async function useTemplateAction(formData: FormData): Promise<void> {
  redirect((await performUse(formData)).url);
}

export async function keptUseTemplateAction(formData: FormData): Promise<{ error: WorkError } | undefined> {
  const { url, error } = await performUse(formData);
  if (error) return { error };
  redirect(url);
}
