"use server";
// Medalhas na coordenação (#35). Só composição: sessão (JWT, R14), o formulário conferido e as funções do banco, que
// decidem quem pode (R15) e gravam o audit. A tela só escolhe a mensagem; o texto digitado nunca vai para o log nem
// para a URL (R11).
import { redirect } from "next/navigation";
import { revalidatePath } from "next/cache";
import { createBadge, grantBadge, parseBadgeForm, parseReason, revokeBadge } from "@/modules/badges";
import { sessionHouseClient, type HouseClient } from "@/modules/houses";
import { isUuid } from "@/modules/teams";
import { HOME_PATH } from "@/server/auth/routes";
import { requireUserClient } from "@/server/auth/session";
import { log } from "@/server/log";

const BADGES_PATH = "/coordenacao/medalhas";

async function requireClient(): Promise<HouseClient> {
  await requireUserClient();
  const client = await sessionHouseClient();
  if (!client) redirect(HOME_PATH);
  return client;
}

/** O id do formulário em minúsculas; sem id válido volta para a lista (nunca monta caminho com texto livre). */
function idOf(formData: FormData, field: string): string {
  const id = formData.get(field);
  if (!isUuid(id)) redirect(`${BADGES_PATH}?erro=invalid`);
  return id.toLowerCase();
}

export async function createBadgeAction(formData: FormData): Promise<void> {
  const client = await requireClient();
  const unitId = formData.get("unidade");
  const form = parseBadgeForm({ name: formData.get("nome"), description: formData.get("descricao"), icon: formData.get("icone") });
  if (!isUuid(unitId) || !form.ok) redirect(`${BADGES_PATH}?erro=invalid`);
  const result = await createBadge(client, { unitId: unitId.toLowerCase(), ...form.badge });
  if (!result.ok) {
    log.warn("badge_create_refused", { reason: result.error });
    redirect(`${BADGES_PATH}?erro=${result.error}`);
  }
  revalidatePath(BADGES_PATH);
  redirect(`${BADGES_PATH}/${result.id}?ok=criada`);
}

/** Do perfil da pessoa (`pessoa`): concede a medalha escolhida (`medalha`) com a justificativa, que é obrigatória. */
export async function grantBadgeAction(formData: FormData): Promise<void> {
  const client = await requireClient();
  const profileId = idOf(formData, "pessoa");
  const profilePath = `/pessoas/${profileId}`;
  const badgeId = formData.get("medalha");
  if (!isUuid(badgeId)) redirect(`${profilePath}?medalha=invalid`);
  const reason = parseReason(formData.get("justificativa"));
  if (reason === null) redirect(`${profilePath}?medalha=reason`);
  const result = await grantBadge(client, { badgeId: badgeId.toLowerCase(), profileId, reason });
  if (!result.ok) {
    log.warn("badge_grant_refused", { reason: result.error });
    redirect(`${profilePath}?medalha=${result.error}`);
  }
  revalidatePath(profilePath);
  revalidatePath(BADGES_PATH);
  redirect(`${profilePath}?medalha=ok`);
}

export async function revokeBadgeAction(formData: FormData): Promise<void> {
  const client = await requireClient();
  const badgePath = `${BADGES_PATH}/${idOf(formData, "medalha")}`;
  const awardId = formData.get("concessao");
  if (!isUuid(awardId)) redirect(`${badgePath}?erro=invalid`);
  const reason = parseReason(formData.get("motivo"));
  if (reason === null) redirect(`${badgePath}?erro=reason`);
  const result = await revokeBadge(client, { awardId: awardId.toLowerCase(), reason });
  if (!result.ok) {
    log.warn("badge_revoke_refused", { reason: result.error });
    redirect(`${badgePath}?erro=${result.error}`);
  }
  revalidatePath(badgePath);
  redirect(`${badgePath}?ok=revogada`);
}
