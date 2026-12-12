"use server";
// "Ver contato" (#48, ADR 0010). Só composição: sessão (JWT, R14), Zod na entrada e `viewMemberContact`; o banco decide
// quem vê, registra o acesso (sem o valor) e limita a 60 pessoas por hora. O valor decifrado só volta no resultado
// desta chamada, nunca em URL, lista nem log. Entrada inválida e "sem permissão" dão a mesma resposta.
import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { z } from "zod";
import {
  REQUEST_SENT_PARAM,
  contactKinds,
  requestContact,
  viewMemberContact,
  viewStateFromContact,
  type ContactKind,
  type ViewContactState,
} from "@/modules/profiles";
import { HOME_PATH, personPath } from "@/server/auth/routes";
import { requireUserClient } from "@/server/auth/session";

const isKind = (value: unknown): value is ContactKind => typeof value === "string" && (contactKinds as readonly string[]).includes(value);

export async function viewContactAction(_previous: ViewContactState, formData: FormData): Promise<ViewContactState> {
  const { client } = await requireUserClient();
  const target = formData.get("alvo");
  const kind = formData.get("tipo");
  if (!isKind(kind)) return { status: "forbidden", kind: "whatsapp" };
  if (typeof target !== "string") return { status: "forbidden", kind };
  const result = await viewMemberContact(client, target, kind);
  if (result.status === "ok") return viewStateFromContact(kind, result.contact);
  return { status: result.status, kind };
}

/**
 * "Pedir contato" (#534). O banco confere se os dois são colegas e usa a equipe de quem pede. Já havia pedido no prazo
 * (pendente, ou recusado sem a pessoa saber): volta ao perfil sem aviso, e o cartão mostra o estado.
 */
export async function requestContactAction(formData: FormData): Promise<void> {
  const { client } = await requireUserClient();
  const target = z.guid().safeParse(formData.get("alvo"));
  if (!target.success) redirect(HOME_PATH);
  const result = await requestContact(client, target.data);
  const path = personPath(target.data);
  revalidatePath(path);
  if (result.status === "exists") redirect(path);
  redirect(`${path}?${REQUEST_SENT_PARAM}=${result.status === "sent" ? "pedido" : "erro"}`);
}
