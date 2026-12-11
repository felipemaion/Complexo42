#!/usr/bin/env node
// `npm run map:generate` (#24): gera os desenhos do mapa dos membros a partir das malhas do IBGE e grava SÓ o resultado,
// em src/modules/member-map/geo/. Nada do IBGE (zip, shapefile, GeoJSON) entra no repositório.
//
// Fontes (uso livre com citação: "Fonte: IBGE"):
// - RMSP: API de malhas v3, municípios do estado de SP, qualidade intermediária; ficam os 39 da RMSP, a mesma lista da
//   migration de municípios (`metro_region = 'rmsp'`).
// - Distritos da capital: malha de distritos do Censo 2022 (geoftp), arquivo de SP; ficam os 96 de 3550308.
// - Estado de SP (#541): o mesmo download da RMSP, com os 645 municípios, para a coordenação estadual desenhar as regiões
//   com qualquer município do estado (a RMSP e a capital continuam com desenho próprio, mais detalhado, para o zoom).
// - Brasil por UF (#541): API de malhas v3, país com as 27 UFs, qualidade mínima, para a tela da coordenação nacional.
//
// Cada download tem o sha256 conferido. Se o IBGE mudar o arquivo, o script PARA: confira a mudança, gere de novo e
// atualize o hash aqui no mesmo PR. A simplificação usa o mapshaper (versão fixa, via npx, só na hora de gerar).
// Roda raramente e à mão: precisa de rede, do `unzip` e do `npx`.
import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { moduleSource, rmspCodesFromMigration, stateMunicipalityCodesFromMigration, toSvgPaths, UF_BY_IBGE_CODE } from "./member-map-geo.mjs";

const SOURCES = {
  spMunicipalities: {
    url: "https://servicodados.ibge.gov.br/api/v3/malhas/estados/35?formato=application/vnd.geo%2Bjson&intrarregiao=municipio&qualidade=intermediaria",
    sha256: "a9296e20334db2f4c6d86e74d97dec46842ab0c849f5b93076633c5e8348668d",
  },
  districts: {
    url: "https://geoftp.ibge.gov.br/organizacao_do_territorio/malhas_territoriais/malhas_de_setores_censitarios__divisoes_intramunicipais/censo_2022/distritos/shp/UF/SP_distritos_CD2022.zip",
    sha256: "1fff5067ad6f1d296c8e9b85797531bf49b175ab20b57b5d6546be5e29639373",
  },
  brazilStates: {
    url: "https://servicodados.ibge.gov.br/api/v3/malhas/paises/BR?formato=application/vnd.geo%2Bjson&intrarregiao=UF&qualidade=minima",
    sha256: "07c671aa87aa1ab296c446de6294df9827112782537b996c0a160284907e7c0f",
  },
};
const MAPSHAPER = "mapshaper@0.6.102";
const OUT = new URL("../src/modules/member-map/geo/", import.meta.url);
const CONSULTED = new Date().toISOString().slice(0, 10);

async function download(name) {
  const { url, sha256 } = SOURCES[name];
  const res = await fetch(url);
  if (!res.ok) throw new Error(`${name}: HTTP ${res.status}`);
  const body = Buffer.from(await res.arrayBuffer());
  const got = createHash("sha256").update(body).digest("hex");
  if (got !== sha256) throw new Error(`${name}: o arquivo do IBGE mudou (sha256 ${got}, esperado ${sha256}). Confira e atualize o hash.`);
  return body;
}

function run(cmd, args, cwd) {
  const r = spawnSync(cmd, args, { cwd, encoding: "utf8" });
  if (r.status !== 0) throw new Error(`${cmd} falhou: ${(r.stderr || r.stdout || "").split("\n").find(Boolean) ?? r.status}`);
}

