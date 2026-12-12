// Funções puras do gerador do mapa dos membros (#24): lista da RMSP a partir da migration, projeção e caminho SVG.
// Sem rede e sem disco (o `generate-member-map.mjs` cuida disso), para o teste rodar no CI.

/** Os códigos IBGE dos municípios com `metro_region = 'rmsp'` na migration de municípios (a mesma lista do banco). */
export function rmspCodesFromMigration(sql) {
  const codes = [...sql.matchAll(/\((\d{7}),\s*'[^']*',\s*'SP',\s*'rmsp'\)/g)].map((m) => Number(m[1]));
  return [...new Set(codes)].sort((a, b) => a - b);
}

/** Os códigos IBGE dos municípios de uma UF na migration de todos os municípios do Brasil (nome com `''` incluído). */
export function stateMunicipalityCodesFromMigration(sql, stateCode) {
  const row = new RegExp(`\\((\\d{7}),\\s*'(?:[^']|'')*',\\s*'${stateCode}'\\)`, "g");
  return [...new Set([...sql.matchAll(row)].map((m) => Number(m[1])))].sort((a, b) => a - b);
}

/** Código IBGE de cada UF (dois dígitos) para a sigla que o app usa em `municipalities.state_code` (config/states.ts). */
export const UF_BY_IBGE_CODE = Object.freeze({
  11: "RO", 12: "AC", 13: "AM", 14: "RR", 15: "PA", 16: "AP", 17: "TO",
  21: "MA", 22: "PI", 23: "CE", 24: "RN", 25: "PB", 26: "PE", 27: "AL", 28: "SE", 29: "BA",
  31: "MG", 32: "ES", 33: "RJ", 35: "SP",
  41: "PR", 42: "SC", 43: "RS",
  50: "MS", 51: "MT", 52: "GO", 53: "DF",
});

/** A sigla da UF pelo código do IBGE; código sem sigla para o gerador (um estado sem `code` não seria clicável). */
export function ufOfIbgeCode(code) {
  // Só chave própria, como o `lookupOwn` do app (src/lib/lookup-own.ts): `constructor` e `__proto__` não são UF.
  const uf = Object.hasOwn(UF_BY_IBGE_CODE, String(code)) ? UF_BY_IBGE_CODE[code] : undefined;
  if (uf === undefined) throw new Error(`UF ${code} do IBGE sem sigla em UF_BY_IBGE_CODE`);
  return uf;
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

/** O módulo TypeScript gerado: viewBox, fonte e os caminhos por código (número do IBGE, ou a sigla no mapa das UFs). */
export function moduleSource({ name, source, viewBox, paths }) {
  return [
    "// GERADO por scripts/generate-member-map.mjs (#24). Não edite à mão: rode `npm run map:generate`.",
    `// Fonte: ${source}`,
    "",
    `export const ${name} = {`,
    `  viewBox: ${JSON.stringify(viewBox)},`,
    "  areas: [",
    ...paths.map((p) => `    { code: ${JSON.stringify(p.code)}, d: ${JSON.stringify(p.d)} },`),
    "  ],",
    "} as const;",
    "",
  ].join("\n");
}
