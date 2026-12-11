import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { moduleSource, rmspCodesFromMigration, stateMunicipalityCodesFromMigration, toSvgPaths, UF_BY_IBGE_CODE, ufOfIbgeCode } from "../scripts/member-map-geo.mjs";
import { states } from "../config/states";
import { brazilStatesMap } from "../src/modules/member-map/geo/brazil-states";
import { rmspMap } from "../src/modules/member-map/geo/rmsp";
import { spDistrictsMap } from "../src/modules/member-map/geo/sp-districts";
import { spStateMap } from "../src/modules/member-map/geo/sp-state";

// Mapa dos membros (#24): o gerador e o que ele gravou. Os desenhos cobrem exatamente as áreas que o banco devolve (os
// 39 da RMSP da migration e os 96 distritos da capital), são pequenos e nada do IBGE entra no repositório além deles.
const read = (path: string) => readFileSync(new URL(`../${path}`, import.meta.url), "utf8");
const rmspCodes = rmspCodesFromMigration(read("supabase/migrations/20261119140000_municipalities.sql"));

describe("desenhos do mapa (#24)", () => {
  it("a RMSP do desenho é a mesma da migration (39 municípios)", () => {
    expect(rmspCodes).toHaveLength(39);
    expect(rmspMap.areas.map((a) => a.code)).toEqual(rmspCodes);
  });

  it("os distritos são os 96 da capital, com código de 9 dígitos que começa por 3550308", () => {
    expect(spDistrictsMap.areas).toHaveLength(96);
    for (const a of spDistrictsMap.areas) expect(Math.floor(a.code / 100)).toBe(3550308);
  });

  it("o estado de SP tem os 645 municípios da migration, e cada sigla de UF aparece uma vez no mapa do Brasil (#541)", () => {
    const spCodes = stateMunicipalityCodesFromMigration(read("supabase/migrations/20261127100000_municipalities_brazil.sql"), "SP");
    expect(spCodes).toHaveLength(645);
    expect(spStateMap.areas.map((a) => a.code)).toEqual(spCodes);
    for (const code of rmspCodes) expect(spCodes).toContain(code);
    expect(brazilStatesMap.areas.map((a) => a.code).sort()).toEqual(states.map((s) => s.code).sort());
  });

  it("cada caminho é SVG de verdade e cabe no quadro", () => {
    for (const map of [rmspMap, spDistrictsMap, spStateMap, brazilStatesMap]) {
      const [, , w, h] = map.viewBox.split(" ").map(Number);
      for (const a of map.areas) {
        expect(a.d).toMatch(/^(M[\d.]+ [\d.]+(L[\d.]+ [\d.]+)*Z)+$/);
        const nums = a.d.match(/[\d.]+/g)!.map(Number);
        nums.forEach((n, i) => expect(n).toBeLessThanOrEqual((i % 2 === 0 ? w! : h!) + 0.1));
      }
    }
  });

  it("os dois desenhos somam menos de 50 KB", () => {
    const size = Buffer.byteLength(read("src/modules/member-map/geo/rmsp.ts")) + Buffer.byteLength(read("src/modules/member-map/geo/sp-districts.ts"));
    expect(size).toBeLessThan(50 * 1024);
  });

  it("o estado de SP fica abaixo de 100 KB e o Brasil abaixo de 20 KB (vão para o navegador)", () => {
    expect(Buffer.byteLength(read("src/modules/member-map/geo/sp-state.ts"))).toBeLessThan(100 * 1024);
    expect(Buffer.byteLength(read("src/modules/member-map/geo/brazil-states.ts"))).toBeLessThan(20 * 1024);
  });

  it("o gerador confere o sha256 dos três downloads e baixa só numa pasta temporária", () => {
    const script = read("scripts/generate-member-map.mjs");
    expect(script.match(/sha256: "[0-9a-f]{64}"/g)).toHaveLength(3);
    expect(script).toMatch(/o arquivo do IBGE mudou/);
    expect(script).toMatch(/mkdtempSync\(join\(tmpdir\(\)/);
  });
});

describe("funções do gerador", () => {
  const square = (code: number, x: number) => ({
    properties: { code },
    geometry: { type: "Polygon", coordinates: [[[x, 0], [x + 1, 0], [x + 1, 1], [x, 1], [x, 0]]] },
  });

  it("projeta num quadro de 1000 de largura, com o norte em cima, e ordena pelo código", () => {
    const { viewBox, paths } = toSvgPaths([square(2, 1), square(1, 0)], { codeOf: (f) => f.properties.code });
    // A altura arredonda para cima: o cosseno da latitude do centro (0,5°) deixa a escala um pouco maior que 500.
    expect(viewBox).toBe("0 0 1000 501");
    expect(paths.map((p) => p.code)).toEqual([1, 2]);
    expect(paths[0]!.d).toBe("M0 500L500 500L500 0L0 0L0 500Z");
  });

  it("o módulo gerado diz de onde veio e que não se edita à mão", () => {
    const src = moduleSource({ name: "m", source: "IBGE, teste", viewBox: "0 0 1 1", paths: [{ code: 1, d: "M0 0Z" }] });
    expect(src).toContain("GERADO por scripts/generate-member-map.mjs");
    expect(src).toContain("Fonte: IBGE, teste");
    expect(src).toContain('{ code: 1, d: "M0 0Z" }');
  });

  it("o módulo gerado do mapa das UFs grava a sigla como texto", () => {
    expect(moduleSource({ name: "m", source: "IBGE", viewBox: "0 0 1 1", paths: [{ code: "SP", d: "M0 0Z" }] })).toContain('{ code: "SP", d: "M0 0Z" }');
  });

  it("acha os municípios de uma UF, inclusive com apóstrofo no nome, e nada de outra UF", () => {
    const sql = "(3550308, 'São Paulo', 'SP'), (3545803, 'Santa Bárbara d''Oeste', 'SP'),\n(3304557, 'Rio de Janeiro', 'RJ')";
    expect(stateMunicipalityCodesFromMigration(sql, "SP")).toEqual([3545803, 3550308]);
  });

  it("o código IBGE de cada UF leva às 27 siglas do app, sem repetir", () => {
    const siglas = Object.values(UF_BY_IBGE_CODE);
    expect(new Set(siglas).size).toBe(27);
    expect([...siglas].sort()).toEqual(states.map((s) => s.code).sort());
  });

  it("o gerador para com erro se uma UF do IBGE não tem sigla no app (#541), em vez de gravar o estado sem código", () => {
    expect(ufOfIbgeCode(35)).toBe("SP");
    expect(ufOfIbgeCode(53)).toBe("DF");
    expect(() => ufOfIbgeCode(99)).toThrow(/UF 99/);
    // Só chave própria do mapa: o que o Object herda não vira sigla.
    for (const inherited of ["constructor", "__proto__", "toString"]) {
      expect(() => ufOfIbgeCode(inherited as unknown as number)).toThrow(/sem sigla/);
    }
  });

  it("acha a RMSP só nas linhas marcadas com 'rmsp'", () => {
    expect(rmspCodesFromMigration("(3550308, 'São Paulo', 'SP', 'rmsp'),\n(3509502, 'Campinas', 'SP', null),")).toEqual([3550308]);
  });
});
