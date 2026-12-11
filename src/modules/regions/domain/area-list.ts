/**
 * Lista das áreas do mapa do estado (#541): a mesma divisão do mapa em seções por região, com busca, lote e destaque.
 * Funções puras; a pintura e o pedido continuam em `state-coverage.ts`, e quem decide é o banco (R15).
 */
import { lookupOwn } from "@/lib/lookup-own";
import { searchPlaces, type Place } from "./coverage";
import { districtKey, municipalityKey, municipalityPaint, paintDistrict, paintWholeMunicipality, type Brush, type Paint } from "./state-coverage";

/** Seção das áreas que ficam com a coordenação estadual; vem primeiro, porque é o que falta dividir. */
export const NO_REGION_SECTION = "none";
/** Seção do município dividido entre regiões por distrito (a capital); só aparece quando há algum. */
export const SPLIT_SECTION = "split";

export type AreaSection = { id: string; places: readonly Place[] };

/** As áreas agrupadas: "Sem região", uma seção por região (mesmo vazia, para receber áreas) e, se houver, a dividida. */
export function areaSections({
  regionIds,
  places,
  paint,
}: Readonly<{ regionIds: readonly string[]; places: readonly Place[]; paint: Paint }>): AreaSection[] {
  const groups: Record<string, Place[]> = Object.fromEntries(
    [NO_REGION_SECTION, ...regionIds, SPLIT_SECTION].map((id): [string, Place[]] => [id, []]),
  );
  for (const place of places) {
    const state = municipalityPaint(paint, place.code);
    const id = state.kind === "split" ? SPLIT_SECTION : state.kind === "region" ? state.region : NO_REGION_SECTION;
    (lookupOwn(groups, id) ?? groups[NO_REGION_SECTION])?.push(place);
  }
  const sections = [NO_REGION_SECTION, ...regionIds].map((id) => ({ id, places: lookupOwn(groups, id) ?? [] }));
  const split = lookupOwn(groups, SPLIT_SECTION) ?? [];
  return split.length > 0 ? [...sections, { id: SPLIT_SECTION, places: split }] : sections;
}

/** A busca da lista: sem termo, tudo; com termo, todas as áreas que casam (sem o corte da busca do formulário). */
export function filterAreas<T extends Place>(places: readonly T[], term: string): readonly T[] {
  return term.trim() === "" ? places : searchPlaces(places, term, places.length);
}

/** "Mover para": todos os municípios escolhidos inteiros na região (nulo: de volta ao estado), sem alternar. */
export function moveMunicipalities(paint: Paint, codes: readonly number[], target: Brush): Paint {
  return codes.reduce((next, code) => paintWholeMunicipality(next, code, target), paint);
}

export type AreaRef = { kind: "municipality"; code: number } | { kind: "district"; code: number };

/** O distrito pela região dele, ou pela da cidade inteira (código do município = os sete primeiros dígitos). */
const districtOwner = (paint: Paint, code: number) =>
  lookupOwn(paint, districtKey(code)) ?? lookupOwn(paint, municipalityKey(Math.floor(code / 100)));

/**
 * O Enter da busca: aplica o pincel e nunca alterna. Área que já está na região do pincel fica como está; com o pincel
 * "Sem região" (nulo), a área volta ao estado. `siblings`: todos os distritos da cidade, como em `paintDistrict`.
 */
export function applyBrush(paint: Paint, area: AreaRef, brush: Brush, siblings: readonly number[]): Paint {
  if (area.kind === "municipality") return paintWholeMunicipality(paint, area.code, brush);
  const owner = districtOwner(paint, area.code);
  if ((owner ?? null) === brush) return paint;
  return paintDistrict(paint, area.code, brush, siblings);
}

/** Quantos nomes a linha "Coordena:" mostra antes do "+N": a seção continua cabendo numa linha no celular. */
const COORDINATORS_SHOWN = 2;

/**
 * A linha de quem coordena a região: "Sem coordenação", ou até dois nomes conhecidos (na ordem de nomeação) e "+N"
 * para os outros, incluindo quem não tem nome no perfil. Ninguém com nome: só a contagem ("Coordena: 3 pessoas").
 */
export function coordinatorLine(
  names: readonly (string | null)[],
  text: Readonly<{ label: string; none: string; noName: string; more: string; unnamed: string }>,
): string {
  if (names.length === 0) return text.none;
  const known = names.filter((name) => name !== null).slice(0, COORDINATORS_SHOWN);
  if (known.length === 0) {
    return names.length === 1 ? text.label.replace("{nomes}", text.noName) : text.unnamed.replace("{count}", String(names.length));
  }
  const shown = known.join(", ");
  const rest = names.length - known.length;
  const line = text.label.replace("{nomes}", shown);
  return rest > 0 ? `${line} ${text.more.replace("{count}", String(rest))}` : line;
}

/** Contorno no mapa das áreas que a busca achou. Os seletores usam só códigos numéricos, nunca o texto buscado. */
export function mapHighlightRules(codes: readonly number[], scope: string): string {
  if (codes.length === 0) return "";
  return `${codes.map((code) => `${scope} [data-code="${code}"]`).join(",")}{stroke:currentColor;stroke-width:2.5}`;
}
