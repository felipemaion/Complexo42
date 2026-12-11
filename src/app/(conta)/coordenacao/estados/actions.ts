"use server";
// Server actions da coordenação estadual (#541). Só composição: sessão (JWT, R14), leitura do pedido e o serviço do
// módulo de acesso. O banco decide quem pode (R15): nomear é o `grant_role_by_email` com o papel de gestor no estado,
// com resposta neutra; retirar é o UPDATE que a RLS filtra. O e-mail não vai para o log nem para a URL (R11).
import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { AccessError, grantRoleByEmail, revokeRoleAssignment } from "@/modules/access";
import { STATES_PATH, isActiveState, isOwnEmail, parseStateCoordinatorRequest, parseStateRevokeRequest, statesHref, type CoordinatorState } from "@/modules/regions";
import { requireUserClient } from "@/server/auth/session";
import { log } from "@/server/log";

/** O próprio e-mail vira a mensagem `self`, como na tela de regiões; para o de outra pessoa a resposta é neutra. */
export async function nameStateCoordinatorAction(_state: CoordinatorState, formData: FormData): Promise<CoordinatorState> {
  const { client } = await requireUserClient();
  const parsed = parseStateCoordinatorRequest(formData);
  if (!parsed.ok) return { status: "error", error: parsed.error };
  const { data } = await client.auth.getUser();
  if (isOwnEmail(parsed.request.email, data.user?.email)) return { status: "error", error: "self" };
  try {
    // S3: só um estado ativo; um formulário forjado com o uuid de região ou equipe não vira "coordenação estadual".
    if (!(await isActiveState(client, parsed.request.stateId))) return { status: "error", error: "failed" };
    await grantRoleByEmail(client, { email: parsed.request.email, role: "manager", unitId: parsed.request.stateId });
  } catch (err) {
    if (err instanceof AccessError && (err.code === "forbidden" || err.code === "rate_limited")) {
      return { status: "error", error: err.code };
    }
    log.error("state_coordinator_failed", { reason: err instanceof AccessError ? err.code : "unknown" });
    return { status: "error", error: "failed" };
  }
  revalidatePath(STATES_PATH);
  return { status: "done" };
}

/** Retira a atribuição e volta ao mesmo estado; nenhuma linha atualizada é recusa, nunca sucesso. */
export async function revokeStateCoordinatorAction(formData: FormData): Promise<void> {
  const { client } = await requireUserClient();
  const parsed = parseStateRevokeRequest(formData);
  if (!parsed) redirect(statesHref(null, { erro: "failed" }));
  const result = await revokeRoleAssignment(client, parsed.assignmentId);
  if (!result.ok) {
    log.warn("state_coordinator_revoke_refused", { reason: result.error });
    redirect(statesHref(parsed.code, { erro: result.error }));
  }
  revalidatePath(STATES_PATH);
  redirect(statesHref(parsed.code, { retirado: "1" }));
}
