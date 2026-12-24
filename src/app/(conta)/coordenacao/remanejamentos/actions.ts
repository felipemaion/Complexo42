"use server";
// Recusar e cancelar pedidos de remanejamento (#753). Aprovar passa pela confirmação de "Remanejar". O banco confere quem
// decide e de quem é o pedido (R15).
import { redirect } from "next/navigation";
import { sessionHouseClient } from "@/modules/houses";
import { cancelRelocationRequest, decideRelocationRequest, parseRequestId, RELOCATION_REQUEST_FIELDS, relocationRequestsHref } from "@/modules/regions";
import { requireUserClient } from "@/server/auth/session";

export async function refuseRelocationAction(formData: FormData): Promise<void> {
  await requireUserClient();
  const client = await sessionHouseClient();
  const request = parseRequestId(formData.get(RELOCATION_REQUEST_FIELDS.request));
  if (!client || !request) redirect(relocationRequestsHref({ error: "failed" }));
  const result = await decideRelocationRequest(client, request, false);
  redirect(relocationRequestsHref(result.ok ? { done: "refused" } : { error: result.error }));
}

export async function cancelRelocationAction(formData: FormData): Promise<void> {
  await requireUserClient();
  const client = await sessionHouseClient();
  const request = parseRequestId(formData.get(RELOCATION_REQUEST_FIELDS.request));
  if (!client || !request) redirect(relocationRequestsHref({ error: "failed" }));
  const result = await cancelRelocationRequest(client, request);
  redirect(relocationRequestsHref(result.ok ? { done: "cancelled" } : { error: result.error }));
}
