// Participação anterior no programa (#397), com o cliente da sessão (R14). Só composição: o banco decide quem declara e quem
// decide (a coordenação nacional, R15), e só o código curto do erro sobe, nunca a mensagem. Os anos vão cifrados (ADR 0003,
// AAD `profile_background.academy_years_enc.<profile_id>`); o estado fica em claro.
import "server-only";
import { z } from "zod";
import { parseAcademyForm, parseStoredYears, serializeYears } from "../domain/years";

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
  /** Só para os testes: o "hoje" de quem confere os anos. */
  now?: Date;
};

export type AcademyState = "pending" | "approved" | "refused";
export type AcademyError = "invalid" | "forbidden" | "failed";

function errorOf(error: unknown): AcademyError {
  const code = typeof error === "object" && error !== null ? (error as { code?: unknown }).code : undefined;
  if (code === "42501") return "forbidden";
  if (code === "22023") return "invalid";
  return "failed";
}

const yearsContext = (profileId: string): AcademyContext => ({ table: "profile_background", column: "academy_years_enc", rowId: profileId });
const nameContext = (profileId: string): AcademyContext => ({ table: "profiles", column: "display_name_enc", rowId: profileId });

const ownRow = z.object({ academy_years_enc: z.string().nullable(), academy_state: z.enum(["pending", "approved", "refused"]).nullable() });

/** A declaração da própria pessoa. Falha fechado: erro, valor ilegível ou estado desconhecido viram "nada declarado". */
export async function readOwnAcademy(client: AcademyClient, userId: string, deps: AcademyDeps): Promise<{ years: number[]; state: AcademyState | null }> {
  const none = { years: [] as number[], state: null };
  const { data, error } = await client.from("profile_background").select("academy_years_enc, academy_state").eq("profile_id", userId).maybeSingle();
  if (error || data === null || data === undefined) return none;
  const row = ownRow.safeParse(data);
  if (!row.success || row.data.academy_years_enc === null || row.data.academy_state === null) return none;
  try {
    const years = parseStoredYears(await deps.decrypt(row.data.academy_years_enc, yearsContext(userId)), deps.now);
    return years === null ? none : { years, state: row.data.academy_state };
  } catch {
    return none;
  }
}

/**
 * Grava a declaração (`null` = "não", limpa). Só chama o banco quando algo mudou: os mesmos anos já gravados não voltam a
 * pendente (o valor cifrado muda a cada cifra, então a comparação é feita aqui, pelos anos decifrados).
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
  const wanted = checked.years;
  const same = wanted === null ? current.state === null : current.state !== null && serializeYears(current.years) === serializeYears(wanted);
  if (same) return { ok: true, changed: false };
  const sealed = wanted === null ? null : await deps.encrypt(serializeYears(wanted), yearsContext(userId));
  const { error } = await client.rpc("set_my_academy", { p_years_enc: sealed });
  return error ? { ok: false, error: errorOf(error) } : { ok: true, changed: true };
}

const queueRows = z.array(
  z.object({ profile_id: z.string(), display_name_enc: z.string(), years_enc: z.string().nullable(), declared_at: z.string().nullable() }),
);

export type PendingAcademy = { profileId: string; name: string | null; years: number[]; declaredAt: string | null };

/** A fila da coordenação nacional. Uma linha ilegível aparece sem nome ou sem anos, sem derrubar a fila. */
export async function listAcademyPending(client: AcademyClient, deps: AcademyDeps): Promise<{ ok: true; items: PendingAcademy[] } | { ok: false; error: AcademyError }> {
  const { data, error } = await client.rpc("list_academy_pending", {});
  if (error) return { ok: false, error: errorOf(error) };
  const rows = queueRows.safeParse(data);
  if (!rows.success) return { ok: false, error: "failed" };
  const open = async (value: string | null, context: AcademyContext): Promise<string | null> => {
    if (value === null) return null;
    try {
      return await deps.decrypt(value, context);
    } catch {
      return null;
    }
  };
  const items: PendingAcademy[] = [];
  for (const row of rows.data) {
    const rawYears = await open(row.years_enc, yearsContext(row.profile_id));
    items.push({
      profileId: row.profile_id,
      name: await open(row.display_name_enc, nameContext(row.profile_id)),
      years: (rawYears === null ? null : parseStoredYears(rawYears, deps.now)) ?? [],
      declaredAt: row.declared_at,
    });
  }
  return { ok: true, items };
}

export type AcademyDecisionError = AcademyError | "not_pending";

/** A coordenação nacional aprova ou recusa; o banco confere o escopo e audita. */
export async function decideAcademy(client: AcademyClient, input: unknown): Promise<{ ok: true } | { ok: false; error: AcademyDecisionError }> {
  const parsed = z.strictObject({ profileId: z.uuid(), approve: z.boolean() }).safeParse(input);
  if (!parsed.success) return { ok: false, error: "invalid" };
  const { error } = await client.rpc("decide_academy", { p_profile: parsed.data.profileId, p_approve: parsed.data.approve });
  if (!error) return { ok: true };
  const code = typeof error === "object" && error !== null ? (error as { code?: unknown }).code : undefined;
  return { ok: false, error: code === "P0002" ? "not_pending" : errorOf(error) };
}
