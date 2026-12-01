// Participação anterior no programa (#397). Função pura: os anos que se pode marcar (de 2020 até o ano anterior ao atual, a
// lista cresce sozinha), a conferência do formulário e o formato que vai cifrado: cada ano com a sua situação (pendente,
// aprovado ou recusado). Cada ano conta uma vez, e a coordenação nacional decide ano a ano.

export const academyFirstYear = 2020;

/** O ano de hoje em Brasília (a virada do ano é a de lá, não a UTC). */
function currentYear(now: Date): number {
  return Number(new Intl.DateTimeFormat("en-CA", { timeZone: "America/Sao_Paulo", year: "numeric" }).format(now));
}

/** Os anos que se pode marcar: de 2020 até o ano anterior ao atual. */
export function academyYears(now: Date): number[] {
  const last = currentYear(now) - 1;
  return Array.from({ length: Math.max(0, last - academyFirstYear + 1) }, (_, k) => academyFirstYear + k);
}

export type AcademyFormResult = { ok: true; years: number[] | null } | { ok: false; error: "invalid" };

/**
 * Lê o formulário: `participou` ("sim" ou "nao") e `anos` (um valor por ano marcado). "não" limpa (sem anos); "sim" exige
 * ao menos um ano, cada um entre 2020 e o ano anterior, sem repetir. Qualquer outra coisa é "invalid".
 */
export function parseAcademyForm(raw: { participou?: unknown; anos?: unknown[] }, now: Date = new Date()): AcademyFormResult {
  const invalid: AcademyFormResult = { ok: false, error: "invalid" };
  if (raw.participou === "nao") return { ok: true, years: null };
  if (raw.participou !== "sim") return invalid;
  const allowed = new Set(academyYears(now));
  const years: number[] = [];
  for (const value of raw.anos ?? []) {
    if (typeof value !== "string" || !/^[0-9]{4}$/.test(value)) return invalid;
    const year = Number(value);
    if (!allowed.has(year) || years.includes(year)) return invalid;
    years.push(year);
  }
  if (years.length === 0) return invalid;
  return { ok: true, years: years.sort((a, b) => a - b) };
}

export type YearState = "pending" | "approved" | "refused";
/** Um ano declarado com a sua situação; `decidedAt` (ISO) só nos decididos. */
export type AcademyEntry = { year: number; state: YearState; decidedAt?: string };

const states: readonly string[] = ["pending", "approved", "refused"];

/** O que vai cifrado: a lista de anos com a situação de cada um, em ordem de ano, como JSON. */
export function serializeEntries(entries: readonly AcademyEntry[]): string {
  return JSON.stringify([...entries].sort((a, b) => a.year - b.year));
}

/** Lê o que foi decifrado; qualquer coisa fora da regra é `null`. Vale o ano anterior de HOJE como teto (o que se marcou antes continua válido). */
export function parseStoredEntries(text: string, now: Date = new Date()): AcademyEntry[] | null {
  let value: unknown;
  try {
    value = JSON.parse(text);
  } catch {
    return null;
  }
  if (!Array.isArray(value) || value.length === 0) return null;
  const last = currentYear(now) - 1;
  const entries: AcademyEntry[] = [];
  for (const item of value as unknown[]) {
    if (typeof item !== "object" || item === null) return null;
    const { year, state, decidedAt } = item as { year?: unknown; state?: unknown; decidedAt?: unknown };
    if (typeof year !== "number" || !Number.isInteger(year) || year < academyFirstYear || year > last) return null;
    if (typeof state !== "string" || !states.includes(state)) return null;
    if (decidedAt !== undefined && typeof decidedAt !== "string") return null;
    if (entries.some((entry) => entry.year === year)) return null;
    entries.push(decidedAt === undefined ? { year, state: state as YearState } : { year, state: state as YearState, decidedAt });
  }
  return entries.sort((a, b) => a.year - b.year);
}

/**
 * Alterar a resposta: ano novo entra pendente, ano retirado sai, e ano já decidido que continua marcado mantém a decisão.
 * (Retirar e marcar de novo conta como ano novo: pendente.)
 */
export function mergeDeclaration(current: readonly AcademyEntry[], wanted: readonly number[]): AcademyEntry[] {
  return [...wanted]
    .sort((a, b) => a - b)
    .map((year) => current.find((entry) => entry.year === year) ?? { year, state: "pending" as const });
}

export const hasPending = (entries: readonly AcademyEntry[]): boolean => entries.some((entry) => entry.state === "pending");

/** "Quantas vezes": só os anos aprovados contam. */
export const approvedCount = (entries: readonly AcademyEntry[]): number => entries.filter((entry) => entry.state === "approved").length;

/** Decide um ano pendente; `null` se o ano não está na lista ou já foi decidido (not_pending). */
export function decideEntry(entries: readonly AcademyEntry[], year: number, approve: boolean, at: string): AcademyEntry[] | null {
  const target = entries.find((entry) => entry.year === year);
  if (!target || target.state !== "pending") return null;
  return entries.map((entry) => (entry.year === year ? { year, state: approve ? ("approved" as const) : ("refused" as const), decidedAt: at } : entry));
}
