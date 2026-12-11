/**
 * Áreas da região (#528, ADR 0020): municípios inteiros ou distritos. Funções puras: a busca pelo nome, se a marcação
 * mudou, a leitura do pedido e do resumo de `set_region_coverage`. **Quem decide é o banco (R15):** a área tem de ser do
 * estado, e a decisão de cada equipe mista tem de estar entre as `targets` que ele mesmo devolveu na prévia.
 */
import { z } from "zod";

export type Place = { code: number; name: string };
export type Coverage = { municipalities: number[]; districts: number[] };
/** Equipe mista → unidade escolhida (o estado ou uma região do estado). */
export type TeamDecisions = Record<string, string>;

export const coverageErrors = ["forbidden", "decision_required", "invalid_area", "invalid_decision", "failed"] as const;
export type CoverageError = (typeof coverageErrors)[number];

const uuid = z.uuid();
const code = z.number().int().positive();

export const coverageSummarySchema = z.object({
  areas: z.number().int(),
  members_moved: z.number().int(),
  /** Dos que mudam, quantos voltam para a unidade do estado (área sem região, ou região esvaziada, #541). */
  members_to_state: z.number().int(),
  teams_moved: z.number().int(),
  mixed_teams: z.array(
    z.object({ team: z.string(), decision_required: z.boolean(), decided: z.string().optional(), targets: z.array(z.string()) }),
  ),
  /** Quantos membros do estado moram na área de cada unidade, inclusive quem está em equipe. Só na prévia (#536). */
  region_members: z.array(z.object({ unit: z.string(), members: z.number().int() })).optional(),
});
export type CoverageSummary = z.infer<typeof coverageSummarySchema>;
/** O que a prévia ou a gravação devolvem à tela: o resumo e o nome das equipes mistas. */
export type CoverageResult = { ok: true; summary: CoverageSummary; teams: Record<string, string> } | { ok: false; error: CoverageError };

/** Sem acento, sem caixa e com um espaço só entre as palavras. */
export function foldPlaceName(name: string): string {
  return name.normalize("NFD").replace(/\p{M}/gu, "").toLowerCase().replace(/\s+/g, " ").trim();
}

/** Os lugares cujo nome contém todas as palavras da busca. Busca vazia: nenhum (a lista do estado é longa). */
export function searchPlaces<T extends Place>(places: readonly T[], term: string, limit = 30): T[] {
  const words = foldPlaceName(term).split(" ").filter(Boolean);
  if (words.length === 0) return [];
  return places.filter((place) => words.every((word) => foldPlaceName(place.name).includes(word))).slice(0, limit);
}

function sameCodes(a: readonly number[], b: readonly number[]): boolean {
  const set = new Set(a);
  return set.size === new Set(b).size && b.every((item) => set.has(item));
}

/** Há o que gravar: a marcação mudou ou alguma equipe mista recebeu decisão. */
export function coverageChanged(initial: Coverage, current: Coverage, decisions: TeamDecisions = {}): boolean {
  return (
    !sameCodes(initial.municipalities, current.municipalities) ||
    !sameCodes(initial.districts, current.districts) ||
    Object.keys(decisions).length > 0
  );
}

/**
 * A identidade do pedido (áreas e decisões), sem depender da ordem. O Salvar só vale para o pedido igual ao da última
 * prévia: assim o que se grava é o que a pessoa viu, inclusive quem sai da equipe pela decisão.
 */
export function coverageRequestKey(coverage: Coverage, decisions: TeamDecisions = {}): string {
  const sorted = (codes: readonly number[]) => [...new Set(codes)].sort((a, b) => a - b);
  return JSON.stringify([
    sorted(coverage.municipalities),
    sorted(coverage.districts),
    Object.entries(decisions).sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0)),
  ]);
}

const requestSchema = z.strictObject({
  regionId: uuid,
  municipalities: z.array(code),
  districts: z.array(code),
  decisions: z.record(uuid, uuid),
});
export type CoverageRequest = z.infer<typeof requestSchema>;

/** O pedido vem do navegador: só ids e códigos, sem repetição. Formato estranho → failed. */
export function parseCoverageRequest(raw: unknown): { ok: true; request: CoverageRequest } | { ok: false; error: CoverageError } {
  const parsed = requestSchema.safeParse(raw);
  if (!parsed.success) return { ok: false, error: "failed" };
  const { regionId, municipalities, districts, decisions } = parsed.data;
  return { ok: true, request: { regionId, municipalities: [...new Set(municipalities)], districts: [...new Set(districts)], decisions } };
}

/** O erro do banco na linguagem da tela; o PT422 pelo código da mensagem, que é fixo na função. */
export function coverageErrorOf(error: { code?: unknown; message?: unknown }): CoverageError {
  if (error.code === "42501") return "forbidden";
  if (error.code === "PT409") return "decision_required";
  const isAreaRefusal = error.message === "coverage_area_invalid" || error.message === "coverage_area_overlap";
  if (error.code === "PT422" && isAreaRefusal) return "invalid_area";
  if (error.code === "PT422" && error.message === "team_decision_invalid") return "invalid_decision";
  return "failed";
}
