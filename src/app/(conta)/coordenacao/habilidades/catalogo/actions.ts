"use server";
// Gestão do catálogo de habilidades (#25). O guard da tela vale aqui também: a ação é um endpoint (R15), então
// quem não é da coordenação nacional recebe 404 sem chamar o banco. O banco confere de novo e audita cada mudança.
import { redirect } from "next/navigation";
import { revalidatePath } from "next/cache";
import { requireCoordinationScreen } from "@/modules/houses";
import { createSkill, listAdminCatalog, mergeSkills, moveSkill, normalizeSkillText, renameSkill, renameSkillGroup, setSkillActive, type SkillResult } from "@/modules/skills";
import type { HouseClient } from "@/modules/houses";
import { log } from "@/server/log";

const CATALOG_PATH = "/coordenacao/habilidades/catalogo";

const text = (data: FormData, key: string): string => {
  const value = data.get(key);
  return typeof value === "string" ? value : "";
};

// O destino chega pelo nome digitado e vale a chave do catálogo (a de `app.norm_text`: sem caixa nem acento), só entre
// as ativas. Nenhuma, ou mais de uma com a mesma chave: não escolhe. A mesma habilidade da origem quem recusa é mergeSkills.
async function mergeInto(client: HouseClient, from: string, name: string): Promise<SkillResult> {
  const key = normalizeSkillText(name);
  const matches = (await listAdminCatalog(client)).filter((skill) => skill.active && normalizeSkillText(skill.name) === key);
  const target = matches.length === 1 ? matches[0] : undefined;
  return target ? mergeSkills(client, { from, to: target.id }) : { ok: false, error: "merge_unknown" };
}

export async function catalogAction(formData: FormData): Promise<void> {
  const { client } = await requireCoordinationScreen("skills");
  const action = text(formData, "acao");
  let result: SkillResult;
  switch (action) {
    case "criar":
      result = await createSkill(client, { name: text(formData, "nome"), category: text(formData, "grupo") });
      break;
    case "renomear":
      result = await renameSkill(client, { id: text(formData, "habilidade"), name: text(formData, "nome") });
      break;
    case "mover":
      result = await moveSkill(client, { id: text(formData, "habilidade"), category: text(formData, "grupo") });
      break;
    case "renomear-grupo":
      result = await renameSkillGroup(client, { from: text(formData, "grupo"), to: text(formData, "novo") });
      break;
    case "desativar":
    case "reativar":
      result = await setSkillActive(client, { id: text(formData, "habilidade"), active: action === "reativar" });
      break;
    case "mesclar":
      result = await mergeInto(client, text(formData, "habilidade"), text(formData, "destino"));
      break;
    default:
      redirect(`${CATALOG_PATH}?erro=invalid`);
  }
  if (!result.ok) {
    log.warn("skill_catalog_change_refused", { action, reason: result.error });
    // Na mesclagem, a linha vai junto: a tela liga a mensagem ao campo que a causou.
    const row = action === "mesclar" ? `&habilidade=${encodeURIComponent(text(formData, "habilidade"))}` : "";
    const from = action === "criar" ? "&de=criar" : ""; // o formulário de criar volta aberto (B4)
    redirect(`${CATALOG_PATH}?erro=${result.error}${row}${from}`);
  }
  revalidatePath(CATALOG_PATH);
  redirect(`${CATALOG_PATH}?feito=1`);
}
