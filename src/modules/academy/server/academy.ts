// Participação anterior no programa (#397), com o cliente da sessão (R14). Só composição: o banco decide quem declara e quem
// decide (a coordenação nacional, R15), e só o código curto do erro sobe, nunca a mensagem. A LISTA de anos, com a situação de
// cada um, vai cifrada (ADR 0003, AAD `profile_background.academy_years_enc.<profile_id>`); em claro fica só o resumo
// `academy_has_pending`, que o servidor calcula. Como o banco não decifra, quem monta a lista nova é o servidor, e o banco só
// grava se o valor anterior ainda é o que foi lido (corrida: ano alterado ou já decidido).
import "server-only";
import { z } from "zod";
import {
  decideEntry,
  hasPending,
  mergeDeclaration,
  parseAcademyForm,
  parseStoredEntries,
  serializeEntries,
  type AcademyEntry,
} from "../domain/years";

/** O subconjunto do cliente do Supabase que este módulo usa (o da sessão, com o JWT; nunca `service_role`). */
export type AcademyClient = {
  rpc(fn: string, args: Record<string, unknown>): PromiseLike<{ data: unknown; error: unknown }>;
  from(table: string): {
    select(columns: string): { eq(column: string, value: string): { maybeSingle(): PromiseLike<{ data: unknown; error: unknown }> } };
  };
};

export type AcademyContext = { table: string; column: string; rowId: string };
export type AcademyDeps = {
  encrypt(plain: string, context: AcademyContext): Promise<string>;
  decrypt(value: string, context: AcademyContext): Promise<string>;
  /** Só para os testes: o "hoje" de quem confere os anos e carimba a decisão. */
  now?: Date;
};

export type AcademyError = "invalid" | "forbidden" | "changed" | "failed";

function codeOf(error: unknown): unknown {
  return typeof error === "object" && error !== null ? (error as { code?: unknown }).code : undefined;
}
function errorOf(error: unknown): AcademyError {
  const code = codeOf(error);
  if (code === "42501") return "forbidden";
  if (code === "22023") return "invalid";
  if (code === "P0002") return "changed";
  return "failed";
}

const yearsContext = (profileId: string): AcademyContext => ({ table: "profile_background", column: "academy_years_enc", rowId: profileId });
const nameContext = (profileId: string): AcademyContext => ({ table: "profiles", column: "display_name_enc", rowId: profileId });

const ownRow = z.object({ academy_years_enc: z.string().nullable() });

/** Abre o valor cifrado; o que não decifra ou não é uma lista de anos é `null`. */
async function openEntries(raw: string, profileId: string, deps: AcademyDeps): Promise<AcademyEntry[] | null> {
  try {
    return parseStoredEntries(await deps.decrypt(raw, yearsContext(profileId)), deps.now);
  } catch {
    return null;
  }
}

/** A lista da pessoa (com o valor cifrado lido, que volta como "valor anterior" na gravação). Falha fechado: nada declarado. */
export async function readOwnAcademy(client: AcademyClient, userId: string, deps: AcademyDeps): Promise<{ entries: AcademyEntry[]; raw: string | null }> {
  const none = { entries: [] as AcademyEntry[], raw: null };
  const { data, error } = await client.from("profile_background").select("academy_years_enc").eq("profile_id", userId).maybeSingle();
  if (error || data === null || data === undefined) return none;
  const row = ownRow.safeParse(data);
  if (!row.success || row.data.academy_years_enc === null) return none;
  const entries = await openEntries(row.data.academy_years_enc, userId, deps);
  return entries === null ? none : { entries, raw: row.data.academy_years_enc };
}

/**
 * Grava a declaração (`null` = "não", limpa). Ano novo entra pendente, ano retirado sai e ano decidido que continua marcado
 * mantém a decisão. Só chama o banco quando algo mudou, e manda o valor anterior (se alguém decidiu no meio, o banco recusa).
 */
