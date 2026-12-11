// Lista das áreas do mapa do estado (#541): seções por região, busca, lote e destaque no mapa. Funções puras.
import { describe, expect, it } from "vitest";
import { applyBrush, areaSections, coordinatorLine, filterAreas, mapHighlightRules, moveMunicipalities, NO_REGION_SECTION, SPLIT_SECTION } from "./area-list";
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

describe("applyBrush (Enter na busca)", () => {
  const districts = [355030801, 355030802];
  it("município: põe na região do pincel e, se já está nela, não tira", () => {
    const once = applyBrush({}, { kind: "municipality", code: 3507209 }, NORTH, districts);
    expect(once).toEqual({ [municipalityKey(3507209)]: NORTH });
    expect(applyBrush(once, { kind: "municipality", code: 3507209 }, NORTH, districts)).toEqual(once);
  });

  it("distrito: pinta, não tira quando já é da região (nem pela cidade inteira) e o 'Sem região' tira", () => {
    const once = applyBrush({}, { kind: "district", code: 355030801 }, NORTH, districts);
    expect(once).toEqual({ [districtKey(355030801)]: NORTH });
    expect(applyBrush(once, { kind: "district", code: 355030801 }, NORTH, districts)).toEqual(once);
    const whole = { [municipalityKey(CAPITAL)]: NORTH };
    expect(applyBrush(whole, { kind: "district", code: 355030802 }, NORTH, districts)).toEqual(whole);
    expect(applyBrush(once, { kind: "district", code: 355030801 }, null, districts)).toEqual({});
    expect(applyBrush({}, { kind: "district", code: 355030801 }, null, districts)).toEqual({});
  });

  it("distrito: a cidade dele vem dos sete primeiros dígitos; a cidade inteira de outro município não conta", () => {
    // 355030801 → 3550308 (a capital); 350950201 → 3509502 (outro município), que não está pintado.
    const capitalWhole = { [municipalityKey(CAPITAL)]: NORTH };
    expect(applyBrush(capitalWhole, { kind: "district", code: 355030801 }, NORTH, districts)).toBe(capitalWhole);
    expect(applyBrush(capitalWhole, { kind: "district", code: 350950201 }, NORTH, [350950201])).toEqual({
      ...capitalWhole,
      [districtKey(350950201)]: NORTH,
    });
  });
});

describe("coordinatorLine", () => {
  const text = {
    label: "Coordena: {nomes}",
    none: "Sem coordenação",
    noName: "(sem nome no perfil)",
    more: "+{count}",
    unnamed: "Coordena: {count} pessoas",
  };
  it("sem ninguém: 'Sem coordenação'", () => {
    expect(coordinatorLine([], text)).toBe("Sem coordenação");
  });
  it("até dois nomes, na ordem; quem não tem nome no perfil entra no '+N'", () => {
    expect(coordinatorLine(["Ana"], text)).toBe("Coordena: Ana");
    expect(coordinatorLine(["Ana", null], text)).toBe("Coordena: Ana +1");
  });
  it("os nomes conhecidos vêm antes dos nulos, na ordem de nomeação entre eles", () => {
    expect(coordinatorLine([null, null, "Ana"], text)).toBe("Coordena: Ana +2");
    expect(coordinatorLine([null, "Bia", null, "Ana", "Caio"], text)).toBe("Coordena: Bia, Ana +3");
  });
  it("mais de dois: os dois primeiros e '+N'", () => {
    expect(coordinatorLine(["Ana", "Bia", "Caio", "Davi"], text)).toBe("Coordena: Ana, Bia +2");
  });
  it("ninguém com nome visível: só a contagem, em vez de repetir '(sem nome no perfil)'", () => {
    expect(coordinatorLine([null, null, null], text)).toBe("Coordena: 3 pessoas");
    expect(coordinatorLine([null], text)).toBe("Coordena: (sem nome no perfil)");
  });
});
