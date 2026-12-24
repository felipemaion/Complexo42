"use server";
// Envia o pedido de remanejamento (#753, ADR 0028 §7). Conforto, não segurança (R15): `request_relocation` confere quem
// pede, o destino, o motivo e o papel na origem. Só o código curto do erro volta pela URL.
import { notFound, redirect } from "next/navigation";
import { sessionHouseClient } from "@/modules/houses";
import { parseRelocationRequestForm, parseRequestId, RELOCATION_REQUEST_FIELDS, relocationRequestErrorHref, relocationRequestsHref, requestRelocation } from "@/modules/regions";
import { requireUserClient } from "@/server/auth/session";

export async function requestRelocationAction(formData: FormData): Promise<void> {
  await requireUserClient();
  const client = await sessionHouseClient();
  const person = parseRequestId(formData.get(RELOCATION_REQUEST_FIELDS.person));
  if (!client || !person) notFound();
  const form = parseRelocationRequestForm(formData);
  if (!form) redirect(relocationRequestErrorHref(person, "invalid"));
  const result = await requestRelocation(client, form);
  redirect(result.ok ? relocationRequestsHref({ done: "requested" }) : relocationRequestErrorHref(person, result.error, result.role));
}
