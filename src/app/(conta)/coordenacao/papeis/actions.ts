"use server";
// Server actions da tela de papéis (#22, ADR 0002). Só composição: sessão (JWT, R14), leitura do
// pedido e o serviço do módulo. O banco decide quem pode (R15): a concessão responde de forma
// neutra, exista ou não a conta, e a revogação só passa pela RLS. O e-mail não vai para o log (R11).
import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { instance } from "@config/instance";
import {
  AccessError,
  ROLE_GRANTS_PATH,
  grantHouseLeaderByEmail,
  grantRoleByEmail,
  parseHouseLeaderRequest,
  parseRoleGrantRequest,
  parseRoleRevokeRequest,
  revokeRoleAssignment,
  type HouseLeaderState,
  type RoleGrantState,
} from "@/modules/access";
import { requireUserClient } from "@/server/auth/session";
import { log } from "@/server/log";

export async function grantRoleAction(_state: RoleGrantState, formData: FormData): Promise<RoleGrantState> {
  const { client } = await requireUserClient();
  const parsed = parseRoleGrantRequest(formData);
  if (!parsed.ok) return { status: "error", error: parsed.error };
  try {
    await grantRoleByEmail(client, parsed.request);
  } catch (err) {
    if (err instanceof AccessError && (err.code === "forbidden" || err.code === "rate_limited")) {
      return { status: "error", error: err.code };
    }
    log.error("role_grant_failed", { reason: err instanceof AccessError ? err.code : "unknown" });
    return { status: "error", error: "failed" };
  }
  revalidatePath(ROLE_GRANTS_PATH);
  return { status: "done" };
}

/** Líder de casa da região (#526). A resposta é neutra, como a do papel; quem decide é o banco. */
export async function grantHouseLeaderAction(_state: HouseLeaderState, formData: FormData): Promise<HouseLeaderState> {
  const { client } = await requireUserClient();
  const parsed = parseHouseLeaderRequest(formData, instance.houses.map((house) => house.id));
  if (!parsed.ok) return { status: "error", error: parsed.error };
  try {
    await grantHouseLeaderByEmail(client, parsed.request);
  } catch (err) {
    if (err instanceof AccessError && (err.code === "forbidden" || err.code === "rate_limited")) {
      return { status: "error", error: err.code };
    }
    log.error("house_leader_grant_failed", { reason: err instanceof AccessError ? err.code : "unknown" });
    return { status: "error", error: "failed" };
  }
  revalidatePath(ROLE_GRANTS_PATH);
  return { status: "done" };
}

export async function revokeRoleAction(formData: FormData): Promise<void> {
  const { client } = await requireUserClient();
  const assignmentId = parseRoleRevokeRequest(formData);
  if (!assignmentId) redirect(`${ROLE_GRANTS_PATH}?erro=failed`);
  const result = await revokeRoleAssignment(client, assignmentId);
  if (!result.ok) {
    log.warn("role_revoke_refused", { reason: result.error });
    redirect(`${ROLE_GRANTS_PATH}?erro=${result.error}`);
  }
  revalidatePath(ROLE_GRANTS_PATH);
  redirect(`${ROLE_GRANTS_PATH}?retirado=1`);
}
