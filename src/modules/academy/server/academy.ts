// Participação anterior no programa (#397), com o cliente da sessão (R14). Só composição: o banco decide quem declara e quem
// decide (a coordenação nacional, R15), e só o código curto do erro sobe, nunca a mensagem. Cada ano é uma linha de
// `profile_academy_years`: o ano vai cifrado (ADR 0003, AAD `profile_academy_years.year_enc.<profile_id>`) e é identificado por um
// índice cego (HMAC do id da pessoa e do ano). A pessoa só manda QUAIS anos declara; a situação (pendente, aprovado, recusado) é do
// banco e só `decide_academy` a muda, então repetir uma lista antiga não restaura nenhuma decisão.
import "server-only";
import { z } from "zod";
import { academyYears, parseAcademyForm, type AcademyEntry, type YearState } from "../domain/years";

/** O subconjunto do cliente do Supabase que este módulo usa (o da sessão, com o JWT; nunca `service_role`). */
export type AcademyClient = {
  rpc(fn: string, args: Record<string, unknown>): PromiseLike<{ data: unknown; error: unknown }>;
  from(table: string): { select(columns: string): { eq(column: string, value: string): PromiseLike<{ data: unknown; error: unknown }> } };
};

export type AcademyContext = { table: string; column: string; rowId: string };
export type AcademyDeps = {
  encrypt(plain: string, context: AcademyContext): Promise<string>;
  decrypt(value: string, context: AcademyContext): Promise<string>;
  /** O índice cego do ano (HMAC): o mesmo ano da mesma pessoa dá sempre o mesmo valor. */
  yearBlindIndex(profileId: string, year: number): Promise<string>;
};

export type AcademyError = "invalid" | "forbidden" | "failed";

function codeOf(error: unknown): unknown {
  return typeof error === "object" && error !== null ? (error as { code?: unknown }).code : undefined;
}
function errorOf(error: unknown): AcademyError {
  const code = codeOf(error);
  if (code === "42501") return "forbidden";
  if (code === "22023") return "invalid";
  return "failed";
}

const yearContext = (profileId: string): AcademyContext => ({ table: "profile_academy_years", column: "year_enc", rowId: profileId });
const nameContext = (profileId: string): AcademyContext => ({ table: "profiles", column: "display_name_enc", rowId: profileId });

const states = z.enum(["pending", "approved", "refused"]);
const ownRows = z.array(z.object({ year_hmac: z.string(), year_enc: z.string(), state: states, decided_at: z.string().nullable() }));

/** Abre um ano cifrado; o que não decifra ou não é um ano é `null`. */
async function openYear(value: string, profileId: string, deps: AcademyDeps): Promise<number | null> {
  try {
    const year = Number(await deps.decrypt(value, yearContext(profileId)));
    // Coorte tirada da lista continua legível (aparece só o ano); a lista vale para o que se declara.
    return Number.isInteger(year) && year >= 2000 && year <= 2100 ? year : null;
  } catch {
    return null;
  }
}

/**
 * Os anos da pessoa, cada um com a situação que o banco guarda. `unreadable` conta os que não abrem (chave trocada): a tela avisa
 * e a pessoa pode apagar ou refazer a lista. Erro de leitura é erro (não parece "nada declarado").
 */
export async function readOwnAcademy(
  client: AcademyClient,
  userId: string,
  deps: AcademyDeps,
): Promise<{ entries: AcademyEntry[]; hmacs: string[]; unreadable: number } | { error: "failed" }> {
  const { data, error } = await client.from("profile_academy_years").select("year_hmac, year_enc, state, decided_at").eq("profile_id", userId);
  const rows = error ? null : ownRows.safeParse(data);
  if (!rows?.success) return { error: "failed" };
  const entries: AcademyEntry[] = [];
  let unreadable = 0;
  for (const row of rows.data) {
    const year = await openYear(row.year_enc, userId, deps);
    if (year === null) unreadable += 1;
    else entries.push(row.decided_at === null ? { year, state: row.state as YearState } : { year, state: row.state as YearState, decidedAt: row.decided_at });
  }
  return { entries: entries.sort((a, b) => a.year - b.year), hmacs: rows.data.map((row) => row.year_hmac), unreadable };
}

