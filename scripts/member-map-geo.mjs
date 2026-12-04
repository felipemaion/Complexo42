// Funções puras do gerador do mapa dos membros (#24): lista da RMSP a partir da migration, projeção e caminho SVG.
// Sem rede e sem disco (o `generate-member-map.mjs` cuida disso), para o teste rodar no CI.

/** Os códigos IBGE dos municípios com `metro_region = 'rmsp'` na migration de municípios (a mesma lista do banco). */
export function rmspCodesFromMigration(sql) {
  const codes = [...sql.matchAll(/\((\d{7}),\s*'[^']*',\s*'SP',\s*'rmsp'\)/g)].map((m) => Number(m[1]));
  return [...new Set(codes)].sort((a, b) => a - b);
}

/** Todos os anéis [lon, lat] de uma geometria Polygon ou MultiPolygon do GeoJSON. */
export function rings(geometry) {
  if (geometry.type === "Polygon") return geometry.coordinates;
  if (geometry.type === "MultiPolygon") return geometry.coordinates.flat();
  throw new Error(`geometria não suportada: ${geometry.type}`);
}

/**
 * Projeta as feições num quadro de `width` de largura: equirretangular com a escala do cosseno da latitude do centro, que
 * na escala de uma região metropolitana não distorce a olho nu. Devolve o viewBox e, por feição, o `d` do caminho SVG,
 * com uma casa decimal (o bastante a 1000 px e metade do tamanho de duas casas).
 */
export function toSvgPaths(features, { width = 1000, codeOf }) {
  const all = features.flatMap((f) => rings(f.geometry).flat());
  const lons = all.map((p) => p[0]);
  const lats = all.map((p) => p[1]);
  const [minLon, maxLon, minLat, maxLat] = [Math.min(...lons), Math.max(...lons), Math.min(...lats), Math.max(...lats)];
  const k = Math.cos((((minLat + maxLat) / 2) * Math.PI) / 180);
  const scale = width / ((maxLon - minLon) * k);
  const height = Math.ceil((maxLat - minLat) * scale);
  const fmt = (n) => (Math.round(n * 10) / 10).toString();
  const paths = features.map((f) => {
    const d = rings(f.geometry)
      .map((ring) => {
        const pts = ring.map(([lon, lat]) => `${fmt((lon - minLon) * k * scale)} ${fmt((maxLat - lat) * scale)}`);
        return `M${pts.join("L")}Z`;
      })
      .join("");
    return { code: codeOf(f), d };
  });
  paths.sort((a, b) => a.code - b.code);
  return { viewBox: `0 0 ${width} ${height}`, paths };
}

/** O módulo TypeScript gerado: viewBox, fonte e os caminhos por código IBGE. */
export function moduleSource({ name, source, viewBox, paths }) {
  return [
    "// GERADO por scripts/generate-member-map.mjs (#24). Não edite à mão: rode `npm run map:generate`.",
    `// Fonte: ${source}`,
    "",
    `export const ${name} = {`,
    `  viewBox: ${JSON.stringify(viewBox)},`,
    "  areas: [",
    ...paths.map((p) => `    { code: ${p.code}, d: ${JSON.stringify(p.d)} },`),
    "  ],",
    "} as const;",
    "",
  ].join("\n");
}
