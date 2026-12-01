// Participação anterior no programa (#397). Função pura: os anos que se pode marcar (de 2020 até o ano anterior ao atual, a
// lista cresce sozinha), a conferência do formulário e o formato que vai cifrado. Cada ano conta uma vez.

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

/** O que vai cifrado: os anos em ordem, como JSON. */
export function serializeYears(years: readonly number[]): string {
  return JSON.stringify([...years].sort((a, b) => a - b));
}

/** Lê o que foi decifrado; qualquer coisa fora da regra é `null`. Vale o ano anterior de HOJE como teto (o que se marcou antes continua válido). */
export function parseStoredYears(text: string, now: Date = new Date()): number[] | null {
  let value: unknown;
  try {
    value = JSON.parse(text);
  } catch {
    return null;
  }
  if (!Array.isArray(value) || value.length === 0) return null;
  const last = currentYear(now) - 1;
  const years: number[] = [];
  for (const item of value) {
    if (typeof item !== "number" || !Number.isInteger(item) || item < academyFirstYear || item > last || years.includes(item)) return null;
    years.push(item);
  }
  return years.sort((a, b) => a - b);
}