const work = mkdtempSync(join(tmpdir(), "mapa-membros-"));
try {
  const rmspCodes = rmspCodesFromMigration(readFileSync(new URL("../supabase/migrations/20261119140000_municipalities.sql", import.meta.url), "utf8"));
  if (rmspCodes.length !== 39) throw new Error(`a migration tem ${rmspCodes.length} municípios da RMSP, esperado 39`);

  const spCodes = stateMunicipalityCodesFromMigration(
    readFileSync(new URL("../supabase/migrations/20261127100000_municipalities_brazil.sql", import.meta.url), "utf8"), "SP");
  if (spCodes.length !== 645) throw new Error(`a migration tem ${spCodes.length} municípios de SP, esperado 645`);

  writeFileSync(join(work, "sp-municipios.json"), await download("spMunicipalities"));
  run("npx", ["-y", MAPSHAPER, "-i", "sp-municipios.json", "-filter", `${JSON.stringify(rmspCodes)}.indexOf(+codarea) > -1`,
    "-simplify", "40%", "keep-shapes", "-o", "format=geojson", "precision=0.00001", "rmsp.json"], work);
  run("npx", ["-y", MAPSHAPER, "-i", "sp-municipios.json", "-simplify", "4%", "keep-shapes",
    "-o", "format=geojson", "precision=0.0001", "sp-state.json"], work);

  writeFileSync(join(work, "brasil.json"), await download("brazilStates"));
  run("npx", ["-y", MAPSHAPER, "-i", "brasil.json", "-simplify", "15%", "keep-shapes",
    "-o", "format=geojson", "precision=0.001", "brasil-uf.json"], work);

  writeFileSync(join(work, "distritos.zip"), await download("districts"));
  run("unzip", ["-oq", "distritos.zip"], work);
  run("npx", ["-y", MAPSHAPER, "-i", "SP_distritos_CD2022.shp", "encoding=utf8", "-filter", "CD_MUN == '3550308'",
    "-simplify", "5%", "keep-shapes", "-o", "format=geojson", "precision=0.00001", "sp.json"], work);

  const rmsp = JSON.parse(readFileSync(join(work, "rmsp.json"), "utf8")).features;
  const sp = JSON.parse(readFileSync(join(work, "sp.json"), "utf8")).features;
  if (rmsp.length !== 39) throw new Error(`RMSP: ${rmsp.length} feições, esperado 39`);
  if (sp.length !== 96) throw new Error(`distritos: ${sp.length} feições, esperado 96`);
  const spState = JSON.parse(readFileSync(join(work, "sp-state.json"), "utf8")).features;
  const brazil = JSON.parse(readFileSync(join(work, "brasil-uf.json"), "utf8")).features;
  const missing = spCodes.filter((code) => !spState.some((f) => Number(f.properties.codarea) === code));
  if (spState.length !== 645 || missing.length) throw new Error(`estado de SP: ${spState.length} feições, faltam ${missing.join(", ")}`);
  if (brazil.length !== 27) throw new Error(`Brasil: ${brazil.length} UFs, esperado 27`);
  const brazilPaths = toSvgPaths(brazil, { codeOf: (f) => Number(f.properties.codarea) });

  const outputs = [
    ["rmsp.ts", "rmspMap", `IBGE, API de malhas v3 (municípios de SP, qualidade intermediária), consultada em ${CONSULTED}`,
      toSvgPaths(rmsp, { codeOf: (f) => Number(f.properties.codarea) })],
    ["sp-districts.ts", "spDistrictsMap", `IBGE, Malha de distritos do Censo 2022 (SP_distritos_CD2022), consultada em ${CONSULTED}`,
      toSvgPaths(sp, { codeOf: (f) => Number(f.properties.CD_DIST) })],
    ["sp-state.ts", "spStateMap", `IBGE, API de malhas v3 (municípios de SP, qualidade intermediária, simplificada), consultada em ${CONSULTED}`,
      toSvgPaths(spState, { codeOf: (f) => Number(f.properties.codarea) })],
    ["brazil-states.ts", "brazilStatesMap", `IBGE, API de malhas v3 (Brasil por UF, qualidade mínima), consultada em ${CONSULTED}`,
      { ...brazilPaths, paths: brazilPaths.paths.map((p) => ({ ...p, code: UF_BY_IBGE_CODE[p.code] })) }],
  ];
  for (const [file, name, source, { viewBox, paths }] of outputs) {
    const text = moduleSource({ name, source, viewBox, paths });
    writeFileSync(new URL(file, OUT), text);
    console.log(`${file}: ${paths.length} áreas, ${Math.round(Buffer.byteLength(text) / 1024)} KB`);
  }
} finally {
  rmSync(work, { recursive: true, force: true });
}
