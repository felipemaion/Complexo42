// Membros da casa (#540, PR 7b): a lista da tela do coordenador de casa. O banco recorta pelo papel da tela (casa e
// território, `house_members_in`); aqui só se decifram os nomes (`profile_names`, a mesma regra da RLS). Encerrar o
// vínculo (#702, ADR 0017) é pela RPC auditada: o banco decide quem alcança e nunca o próprio vínculo (R15).
import "server-only";
import { z } from "zod";
import type { CoordinationCrypto } from "./coordination";
import { readNames } from "./coordination-views";
import type { HouseClient } from "../types";

/** `hasRole`: a pessoa tem papel ativo, e perde a coordenação se ficar sem casa (a confirmação avisa). */
export type HouseMember = { id: string; name: string | null; unit: string; since: string; hasRole: boolean };

const rows = z.array(z.object({ profile_id: z.guid(), unit_name: z.string(), accepted_at: z.string(), has_role: z.boolean() }));

/** Os membros da casa `house` no território `unitId`, para quem coordena essa casa ali; `null` se a leitura falhar. */
export async function readHouseMembers(client: HouseClient, house: string, unitId: string, crypto: CoordinationCrypto): Promise<HouseMember[] | null> {
  const unit = z.guid().safeParse(unitId);
  if (!unit.success) return null;
  const { data, error } = await client.rpc("house_members_in", { p_house: house, p_unit: unit.data });
  const parsed = error ? null : rows.safeParse(data ?? []);
  if (!parsed?.success) return null;
  const names = await readNames(client, parsed.data.map((row) => row.profile_id), crypto);
  return parsed.data.map((row) => ({
    id: row.profile_id,
    name: names.get(row.profile_id) ?? null,
    unit: row.unit_name,
    since: row.accepted_at,
    hasRole: row.has_role,
  }));
}

export type EndHouseResult = { ok: true } | { ok: false; error: "invalid" | "forbidden" | "failed" };

/** Encerra o vínculo de casa de `profileId` (`end_house_membership`, que audita). Recusa do banco: `forbidden`. */
export async function endHouseMembership(client: HouseClient, profileId: unknown): Promise<EndHouseResult> {
  const id = z.guid().safeParse(profileId);
  if (!id.success) return { ok: false, error: "invalid" };
  const { error } = await client.rpc("end_house_membership", { p_profile: id.data });
  if (!error) return { ok: true };
  const code = typeof error === "object" && error !== null ? (error as { code?: unknown }).code : undefined;
  return { ok: false, error: code === "42501" ? "forbidden" : "failed" };
}

const endedRow = z.object({ house_key: z.string(), ended_by: z.string().nullable(), moved: z.boolean() }).nullable();

/**
 * A casa cujo vínculo a coordenação encerrou por último (#702), para a tela da casa avisar e dizer que a volta para
 * ela é com a coordenação; `null` se o último encerramento foi da própria pessoa, uma troca, ou se a leitura falhar.
 * A pessoa lê os próprios vínculos, mesmo sem casa (RLS, `is_onboarding_member`).
 */
export async function readEndedHouse(client: HouseClient, userId: string): Promise<string | null> {
  const { data, error } = await client
    .from("house_members")
    .select("house_key, ended_by, moved")
    .eq("profile_id", userId)
    .not("left_at", "is", null)
    .order("left_at", { ascending: false })
    .limit(1)
    .maybeSingle();
  const row = error ? null : endedRow.safeParse(data);
  if (!row?.success || !row.data) return null;
  return row.data.ended_by !== userId && !row.data.moved ? row.data.house_key : null;
}
