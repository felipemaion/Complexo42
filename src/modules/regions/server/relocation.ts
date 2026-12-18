// Remanejamento no servidor (#743, ADR 0028), com o cliente do JWT de quem está logado (R14): o banco confere quem pode
// em cada função. Só o código curto do erro sobe (R11); o nome da pessoa é decifrado aqui (R13).
import "server-only";
import { z } from "zod";
import { decryptField } from "@/server/crypto";
import { log } from "@/server/log";
import { groupTargets, relocateErrorOf, relocationRoles, targetRow, type RelocateResult, type RelocationGroup, type RelocationRole } from "../domain/relocation";
import type { RegionsClient } from "./regions";

type Decrypt = typeof decryptField;
export type RelocationOptions = { name: string | null; current: string; blockingRole: RelocationRole | null; groups: RelocationGroup[] };

const uuid = z.uuid();
const optionsRow = z.object({
  name_enc: z.string().nullable(),
  current: z.string(),
  blocking_role: z.string().nullable(),
  targets: z.array(targetRow),
});
const ids = z.array(z.string());
const previewRow = z.object({ team: z.string().nullable(), leaves_team: z.boolean(), open_tasks: z.number().int().nonnegative() });
const myRows = z.array(z.object({ unit_name: z.string(), relocated_at: z.string() }));

const codeOf = (error: unknown) => {
  const code = typeof error === "object" && error !== null ? (error as { code?: unknown }).code : undefined;
  return typeof code === "string" && /^[A-Za-z0-9_]{1,12}$/.test(code) ? code : "unknown";
};

/** O que a tela "Remanejar" mostra; `forbidden` quando quem chama não pode remanejar a pessoa (a página dá 404). */
export async function readRelocationOptions(
  client: RegionsClient,
  person: string,
  decrypt: Decrypt,
): Promise<{ ok: true; options: RelocationOptions } | { ok: false; error: "forbidden" | "failed" }> {
  if (!uuid.safeParse(person).success) return { ok: false, error: "forbidden" };
  const { data, error } = await client.rpc("relocation_options", { p_person: person });
  if (error) {
    log.warn("relocation_options_failed", { reason: codeOf(error) });
    return { ok: false, error: "failed" };
  }
  if (data === null) return { ok: false, error: "forbidden" };
  const parsed = optionsRow.safeParse(data);
  if (!parsed.success) return { ok: false, error: "failed" };
  const row = parsed.data;
  const name = row.name_enc ? await decrypt(row.name_enc, { table: "profiles", column: "display_name_enc", rowId: person }).catch(() => null) : null;
  const role = row.blocking_role;
  const blockingRole = role !== null && (relocationRoles as readonly string[]).includes(role) ? (role as RelocationRole) : null;
  return { ok: true, options: { name, current: row.current, blockingRole, groups: groupTargets(row.targets) } };
}

export type RelocationPreview = { team: string | null; leavesTeam: boolean; openTasks: number };

/** Para a confirmação: a equipe atual, se a pessoa sai dela e quantas tarefas abertas ficam sem responsável. Nulo: sem prévia. */
export async function readRelocationPreview(client: RegionsClient, person: string, to: string): Promise<RelocationPreview | null> {
  if (!uuid.safeParse(person).success || !uuid.safeParse(to).success) return null;
  const { data, error } = await client.rpc("relocation_preview", { p_person: person, p_to: to });
  if (error) {
    log.warn("relocation_preview_failed", { reason: codeOf(error) });
    return null;
  }
  const parsed = previewRow.safeParse(data);
  return parsed.success ? { team: parsed.data.team, leavesTeam: parsed.data.leaves_team, openTasks: parsed.data.open_tasks } : null;
}

export async function relocatePerson(client: RegionsClient, person: string, to: string): Promise<RelocateResult> {
  const { error } = await client.rpc("relocate_person", { p_person: person, p_to: to });
  if (!error) return { ok: true };
  const mapped = relocateErrorOf(error);
  if (mapped.error === "failed") log.warn("relocate_person_failed", { reason: codeOf(error) });
  return { ok: false, ...mapped };
}

/** Das pessoas do resultado da busca, as que quem busca pode remanejar. Falha: ninguém ganha o link. */
export async function readRelocatable(client: RegionsClient, people: readonly string[]): Promise<Set<string>> {
  if (people.length === 0) return new Set();
  const { data, error } = await client.rpc("relocatable_people", { p_ids: [...people] });
  const parsed = ids.safeParse(data ?? []);
  if (error || !parsed.success) {
    if (error) log.warn("relocatable_people_failed", { reason: codeOf(error) });
    return new Set();
  }
  return new Set(parsed.data);
}

/** O aviso da própria pessoa: o último remanejamento dos últimos 14 dias, sem quem remanejou. Falha: sem aviso. */
export async function readMyRelocation(client: RegionsClient): Promise<{ unit: string; at: string } | null> {
  const { data, error } = await client.rpc("my_relocation", {});
  const parsed = myRows.safeParse(data ?? []);
  if (error || !parsed.success || parsed.data.length === 0) return null;
  const [row] = parsed.data;
  return row ? { unit: row.unit_name, at: row.relocated_at } : null;
}
