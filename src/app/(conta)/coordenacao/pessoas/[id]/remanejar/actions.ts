"use server";
// Grava o remanejamento (#743, ADR 0028). Conforto, não segurança (R15): `relocate_person` confere de novo quem pode,
// o destino e o papel na origem. Só o código curto do erro (e o papel, de uma lista fechada) volta pela URL.
import { notFound, redirect } from "next/navigation";
import { sessionHouseClient } from "@/modules/houses";
import { decideRelocationRequest, parseRelocateForm, parseRequestId, relocatePerson, relocationHref, RELOCATION_REQUEST_FIELDS, relocationRequestsHref } from "@/modules/regions";
import { requireUserClient } from "@/server/auth/session";

export async function relocateAction(formData: FormData): Promise<void> {
  await requireUserClient();
  const client = await sessionHouseClient();
  const form = parseRelocateForm(formData);
  if (!client || !form) notFound();
  // Aprovar um pedido (#753): o destino é o do pedido, no banco, não o do formulário.
  const request = parseRequestId(formData.get(RELOCATION_REQUEST_FIELDS.request));
  if (request) {
    const decided = await decideRelocationRequest(client, request, true);
    if (decided.ok) redirect(relocationRequestsHref({ done: "approved" }));
    if (decided.error === "role") redirect(relocationHref(form.person, { request, result: "role", ...(decided.role && { role: decided.role }) }));
    redirect(relocationRequestsHref({ error: decided.error }));
  }
  const result = await relocatePerson(client, form.person, form.to);
  redirect(result.ok ? relocationHref(form.person, { result: "ok" }) : relocationHref(form.person, { result: result.error, ...(result.role && { role: result.role }) }));
}
