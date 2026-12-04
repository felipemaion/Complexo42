// Faixas do mapa dos membros (#24). Quem decide a faixa é o banco (`app.member_map_band`); aqui só a ordem, para a cor e a
// legenda. Faixa desconhecida vira null e a área fica sem cor (nunca inventa número).

export const MAP_BANDS = ["< 5", "5–9", "10–19", "20–49", "50–99", "100–199", "200+"] as const;
export type MapBand = (typeof MAP_BANDS)[number];

export function parseBand(value: unknown): MapBand | null {
  return MAP_BANDS.find((band) => band === value) ?? null;
}

// Cor de cada faixa: a cor principal do tema misturada ao fundo, do mais claro ao mais forte. Segue o tema claro e o
// escuro sozinha. A faixa também vai no texto (título da área, legenda e lista), então a cor nunca é a única pista.
const STRENGTH = [6, 20, 34, 48, 62, 78, 94];

export function bandFill(band: MapBand | null): string {
  if (band === null) return "var(--c-soft)";
  return `color-mix(in oklab, var(--c-primary) ${STRENGTH[MAP_BANDS.indexOf(band)]}%, var(--c-surface))`;
}
