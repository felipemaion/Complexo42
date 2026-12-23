// Pedido de remanejamento no servidor (#753, ADR 0028 §7), com o JWT de quem está logado (R14): o banco confere quem pede
// e quem decide. Os nomes são decifrados aqui (R13); só o código curto do erro sobe (R11).
import "server-only";
import { z } from "zod";
import { decryptField } from "@/server/crypto";
import { log } from "@/server/log";
import { groupTargets, relocationRoles, targetRow, type RelocationGroup, type RelocationRole } from "../domain/relocation";
import {
  relocationReasons,
  relocationRequestErrorOf,
  relocationRequestStatuses,
  type RelocationReason,
  type RelocationRequestForm,
  type RelocationRequestResult,
  type RelocationRequestStatus,
} from "../domain/relocation-request";
import type { RegionsClient } from "./regions";

type Decrypt = typeof decryptField;

const optionsRow = z.object({
  name_enc: z.string().nullable(),
  current: z.string(),
  blocking_role: z.string().nullable(),
  has_pending: z.boolean(),
  targets: z.array(targetRow),
});
const ids = z.array(z.string());
const queueRows = z.array(
  z.object({
    id: z.string(),
    profile_id: z.string(),
    name_enc: z.string().nullable(),
    from_name: z.string(),
    to_id: z.string(),
    to_name: z.string(),
    reason: z.enum(relocationReasons),
    reason_note: z.string().nullable(),
    requester_id: z.string().nullable(),
    requester_name_enc: z.string().nullable(),
    created_at: z.string(),
    expires_at: z.string(),
  }),
);
const mineRows = z.array(
  z.object({
    id: z.string(),
    profile_id: z.string(),
    name_enc: z.string().nullable(),
    from_name: z.string(),
    to_name: z.string(),
    reason: z.enum(relocationReasons),
    reason_note: z.string().nullable(),
    status: z.enum(relocationRequestStatuses),
    created_at: z.string(),
    closed_at: z.string().nullable(),
  }),
);

export type RelocationRequestOptions = { name: string | null; current: string; blockingRole: RelocationRole | null; hasPending: boolean; groups: RelocationGroup[] };
export type RelocationToDecide = {
  id: string; personId: string; name: string | null; from: string; toId: string; to: string; reason: RelocationReason; note: string | null;
  requester: string | null; createdAt: string; expiresAt: string;
};
export type MyRelocationRequest = {
  id: string; name: string | null; from: string; to: string; reason: RelocationReason; note: string | null; status: RelocationRequestStatus; createdAt: string; closedAt: string | null;
};

const codeOf = (error: unknown): string => {
  const code = typeof error === "object" && error !== null ? (error as { code?: unknown }).code : undefined;
  return typeof code === "string" && /^[A-Za-z0-9_]{1,12}$/.test(code) ? code : "unknown";
};

/** O nome decifrado; nulo se não veio ou não decifra. */
async function openName(decrypt: Decrypt, value: string | null, rowId: string | null): Promise<string | null> {
  if (value === null || rowId === null) return null;
  return decrypt(value, { table: "profiles", column: "display_name_enc", rowId }).catch(() => null);
}

/** O que a tela do pedido mostra; `forbidden` quando quem chama não pode pedir por esta pessoa (a página dá 404). */
export async function readRelocationRequestOptions(
  client: RegionsClient,
  person: string,
  decrypt: Decrypt,
): Promise<{ ok: true; options: RelocationRequestOptions } | { ok: false; error: "forbidden" | "failed" }> {
  if (!z.uuid().safeParse(person).success) return { ok: false, error: "forbidden" };
  const { data, error } = await client.rpc("relocation_request_options", { p_person: person });
  if (!error && data === null) return { ok: false, error: "forbidden" };
  const parsed = error ? null : optionsRow.safeParse(data);
  if (!parsed?.success) {
    log.warn("relocation_request_options_failed", { reason: error ? codeOf(error) : "shape" });
    return { ok: false, error: "failed" };
  }
  const row = parsed.data;
  return {
    ok: true,
    options: {
      name: await openName(decrypt, row.name_enc, person),
      current: row.current,
      blockingRole: relocationRoles.find((role) => role === row.blocking_role) ?? null,
      hasPending: row.has_pending,
      groups: groupTargets(row.targets),
    },
  };
}

