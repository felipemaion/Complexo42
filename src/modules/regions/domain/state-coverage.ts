/**
 * Mapa do estado (#541): várias regiões pintadas na mesma sessão e gravadas de uma vez por `set_state_coverage`.
 * Funções puras: o pincel (município inteiro ou distrito), o pedido único, a chave da prévia e as cores do mapa.
 * **Quem decide é o banco (R15):** escopo, área do estado, área repetida e as decisões das equipes mistas.
 */
import { z } from "zod";
import { lookupOwn } from "@/lib/lookup-own";
import { coverageErrorOf, coverageSummarySchema, type CoverageError, type TeamDecisions } from "./coverage";

/** Área pintada → região. A chave diz o tipo: `m:<município>` ou `d:<distrito>`; sem chave, a área fica com o estado. */
export type Paint = Readonly<Record<string, string>>;
/** O pincel: uma região, ou nulo para o Apagar. */
export type Brush = string | null;
export type RegionCoverage = { id: string; municipalities: readonly number[]; districts: readonly number[] };
export type MunicipalityPaint = { kind: "region"; region: string } | { kind: "split" } | { kind: "none" };

/** Capital de cada estado que tem mapa: ela se divide por distrito no zoom (IBGE; só SP tem mapa por enquanto). */
export const STATE_CAPITALS: Readonly<Record<string, number>> = { SP: 3550308 };

/**
 * Uma cor por região, na ordem da lista, voltando ao começo depois da última. Escolhidas para se distinguirem entre si
 * e do fundo escuro e do dourado do tema (#540); o município dividido por distrito fica com `SPLIT_FILL`.
 */
export const REGION_COLORS = ["#4e9af1", "#ec4899", "#3fb68b", "#e0637a", "#a78bfa", "#f97316", "#22d3ee", "#cddc39"] as const;
/** Município dividido entre regiões por distrito: a cor de cada parte só aparece no zoom da capital. */
export const SPLIT_FILL = "#8a94a6";

const MUNICIPALITY = "m:";
const DISTRICT = "d:";
/** O código do distrito começa pelo do município (sete dígitos + dois). */
const DISTRICT_SUFFIX = 100;

export const municipalityKey = (code: number): string => `${MUNICIPALITY}${code}`;
export const districtKey = (code: number): string => `${DISTRICT}${code}`;
const municipalityOf = (district: number) => Math.floor(district / DISTRICT_SUFFIX);
const codeOf = (key: string) => Number(key.slice(MUNICIPALITY.length));
const isDistrictOf = (key: string, municipality: number) => key.startsWith(DISTRICT) && municipalityOf(codeOf(key)) === municipality;

export function paintFromCoverage(regions: readonly RegionCoverage[]): Paint {
  return Object.fromEntries(
    regions.flatMap((region) => [
      ...region.municipalities.map((code) => [municipalityKey(code), region.id]),
      ...region.districts.map((code) => [districtKey(code), region.id]),
    ]),
  );
}

/** Pinta uma área; a mesma cor de novo, ou o Apagar, tira a região. */
function toggle(paint: Record<string, string>, key: string, brush: Brush): void {
  if (brush === null || lookupOwn(paint, key) === brush) delete paint[key];
  else paint[key] = brush;
}

function withoutDistrictsOf(paint: Paint, municipality: number): Record<string, string> {
  return Object.fromEntries(Object.entries(paint).filter(([key]) => !isDistrictOf(key, municipality)));
}

/** O município inteiro com o pincel; pintar o município desfaz a divisão por distrito. */
export function paintMunicipality(paint: Paint, code: number, brush: Brush): Paint {
  const next = withoutDistrictsOf(paint, code);
  toggle(next, municipalityKey(code), brush);
  return next;
}

