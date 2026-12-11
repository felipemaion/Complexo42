// Lista das áreas do mapa do estado (#541): seções por região, busca, lote e destaque no mapa. Funções puras.
import { describe, expect, it } from "vitest";
import { areaSections, filterAreas, mapHighlightRules, moveMunicipalities, NO_REGION_SECTION, SPLIT_SECTION } from "./area-list";
import { districtKey, municipalityKey } from "./state-coverage";

const NORTH = "1a2b3c4d-5e6f-4a7b-8c9d-0e1f2a3b4c5d";
const EAST = "2b3c4d5e-6f7a-4b8c-9d0e-1f2a3b4c5d6e";
const CAPITAL = 3550308;
const places = [
  { code: 3500105, name: "Adamantina" },
  { code: 3507209, name: "Borá" },
  { code: CAPITAL, name: "São Paulo" },
  { code: 3509502, name: "Campinas" },
];

describe("areaSections", () => {
  it("põe 'Sem região' primeiro e uma seção por região, na ordem das regiões, mesmo vazia", () => {
    const paint = { [municipalityKey(3507209)]: EAST, [municipalityKey(3509502)]: NORTH };
    const sections = areaSections({ regionIds: [NORTH, EAST], places, paint });
    expect(sections.map((section) => section.id)).toEqual([NO_REGION_SECTION, NORTH, EAST]);
    expect(sections[0]?.places.map((place) => place.name)).toEqual(["Adamantina", "São Paulo"]);
    expect(sections[1]?.places.map((place) => place.name)).toEqual(["Campinas"]);
    expect(sections[2]?.places.map((place) => place.name)).toEqual(["Borá"]);
    expect(areaSections({ regionIds: [NORTH, EAST], places, paint: {} })[2]?.places).toEqual([]);
  });

  it("o município dividido por distrito vai para a seção própria, no fim", () => {
    const paint = { [districtKey(355030801)]: NORTH };
    const sections = areaSections({ regionIds: [NORTH], places, paint });
    expect(sections.map((section) => section.id)).toEqual([NO_REGION_SECTION, NORTH, SPLIT_SECTION]);
    expect(sections[2]?.places.map((place) => place.code)).toEqual([CAPITAL]);
  });

  it("área de região que não está na lista (arquivada) conta como sem região", () => {
    const sections = areaSections({ regionIds: [NORTH], places, paint: { [municipalityKey(3507209)]: EAST } });
    expect(sections[0]?.places.map((place) => place.name)).toContain("Borá");
  });
});

describe("filterAreas", () => {
  it("sem termo devolve tudo; com termo, ignora acento e caixa e não corta o resultado", () => {
    expect(filterAreas(places, "  ")).toEqual(places);
    expect(filterAreas(places, "bora").map((place) => place.name)).toEqual(["Borá"]);
    const many = Array.from({ length: 50 }, (_, index) => ({ code: index + 1, name: `Vila ${index}` }));
    expect(filterAreas(many, "vila")).toHaveLength(50);
  });
});

describe("moveMunicipalities", () => {
  it("põe todos na região, sem alternar quem já estava nela, e desfaz a divisão por distrito", () => {
    const paint = { [municipalityKey(3507209)]: NORTH, [districtKey(355030801)]: EAST };
    expect(moveMunicipalities(paint, [3507209, 3500105, CAPITAL], NORTH)).toEqual({
      [municipalityKey(3507209)]: NORTH,
      [municipalityKey(3500105)]: NORTH,
      [municipalityKey(CAPITAL)]: NORTH,
    });
  });

  it("com o Apagar (nulo), todos voltam para o estado", () => {
    const paint = { [municipalityKey(3507209)]: NORTH, [municipalityKey(3500105)]: EAST };
    expect(moveMunicipalities(paint, [3507209, 3500105], null)).toEqual({});
  });
});

describe("mapHighlightRules", () => {
  it("contorna no mapa só os códigos achados, dentro do escopo; sem achado, nada", () => {
    expect(mapHighlightRules([3507209, 3500105], "#m")).toBe(
      '#m [data-code="3507209"],#m [data-code="3500105"]{stroke:currentColor;stroke-width:2.5}',
    );
    expect(mapHighlightRules([], "#m")).toBe("");
  });
});
