"use server";
// Server action de "Quem vê meu contato" (#119). Só composição: sessão (JWT da pessoa) + serviço
// do módulo de perfis, que valida (Zod) e grava pela função `set_contact_visibility`. Depois
// volta para a tela, que lê a escolha de novo do banco: a mudança aparece e vale na hora.
import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import {
  CONTACT_REQUEST_OUTCOME_PARAM,
  CONTACT_VISIBILITY_PATH,
  CONTACT_VISIBILITY_STATUS_PARAM,
  decideContactRequest,
  parseContactRequestDecision,
  revokeContactRequest,
  setContactVisibility,
  type ContactRequestOutcome,
} from "@/modules/profiles";
import { HOME_PATH } from "@/server/auth/routes";
import { requireUserClient } from "@/server/auth/session";

export async function setContactVisibilityAction(formData: FormData): Promise<void> {
  const { client } = await requireUserClient();
  const result = await setContactVisibility(client, { kind: formData.get("kind"), scope: formData.get("scope") });
  // Bloqueado: requireUser encerra a sessão na próxima página.
  if (result.status === "forbidden") redirect(HOME_PATH);
  revalidatePath(CONTACT_VISIBILITY_PATH);
  const status = result.status === "saved" ? "salva" : "erro";
  redirect(`${CONTACT_VISIBILITY_PATH}?${CONTACT_VISIBILITY_STATUS_PARAM}=${status}`);
}

function backToRequests(outcome: ContactRequestOutcome): never {
  revalidatePath(CONTACT_VISIBILITY_PATH);
  redirect(`${CONTACT_VISIBILITY_PATH}?${CONTACT_REQUEST_OUTCOME_PARAM}=${outcome}#pedidos-de-contato`);
}

/** Liberar (com os tipos marcados) ou recusar um pedido de contato recebido (#534). O banco confere que é do dono. */
export async function decideContactRequestAction(formData: FormData): Promise<void> {
  const { client } = await requireUserClient();
  const decision = parseContactRequestDecision(formData);
  if (!decision) backToRequests("erro");
  const result = await decideContactRequest(client, decision);
  const outcomes: Record<typeof result.status, ContactRequestOutcome> = {
    granted: "liberado",
    refused: "recusado",
    no_kinds: "sem-tipo",
    closed: "erro",
    failed: "erro",
  };
  backToRequests(outcomes[result.status]);
}

/** Deixar de liberar o contato (#534). Quem pediu passa a ver "não liberado". */
export async function revokeContactRequestAction(formData: FormData): Promise<void> {
  const { client } = await requireUserClient();
  const id = formData.get("pedido");
  const result = await revokeContactRequest(client, typeof id === "string" ? id : "");
  backToRequests(result.status === "revoked" ? "revogado" : "erro");
}