/** Um distrito. Se a cidade estava inteira numa região, os outros distritos ficam com ela (`siblings`: todos). */
export function paintDistrict(paint: Paint, code: number, brush: Brush, siblings: readonly number[]): Paint {
  const next = { ...paint };
  const whole = municipalityKey(municipalityOf(code));
  const region = lookupOwn(next, whole);
  if (region !== undefined) {
    delete next[whole];
    for (const sibling of siblings) next[districtKey(sibling)] = region;
  }
  toggle(next, districtKey(code), brush);
  return next;
}

/** "Pintar a capital inteira": sem alternar; com o Apagar, a cidade toda volta para o estado. */
export function paintWholeMunicipality(paint: Paint, code: number, brush: Brush): Paint {
  const next = withoutDistrictsOf(paint, code);
  if (brush === null) delete next[municipalityKey(code)];
  else next[municipalityKey(code)] = brush;
  return next;
}

export function municipalityPaint(paint: Paint, code: number): MunicipalityPaint {
  const region = lookupOwn(paint, municipalityKey(code));
  if (region !== undefined) return { kind: "region", region };
  return Object.keys(paint).some((key) => isDistrictOf(key, code)) ? { kind: "split" } : { kind: "none" };
}

/** O `p_regions` do pedido: toda região do estado, inclusive a que ficou sem área (assim ela perde as que tinha). */
export function stateCoverageRegions(
  regionIds: readonly string[],
  paint: Paint,
): Record<string, { municipalities: number[]; districts: number[] }> {
  const regions = Object.fromEntries(regionIds.map((id) => [id, { municipalities: [] as number[], districts: [] as number[] }]));
  for (const [key, region] of Object.entries(paint)) {
    const target = lookupOwn(regions, region);
    if (!target) continue;
    (key.startsWith(MUNICIPALITY) ? target.municipalities : target.districts).push(codeOf(key));
  }
  return regions;
}

type CoverageLists = Record<string, { municipalities: number[]; districts: number[] }>;
const sameList = (a: readonly number[], b: readonly number[]) => a.length === b.length && a.every((code, index) => code === b[index]);

/**
 * O `p_regions` do Salvar e da prévia: só as regiões cuja lista mudou desde a base. Assim o pedido não regrava, com a
 * base de quando a página abriu, as regiões que a pessoa não mexeu (e que outra aba ou pessoa pode ter mudado). A área
 * tomada de outra região sai dela no banco; a área apagada muda a lista da região que a tinha. Sem região mudada (só
 * decisões, ou a prévia inicial), vai a primeira com a lista atual: o banco exige uma, e lista igual não é regravada.
 */
export function changedCoverageRegions(regionIds: readonly string[], baseline: Paint, paint: Paint): CoverageLists {
  const before = stateCoverageRegions(regionIds, baseline);
  const after = stateCoverageRegions(regionIds, paint);
  const sorted = (codes: readonly number[]) => [...codes].sort((a, b) => a - b);
  const changed = Object.entries(after).filter(([id, lists]) => {
    const old = lookupOwn(before, id);
    return !old || !sameList(sorted(old.municipalities), sorted(lists.municipalities)) || !sameList(sorted(old.districts), sorted(lists.districts));
  });
  const [first] = Object.entries(after);
  return Object.fromEntries(changed.length > 0 ? changed : first ? [first] : []);
}

const byKey = ([a]: [string, unknown], [b]: [string, unknown]) => (a < b ? -1 : a > b ? 1 : 0);

/** A identidade do pedido (pintura e decisões), sem depender da ordem: o Salvar só vale para o pedido da última prévia. */
export function stateRequestKey(paint: Paint, decisions: TeamDecisions = {}): string {
  return JSON.stringify([Object.entries(paint).sort(byKey), Object.entries(decisions).sort(byKey)]);
}

/** Há o que gravar: alguma área trocou de região ou alguma equipe mista recebeu decisão. */
export function paintChanged(initial: Paint, current: Paint, decisions: TeamDecisions = {}): boolean {
  return stateRequestKey(initial) !== stateRequestKey(current) || Object.keys(decisions).length > 0;
}