/**
 * Grava a declaração (`null` = "não", apaga tudo). Manda só o índice e o ano cifrado de cada ano: nenhuma situação. O banco mantém
 * as linhas que já existem (com a decisão), cria as novas como pendentes e apaga as retiradas. Só chama o banco quando o conjunto
 * de anos mudou. Se não consegue ler o que há gravado, falha (não grava às cegas); "não" apaga mesmo que a lista esteja ilegível.
 */
export async function saveOwnAcademy(
  client: AcademyClient,
  userId: string,
  years: readonly number[] | null,
  deps: AcademyDeps,
): Promise<{ ok: true; changed: boolean } | { ok: false; error: AcademyError }> {
  const checked = parseAcademyForm(years === null ? { participou: "nao" } : { participou: "sim", anos: years.map(String) });
  if (!checked.ok) return { ok: false, error: "invalid" };
  const current = await readOwnAcademy(client, userId, deps);
  if ("error" in current) return { ok: false, error: "failed" };
  if (checked.years === null) {
    if (current.hmacs.length === 0) return { ok: true, changed: false };
    const { error } = await client.rpc("set_my_academy", { p_years: null });
    return error ? { ok: false, error: errorOf(error) } : { ok: true, changed: true };
  }
  const wanted = await Promise.all(
    checked.years.map(async (year) => ({ hmac: await deps.yearBlindIndex(userId, year), enc: await deps.encrypt(String(year), yearContext(userId)) })),
  );
  const same = wanted.length === current.hmacs.length && wanted.every((item) => current.hmacs.includes(item.hmac));
  if (same && current.unreadable === 0) return { ok: true, changed: false };
  const { error } = await client.rpc("set_my_academy", { p_years: wanted });
  return error ? { ok: false, error: errorOf(error) } : { ok: true, changed: true };
}

const queueRows = z.array(
  z.object({ profile_id: z.string(), display_name_enc: z.string(), year_ref: z.string(), year_enc: z.string(), declared_at: z.string().nullable() }),
);

export type PendingAcademy = { profileId: string; name: string | null; entries: AcademyEntry[]; declaredAt: string | null };

/**
 * A fila da coordenação nacional: um item por pessoa, com os anos pendentes. Nome ilegível aparece sem nome; ano ilegível some
 * (não há o que mostrar nem decidir).
 */
export async function listAcademyPending(client: AcademyClient, deps: AcademyDeps): Promise<{ ok: true; items: PendingAcademy[] } | { ok: false; error: AcademyError }> {
  const { data, error } = await client.rpc("list_academy_pending", {});
  if (error) return { ok: false, error: errorOf(error) };
  const rows = queueRows.safeParse(data);
  if (!rows.success) return { ok: false, error: "failed" };
  const items = new Map<string, PendingAcademy>();
  for (const row of rows.data) {
    const year = await openYear(row.year_enc, row.profile_id, deps);
    if (year === null) continue;
    let item = items.get(row.profile_id);
    if (!item) {
      let name: string | null = null;
      try {
        name = await deps.decrypt(row.display_name_enc, nameContext(row.profile_id));
      } catch {
        name = null;
      }
      item = { profileId: row.profile_id, name, entries: [], declaredAt: row.declared_at };
      items.set(row.profile_id, item);
    }
    item.entries.push({ year, state: "pending" });
    if (row.declared_at !== null && (item.declaredAt === null || row.declared_at < item.declaredAt)) item.declaredAt = row.declared_at;
  }
  return { ok: true, items: [...items.values()].map((item) => ({ ...item, entries: item.entries.sort((a, b) => a.year - b.year) })) };
}

export type AcademyDecisionError = AcademyError | "not_pending";

