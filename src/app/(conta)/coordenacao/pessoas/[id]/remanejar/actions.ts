"use server";
// Grava o remanejamento (#743, ADR 0028). Conforto, não segurança (R15): `relocate_person` confere de novo quem pode,
// o destino e o papel na origem. Só o código curto do erro (e o papel, de uma lista fechada) volta pela URL.
import { notFound, redirect } from "next/navigation";
import { sessionHouseClient } from "@/modules/houses";
import { parseRelocateForm, relocatePerson, relocationHref } from "@/modules/regions";
import { requireUserClient } from "@/server/auth/session";

export async function relocateAction(formData: FormData): Promise<void> {
  await requireUserClient();
  const client = await sessionHouseClient();
  const form = parseRelocateForm(formData);
  if (!client || !form) notFound();
  const result = await relocatePerson(client, form.person, form.to);
  redirect(result.ok ? relocationHref(form.person, { result: "ok" }) : relocationHref(form.person, { result: result.error, ...(result.role && { role: result.role }) }));
}