export function regionColors(regionIds: readonly string[]): Record<string, string> {
  return Object.fromEntries(regionIds.map((id, index): [string, string] => [id, REGION_COLORS[index % REGION_COLORS.length] ?? SPLIT_FILL]));
}

/**
 * As regras de cor do mapa, uma por cor, para o `<style>` do cliente: o SVG vem pronto do servidor e só a cor muda.
 * Os seletores usam só códigos numéricos e cores da paleta, nunca texto de fora.
 */
export function mapFillRules(paint: Paint, colors: Readonly<Record<string, string>>, scope: string): string {
  const groups = new Map<string, number[]>();
  const add = (fill: string, code: number) => groups.set(fill, [...(groups.get(fill) ?? []), code]);
  const split = new Set<number>();
  for (const [key, region] of Object.entries(paint)) {
    const fill = lookupOwn(colors, region);
    if (fill === undefined) continue;
    add(fill, codeOf(key));
    if (key.startsWith(DISTRICT)) split.add(municipalityOf(codeOf(key)));
  }
  for (const code of split) add(SPLIT_FILL, code);
  return [...groups].map(([fill, codes]) => `${codes.map((code) => `${scope} [data-code="${code}"]`).join(",")}{fill:${fill}}`).join("\n");
}

const uuid = z.uuid();
const code = z.number().int().positive();
const unique = (codes: readonly number[]) => [...new Set(codes)];

const requestSchema = z.strictObject({
  stateId: uuid,
  regions: z
    .record(uuid, z.strictObject({ municipalities: z.array(code), districts: z.array(code) }))
    .refine((regions) => Object.keys(regions).length > 0),
  decisions: z.record(uuid, uuid),
  /** A versão da base que a tela leu (`state_coverage_version`): o banco recusa (PT409) se o estado mudou desde então. */
  version: z.string().regex(/^[0-9a-f]{32}$/),
});
export type StateCoverageRequest = z.infer<typeof requestSchema>;

/** O pedido vem do navegador: só ids e códigos, sem repetição. Formato estranho ou pedido sem região → failed. */
export function parseStateCoverageRequest(
  raw: unknown,
): { ok: true; request: StateCoverageRequest } | { ok: false; error: CoverageError } {
  const parsed = requestSchema.safeParse(raw);
  if (!parsed.success) return { ok: false, error: "failed" };
  const regions = Object.fromEntries(
    Object.entries(parsed.data.regions).map(([id, areas]) => [
      id,
      { municipalities: unique(areas.municipalities), districts: unique(areas.districts) },
    ]),
  );
  return { ok: true, request: { ...parsed.data, regions } };
}

/** As recusas do mapa do estado: as de `set_region_coverage` e a base velha (`outdated`, outra aba ou pessoa salvou). */
export type StateCoverageError = CoverageError | "outdated";

/** As recusas próprias do pedido do estado (área repetida, região de fora, base velha); o resto como em `set_region_coverage`. */
export function stateCoverageErrorOf(error: { code?: unknown; message?: unknown }): StateCoverageError {
  const isStateRefusal = error.message === "coverage_area_duplicated" || error.message === "coverage_unit_invalid";
  if (error.code === "PT422" && isStateRefusal) return "invalid_area";
  if (error.code === "PT409" && error.message === "coverage_stale") return "outdated";
  return coverageErrorOf(error);
}

export const stateCoverageSummarySchema = coverageSummarySchema
  .omit({ areas: true, losing_units: true })
  .extend({
    regions: z.array(z.object({ unit: z.string(), areas: z.number().int() })),
    /** A versão da base depois da chamada; a tela só a adota depois de salvar (a da prévia é a de antes). */
    version: z.string(),
  });
export type StateCoverageSummary = z.infer<typeof stateCoverageSummarySchema>;
export type StateCoverageResult =
  | { ok: true; summary: StateCoverageSummary; teams: Record<string, string> }
  | { ok: false; error: StateCoverageError };