export async function saveOwnAcademy(
  client: AcademyClient,
  userId: string,
  years: readonly number[] | null,
  deps: AcademyDeps,
): Promise<{ ok: true; changed: boolean } | { ok: false; error: AcademyError }> {
  const checked = parseAcademyForm(years === null ? { participou: "nao" } : { participou: "sim", anos: years.map(String) }, deps.now);
  if (!checked.ok) return { ok: false, error: "invalid" };
  const current = await readOwnAcademy(client, userId, deps);
  if (checked.years === null) {
    if (current.raw === null) return { ok: true, changed: false };
    const { error } = await client.rpc("set_my_academy", { p_years_enc: null, p_has_pending: null, p_expected_enc: current.raw });
    return error ? { ok: false, error: errorOf(error) } : { ok: true, changed: true };
  }
  const merged = mergeDeclaration(current.entries, checked.years);
  const same = merged.length === current.entries.length && merged.every((entry, index) => entry.year === current.entries[index]?.year);
  if (same) return { ok: true, changed: false };
  const { error } = await client.rpc("set_my_academy", {
    p_years_enc: await deps.encrypt(serializeEntries(merged), yearsContext(userId)),
    p_has_pending: hasPending(merged),
    p_expected_enc: current.raw,
  });
  return error ? { ok: false, error: errorOf(error) } : { ok: true, changed: true };
}

const queueRows = z.array(
  z.object({ profile_id: z.string(), display_name_enc: z.string(), years_enc: z.string().nullable(), declared_at: z.string().nullable() }),
);

export type PendingAcademy = { profileId: string; name: string | null; entries: AcademyEntry[]; declaredAt: string | null };

/**
 * A fila da coordenação nacional: quem tem ao menos um ano pendente. O resumo em claro só filtra; a lista decifrada é a que vale.
 * Uma linha com nome ilegível aparece sem nome; com a lista ilegível, não aparece (não há o que decidir).
 */
export async function listAcademyPending(client: AcademyClient, deps: AcademyDeps): Promise<{ ok: true; items: PendingAcademy[] } | { ok: false; error: AcademyError }> {
  const { data, error } = await client.rpc("list_academy_pending", {});
  if (error) return { ok: false, error: errorOf(error) };
  const rows = queueRows.safeParse(data);
  if (!rows.success) return { ok: false, error: "failed" };
  const items: PendingAcademy[] = [];
  for (const row of rows.data) {
    const entries = row.years_enc === null ? null : await openEntries(row.years_enc, row.profile_id, deps);
    if (entries === null || !hasPending(entries)) continue;
    let name: string | null = null;
    try {
      name = await deps.decrypt(row.display_name_enc, nameContext(row.profile_id));
    } catch {
      name = null;
    }
    items.push({ profileId: row.profile_id, name, entries, declaredAt: row.declared_at });
  }
  return { ok: true, items };
}

export type AcademyDecisionError = AcademyError | "not_pending";

/**
 * A coordenação nacional aprova ou recusa UM ano. Lê a lista, decide só esse ano (se ele ainda está pendente) e grava com o
 * valor anterior: ano alterado ou já decidido no meio dá `not_pending`. A auditoria (no banco) guarda quem, o perfil e o resultado.
 */
export async function decideAcademyYear(client: AcademyClient, input: unknown, deps: AcademyDeps): Promise<{ ok: true } | { ok: false; error: AcademyDecisionError }> {
  const parsed = z.strictObject({ profileId: z.uuid(), year: z.number().int(), approve: z.boolean() }).safeParse(input);
  if (!parsed.success) return { ok: false, error: "invalid" };
  const { profileId, year, approve } = parsed.data;
  const { data, error } = await client.from("profile_background").select("academy_years_enc").eq("profile_id", profileId).maybeSingle();
  if (error) return { ok: false, error: "failed" };
  const row = ownRow.safeParse(data);
  if (!row.success || row.data.academy_years_enc === null) return { ok: false, error: "not_pending" };
  const entries = await openEntries(row.data.academy_years_enc, profileId, deps);
  const decided = entries === null ? null : decideEntry(entries, year, approve, (deps.now ?? new Date()).toISOString());
  if (decided === null) return { ok: false, error: "not_pending" };
  const result = await client.rpc("decide_academy", {
    p_profile: profileId,
    p_expected_enc: row.data.academy_years_enc,
    p_new_enc: await deps.encrypt(serializeEntries(decided), yearsContext(profileId)),
    p_has_pending: hasPending(decided),
    p_approve: approve,
  });
  if (!result.error) return { ok: true };
  // P0002 = o valor anterior já não é o que foi lido (alguém alterou ou decidiu no meio): o ano deixou de estar pendente.
  return { ok: false, error: codeOf(result.error) === "P0002" ? "not_pending" : errorOf(result.error) };
}