/** Das pessoas do resultado da busca, as que quem busca pode pedir. Falha: ninguém ganha o link. */
export async function readRequestable(client: RegionsClient, people: readonly string[]): Promise<Set<string>> {
  if (people.length === 0) return new Set();
  const { data, error } = await client.rpc("relocation_requestable_people", { p_ids: [...people] });
  const parsed = error ? null : ids.safeParse(data ?? []);
  if (!parsed?.success) {
    log.warn("relocation_requestable_failed", { reason: error ? codeOf(error) : "shape" });
    return new Set();
  }
  return new Set(parsed.data);
}

/** Os pedidos que esperam a decisão de quem chama, do mais antigo; nulo quando a leitura falha. */
export async function readRelocationsToDecide(client: RegionsClient, decrypt: Decrypt): Promise<RelocationToDecide[] | null> {
  const { data, error } = await client.rpc("relocation_requests_to_decide", {});
  const parsed = error ? null : queueRows.safeParse(data ?? []);
  if (!parsed?.success) {
    log.warn("relocations_to_decide_failed", { reason: error ? codeOf(error) : "shape" });
    return null;
  }
  return Promise.all(
    parsed.data.map(async (row) => ({
      id: row.id,
      personId: row.profile_id,
      name: await openName(decrypt, row.name_enc, row.profile_id),
      from: row.from_name,
      toId: row.to_id,
      to: row.to_name,
      reason: row.reason,
      note: row.reason_note,
      requester: await openName(decrypt, row.requester_name_enc, row.requester_id),
      createdAt: row.created_at,
      expiresAt: row.expires_at,
    })),
  );
}

/** Os pedidos feitos por quem chama; nulo quando a leitura falha. */
export async function readMyRelocationRequests(client: RegionsClient, decrypt: Decrypt): Promise<MyRelocationRequest[] | null> {
  const { data, error } = await client.rpc("my_relocation_requests", {});
  const parsed = error ? null : mineRows.safeParse(data ?? []);
  if (!parsed?.success) {
    log.warn("my_relocation_requests_failed", { reason: error ? codeOf(error) : "shape" });
    return null;
  }
  return Promise.all(
    parsed.data.map(async (row) => ({
      id: row.id,
      name: await openName(decrypt, row.name_enc, row.profile_id),
      from: row.from_name,
      to: row.to_name,
      reason: row.reason,
      note: row.reason_note,
      status: row.status,
      createdAt: row.created_at,
      closedAt: row.closed_at,
    })),
  );
}

async function run(client: RegionsClient, fn: string, args: Record<string, unknown>): Promise<RelocationRequestResult> {
  const { error } = await client.rpc(fn, args);
  if (!error) return { ok: true };
  const mapped = relocationRequestErrorOf(error);
  if (mapped.error === "failed") log.warn("relocation_request_write_failed", { action: fn, reason: codeOf(error) });
  return { ok: false, ...mapped };
}

export const requestRelocation = (client: RegionsClient, request: RelocationRequestForm): Promise<RelocationRequestResult> =>
  run(client, "request_relocation", { p_person: request.person, p_to: request.to, p_reason: request.reason, p_note: request.note });

export const cancelRelocationRequest = (client: RegionsClient, request: string): Promise<RelocationRequestResult> =>
  run(client, "cancel_relocation_request", { p_request: request });

/** Aprovar remaneja a pessoa, no banco, por `relocate_person`. */
export const decideRelocationRequest = (client: RegionsClient, request: string, approve: boolean): Promise<RelocationRequestResult> =>
  run(client, "decide_relocation_request", { p_request: request, p_approve: approve });
