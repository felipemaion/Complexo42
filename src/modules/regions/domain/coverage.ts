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
  /** As equipes que mudam de unidade: de onde e para onde (#536). */
  moved_teams: z.array(z.object({ team: z.string(), from: z.string(), to: z.string() })),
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

/** Os nomes dobrados de cada lista, calculados uma vez por lista (a mesma referência), e não a cada tecla (#536). */
const foldedNames = new WeakMap<readonly Place[], readonly string[]>();

function foldedNamesOf(places: readonly Place[]): readonly string[] {
  let names = foldedNames.get(places);
  if (!names) {
    names = places.map((place) => foldPlaceName(place.name));
    foldedNames.set(places, names);
  }
  return names;
}

/** Os lugares cujo nome contém todas as palavras da busca. Busca vazia: nenhum (a lista do estado é longa). */
export function searchPlaces<T extends Place>(places: readonly T[], term: string, limit = 30): T[] {
  const words = foldPlaceName(term).split(" ").filter(Boolean);
  if (words.length === 0) return [];
  const names = foldedNamesOf(places);
  return places.filter((_, index) => words.every((word) => names[index]?.includes(word))).slice(0, limit);
}

/** Uma área de região hoje: o município inteiro (`district` nulo) ou um distrito dele. */
export type AreaOwner = { unit: string; municipality: number; district: number | null };

/**
 * As outras regiões que perdem área se a região ficar com `request`: a mesma regra do banco ao gravar
 * (`app.apply_region_coverage`): perde quem tem o município inteiro marcado, ou o distrito marcado (#574).
 */
export function losingRegions(owners: readonly AreaOwner[], regionId: string, request: Coverage): Set<string> {
  const municipalities = new Set(request.municipalities);
  const districts = new Set(request.districts);
  const lost = owners.filter(
    (area) => area.unit !== regionId && (area.district === null ? municipalities.has(area.municipality) : districts.has(area.district)),
  );
  return new Set(lost.map((area) => area.unit));
}

type AreaMembers = { unit: string; members: number };

/**
 * Quem mora na área: à vista, as unidades em `shown`, mesmo com zero (a região que fica vazia é a notícia); o resto vai
 * para "Outras regiões", sem as linhas com zero.
 */
export function splitAreaMembers<T extends AreaMembers>(rows: readonly T[], shown: ReadonlySet<string>): { changing: T[]; others: T[] } {
  return {
    changing: rows.filter((row) => shown.has(row.unit)),
    others: rows.filter((row) => !shown.has(row.unit) && row.members > 0),
  };
}

/** O código do distrito começa pelo do município (sete dígitos + dois). */
export const municipalityOfDistrict = (district: number): number => Math.floor(district / 100);

/** O que está marcado na tela da região: municípios inteiros e distritos (com o nome, para a lista). */
export type MarkedAreas = { municipalities: ReadonlySet<number>; districts: ReadonlyMap<number, string> };

/**
 * Marca ou desmarca o município inteiro. Marcado, ele já leva os distritos: os dele saem da marcação, porque o banco
 * recusa os dois juntos na mesma região (`coverage_area_overlap`, #536).
 */
export function toggleMunicipality(marked: MarkedAreas, code: number): MarkedAreas {
  const municipalities = new Set(marked.municipalities);
  if (municipalities.delete(code)) return { municipalities, districts: marked.districts };
  municipalities.add(code);
  const districts = new Map([...marked.districts].filter(([district]) => municipalityOfDistrict(district) !== code));
  return { municipalities, districts };
}

/** Marca ou desmarca um distrito. Marcado, o município inteiro dele sai: a região fica só com os distritos escolhidos. */
export function toggleDistrict(marked: MarkedAreas, place: Place): MarkedAreas {
  const districts = new Map(marked.districts);
  if (districts.delete(place.code)) return { municipalities: marked.municipalities, districts };
  districts.set(place.code, place.name);
  const municipalities = new Set(marked.municipalities);
  municipalities.delete(municipalityOfDistrict(place.code));
  return { municipalities, districts };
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
