// Participação anterior no programa (#397). Função pura: os anos que se pode marcar (de 2020 até o ano anterior ao atual, a
// lista cresce sozinha), e a conferência do formulário. Cada ano conta uma vez. A situação de cada ano (pendente, aprovado, recusado) é do banco e só a
// coordenação nacional a muda, ano a ano; a pessoa só diz quais anos declara.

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
/** Um ano declarado com a situação que o BANCO guarda; `decidedAt` (ISO) só nos decididos. */
export type AcademyEntry = { year: number; state: YearState; decidedAt?: string };

/** "Quantas vezes": só os anos aprovados contam. */
export const approvedCount = (entries: readonly AcademyEntry[]): number => entries.filter((entry) => entry.state === "approved").length;
