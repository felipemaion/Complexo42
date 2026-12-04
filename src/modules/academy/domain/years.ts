// Coortes do programa (#397, #519). Função pura: a coorte é o ano, e a lista do que se pode marcar vem da configuração da
// instância (não do relógio), então abrir uma coorte nova é uma linha lá. Cada ano conta uma vez. A situação de cada ano
// (pendente, aprovado, recusado) é do banco e só a coordenação nacional a muda, ano a ano; a pessoa só diz quais declara.
// O ano vai cifrado para o banco, então a lista é conferida só aqui, no servidor.
import { instance } from "@config/instance";

export type Cohort = { year: number; name?: string | undefined };

/** Os anos que se pode marcar, do mais antigo ao mais novo. */
export const academyYears = (cohorts: readonly Cohort[] = instance.academy.cohorts): number[] => cohorts.map((c) => c.year).sort((a, b) => a - b);

/** "2021 · <nome configurado>"; ano sem nome aparece sozinho. */
export function cohortLabel(year: number, cohorts: readonly Cohort[] = instance.academy.cohorts): string {
  const name = cohorts.find((c) => c.year === year)?.name;
  return name ? `${year} · ${name}` : String(year);
}

export type AcademyFormResult = { ok: true; years: number[] | null } | { ok: false; error: "invalid" };

/**
 * Lê o formulário: `participou` ("sim" ou "nao") e `anos` (um valor por coorte marcada). "não" limpa (sem anos); "sim"
 * exige ao menos um ano, todos da lista da instância e sem repetir. Qualquer outra coisa é "invalid".
 */
export function parseAcademyForm(raw: { participou?: unknown; anos?: unknown[] }, cohorts: readonly Cohort[] = instance.academy.cohorts): AcademyFormResult {
  const invalid: AcademyFormResult = { ok: false, error: "invalid" };
  if (raw.participou === "nao") return { ok: true, years: null };
  if (raw.participou !== "sim") return invalid;
  const allowed = new Set(academyYears(cohorts));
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
