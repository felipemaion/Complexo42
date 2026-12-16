// Pedido de contato no servidor (#534). Tudo com o JWT de quem está logado (R14): o banco decide quem pede, quem decide
// e quem vê (R15), e audita. Nenhum id nem valor vai para log (R11): só códigos de erro.
import "server-only";
import { z } from "zod";
import { log as appLog, type Logger } from "@/server/log";
import { withDbDigest } from "@/server/db-error";
import {
  contactRequestWindowMs,
  isLiveReceivedRequest,
  parseContactRequestState,
  parseReceivedRequests,
  type ContactRequestDecision,
  type ContactRequestState,
  type ReceivedRequest,
} from "../domain/contact-request";
import type { ProfileDbClient } from "../types";

type Deps = { log: Logger };
const defaultDeps: Deps = { log: appLog };
const uuid = z.guid();

/** Só o código do erro, nunca a mensagem (ela pode trazer valores). */
function errorCode(error: unknown): string {
  const code = typeof error === "object" && error !== null ? (error as { code?: unknown }).code : undefined;
  return typeof code === "string" ? code.slice(0, 16) : "unknown";
}

/** O que quem olha sabe do seu pedido a `ownerId`. Falha: `null`, e o cartão não aparece. */
export async function readContactRequestState(client: ProfileDbClient, ownerId: string): Promise<ContactRequestState | null> {
  const owner = uuid.safeParse(ownerId);
  if (!owner.success) return null;
  const { data, error } = await client.rpc("contact_request_state", { p_owner: owner.data });
  if (error) return null;
  return parseContactRequestState(data);
}

/** `exists`: já há pedido no prazo (pendente, ou recusado sem a pessoa saber); a tela só mostra o estado. */
export type RequestContactResult = { status: "sent" | "exists" | "unavailable" | "failed" };

export async function requestContact(client: ProfileDbClient, ownerId: string, deps: Deps = defaultDeps): Promise<RequestContactResult> {
  const owner = uuid.safeParse(ownerId);
  if (!owner.success) return { status: "unavailable" };
  const { error } = await client.rpc("request_contact", { p_owner: owner.data });
  if (!error) {
    deps.log.info("contact_requested");
    return { status: "sent" };
  }
  const code = errorCode(error);
  if (code === "PT409") return { status: "exists" };
  if (code === "PT422") return { status: "unavailable" };
  deps.log.error("contact_request_failed", { reason: code });
  return { status: "failed" };
}

/** Os pedidos que a pessoa recebeu e ainda contam: pendentes no prazo e liberados, do mais novo. */
export async function listReceivedContactRequests(client: ProfileDbClient, userId: string, now: Date): Promise<ReceivedRequest[]> {
  const { data, error } = await client
    .from("contact_requests")
    .select("id, requester_id, status, kinds, created_at")
    .eq("owner_id", uuid.parse(userId))
    .in("status", ["pending", "granted"]);
  if (error) throw withDbDigest(new Error(`contact_requests_read_failed:${errorCode(error)}`), error);
  return parseReceivedRequests(data).filter((r) => isLiveReceivedRequest(r, now));
}

/** Quantos pedidos pendentes no prazo a pessoa tem (#591), sem trazer linha nenhuma. Falha: sem contador. */
export async function countPendingContactRequests(client: ProfileDbClient, userId: string, now: Date, deps: Deps = defaultDeps): Promise<number> {
  const { count, error } = await client
    .from("contact_requests")
    .select("id", { count: "exact", head: true })
    .eq("owner_id", uuid.parse(userId))
    .eq("status", "pending")
    .gt("created_at", new Date(now.getTime() - contactRequestWindowMs).toISOString());
  if (error) deps.log.warn("contact_requests_count_failed", { reason: errorCode(error) });
  return error ? 0 : (count ?? 0);
}

/** `closed`: o pedido não está mais pendente (expirou, já foi decidido ou não é de quem chama). */
export type DecideContactRequestResult = { status: "granted" | "refused" | "no_kinds" | "closed" | "failed" };

export async function decideContactRequest(
  client: ProfileDbClient,
  decision: ContactRequestDecision,
  deps: Deps = defaultDeps,
): Promise<DecideContactRequestResult> {
  if (decision.grant && decision.kinds.length === 0) return { status: "no_kinds" };
  const { error } = await client.rpc("decide_contact_request", { p_request: decision.id, p_grant: decision.grant, p_kinds: decision.kinds });
  if (!error) return { status: decision.grant ? "granted" : "refused" };
  const code = errorCode(error);
  if (code === "PT409" || code === "PT422") return { status: "closed" };
  deps.log.error("contact_request_decide_failed", { reason: code });
  return { status: "failed" };
}

export type RevokeContactRequestResult = { status: "revoked" | "closed" | "failed" };

export async function revokeContactRequest(client: ProfileDbClient, requestId: string, deps: Deps = defaultDeps): Promise<RevokeContactRequestResult> {
  const id = uuid.safeParse(requestId);
  if (!id.success) return { status: "closed" };
  const { error } = await client.rpc("revoke_contact_request", { p_request: id.data });
  if (!error) return { status: "revoked" };
  const code = errorCode(error);
  if (code === "PT422") return { status: "closed" };
  deps.log.error("contact_request_revoke_failed", { reason: code });
  return { status: "failed" };
}