/**
 * A coordenação nacional aprova ou recusa UM ano. O banco só decide se o ano ainda está pendente: já decidido, retirado ou
 * inexistente dá `P0002` (aqui, `not_pending`). A auditoria (no banco) guarda quem, o perfil e o resultado, sem o ano.
 */
export async function decideAcademyYear(client: AcademyClient, input: unknown, deps: AcademyDeps): Promise<{ ok: true } | { ok: false; error: AcademyDecisionError }> {
  const parsed = z.strictObject({ profileId: z.uuid(), year: z.number().int(), approve: z.boolean() }).safeParse(input);
  if (!parsed.success) return { ok: false, error: "invalid" };
  const { profileId, year, approve } = parsed.data;
  const { error } = await client.rpc("decide_academy", { p_profile: profileId, p_year_hmac: await deps.yearBlindIndex(profileId, year), p_approve: approve });
  if (!error) return { ok: true };
  return { ok: false, error: codeOf(error) === "P0002" ? "not_pending" : errorOf(error) };
}

const cohortRows = z.array(z.tuple([z.string(), z.string()]));
/** Índices calculados antes de devolver o laço de eventos: poucos milissegundos por lote (#500: CPU presa derruba o app). */
export const indexBatch = 2000;

export type CohortDeps = {
  /** O índice cego do ano em versão síncrona (o mesmo valor de `yearBlindIndex`). */
  yearIndexer(): Promise<(profileId: string, year: number) => string>;
  /** Só para os testes: como devolver o laço de eventos. */
  pause?(): Promise<void>;
};

const nextTurn = () => new Promise<void>((resolve) => setImmediate(resolve));

/**
 * Quem tem coorte CONFIRMADA entre as pedidas (`"all"`: qualquer uma), no que quem chama pode ler (#519). O ano está
 * cifrado e o índice cego é por pessoa, então o banco entrega (pessoa, índice) dos anos aprovados e aqui se calcula o
 * índice de cada coorte pedida para cada pessoa. Nada é decifrado. Casa só quem tem um índice IGUAL ao de uma coorte
 * pedida (nunca por exclusão: um ano que saiu da lista não entra). A resposta só serve para ESTREITAR a busca.
 */
export async function academyCohortMembers(
  client: Pick<AcademyClient, "rpc">,
  search: "skills" | "name",
  wanted: readonly number[] | "all",
  deps: CohortDeps,
): Promise<{ ok: true; ids: string[] } | { ok: false; error: AcademyError | "rate_limited" }> {
  // Os anos vêm da URL: só valem os configurados (o que também limita a conta por pessoa). Nenhum que valha é pedido inválido.
  const years = wanted === "all" ? wanted : academyYears().filter((year) => wanted.includes(year));
  if (years !== "all" && years.length === 0) return { ok: false, error: "invalid" };
  // O banco conta no limite da busca antes de entregar: quem estourou não paga a varredura nem os índices.
  const { data, error } = await client.rpc("academy_cohort_candidates", { p_search: search });
  if (error) return { ok: false, error: codeOf(error) === "54000" ? "rate_limited" : errorOf(error) };
  const rows = cohortRows.safeParse(data ?? []);
  if (!rows.success) return { ok: false, error: "failed" };
  const approved = new Map<string, Set<string>>();
  for (const [profileId, hmac] of rows.data) {
    const known = approved.get(profileId);
    if (known) known.add(hmac);
    else approved.set(profileId, new Set([hmac]));
  }
  if (years === "all") return { ok: true, ids: [...approved.keys()] };
  const index = await deps.yearIndexer();
  const pause = deps.pause ?? nextTurn;
  const ids: string[] = [];
  let sinceBreak = 0;
  for (const [profileId, hmacs] of approved) {
    for (const year of years) {
      sinceBreak += 1;
      if (hmacs.has(index(profileId, year))) {
        ids.push(profileId);
        break;
      }
    }
    if (sinceBreak >= indexBatch) {
      sinceBreak = 0;
      await pause();
    }
  }
  return { ok: true, ids };
}
