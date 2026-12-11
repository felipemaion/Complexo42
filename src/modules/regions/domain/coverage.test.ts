// Áreas da região (#528): a busca pelo nome, se há o que salvar, a leitura do pedido e o erro do banco em linguagem clara.
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  losingRegions,
  splitAreaMembers,
  coverageChanged,
  coverageErrorOf,
  coverageRequestKey,
  parseCoverageRequest,
  searchPlaces,
  toggleDistrict,
  toggleMunicipality,
} from "./coverage";

const REGION = "1a2b3c4d-5e6f-4a7b-8c9d-0e1f2a3b4c5d";
const TEAM = "5f0c8a1e-2b3d-4c5e-8f9a-0b1c2d3e4f5a";
const places = [
  { code: 3550308, name: "São Paulo" },
  { code: 3548708, name: "São Bernardo do Campo" },
  { code: 3547809, name: "Santo André" },
];

describe("searchPlaces", () => {
  it("acha sem acento nem caixa, com todas as palavras", () => {
    expect(searchPlaces(places, "sao").map((p) => p.code)).toEqual([3550308, 3548708]);
    expect(searchPlaces(places, "  ANDRE santo ").map((p) => p.code)).toEqual([3547809]);
  });

  it("busca vazia não lista o estado inteiro; o limite corta", () => {
    expect(searchPlaces(places, "  ")).toEqual([]);
    expect(searchPlaces(places, "s", 1)).toHaveLength(1);
  });

  afterEach(() => vi.restoreAllMocks());

  it("dobra os nomes da lista uma vez só, e não a cada tecla (#536)", () => {
    const list = places.map((place) => ({ ...place }));
    const normalize = vi.spyOn(String.prototype, "normalize");
    searchPlaces(list, "s");
    expect(normalize).toHaveBeenCalledTimes(list.length + 1);
    normalize.mockClear();
    searchPlaces(list, "sa");
    searchPlaces(list, "san");
    expect(normalize).toHaveBeenCalledTimes(2); // só o termo, uma vez por busca
  });
});

describe("toggleMunicipality e toggleDistrict: município inteiro e distritos dele não andam juntos (#536)", () => {
  const SAO_PAULO = 3550308;
  const SE = { code: 355030877, name: "Sé" };
  const MOEMA = { code: 355030855, name: "Moema" };
  const ABC = { code: 354780905, name: "Santo André" };
  const marked = (municipalities: number[], districts: { code: number; name: string }[]) => ({
    municipalities: new Set(municipalities),
    districts: new Map(districts.map((d) => [d.code, d.name])),
  });

  it("marcar o município inteiro desmarca os distritos dele, e só os dele", () => {
    const next = toggleMunicipality(marked([], [SE, MOEMA, ABC]), SAO_PAULO);
    expect([...next.municipalities]).toEqual([SAO_PAULO]);
    expect([...next.districts.keys()]).toEqual([ABC.code]);
  });

  it("desmarcar o município inteiro não mexe nos distritos", () => {
    const next = toggleMunicipality(marked([SAO_PAULO], [ABC]), SAO_PAULO);
    expect([...next.municipalities]).toEqual([]);
    expect([...next.districts.keys()]).toEqual([ABC.code]);
  });

  it("marcar um distrito tira o município inteiro dele; desmarcar só tira o distrito", () => {
    const next = toggleDistrict(marked([SAO_PAULO, 3547809], []), SE);
    expect([...next.municipalities]).toEqual([3547809]);
    expect([...next.districts]).toEqual([[SE.code, SE.name]]);
    const back = toggleDistrict(next, SE);
    expect([...back.municipalities]).toEqual([3547809]);
    expect([...back.districts]).toEqual([]);
  });
});

describe("coverageChanged", () => {
  const initial = { municipalities: [1, 2], districts: [10] };

  it("a mesma marcação em outra ordem não mudou", () => {
    expect(coverageChanged(initial, { municipalities: [2, 1], districts: [10] })).toBe(false);
  });

  it("área a mais, a menos ou decisão de equipe mudam", () => {
    expect(coverageChanged(initial, { municipalities: [1], districts: [10] })).toBe(true);
    expect(coverageChanged(initial, { municipalities: [1, 2], districts: [10, 11] })).toBe(true);
    expect(coverageChanged(initial, initial, { [TEAM]: REGION })).toBe(true);
  });
});

describe("coverageRequestKey", () => {
  const OTHER = "0b6f2d4e-3c1a-4f8e-9d2b-7a5c6e1f0a93";

  it("o mesmo pedido em outra ordem tem a mesma chave", () => {
    expect(coverageRequestKey({ municipalities: [2, 1], districts: [11, 10] }, { [TEAM]: REGION, [OTHER]: REGION })).toBe(
      coverageRequestKey({ municipalities: [1, 2], districts: [10, 11] }, { [OTHER]: REGION, [TEAM]: REGION }),
    );
  });

  it("outra área ou outra decisão mudam a chave", () => {
    const base = coverageRequestKey({ municipalities: [1], districts: [] }, { [TEAM]: REGION });
    expect(coverageRequestKey({ municipalities: [1, 2], districts: [] }, { [TEAM]: REGION })).not.toBe(base);
    expect(coverageRequestKey({ municipalities: [1], districts: [] }, { [TEAM]: OTHER })).not.toBe(base);
    expect(coverageRequestKey({ municipalities: [1], districts: [] })).not.toBe(base);
  });
});

describe("parseCoverageRequest", () => {
  it("lê ids e códigos, sem repetição", () => {
    const parsed = parseCoverageRequest({ regionId: REGION, municipalities: [1, 1, 2], districts: [10], decisions: { [TEAM]: REGION } });
    expect(parsed).toEqual({ ok: true, request: { regionId: REGION, municipalities: [1, 2], districts: [10], decisions: { [TEAM]: REGION } } });
  });

  it("formato estranho → failed", () => {
    expect(parseCoverageRequest({ regionId: "x", municipalities: [], districts: [], decisions: {} })).toEqual({ ok: false, error: "failed" });
    expect(parseCoverageRequest({ regionId: REGION, municipalities: [-1], districts: [], decisions: {} }).ok).toBe(false);
    expect(parseCoverageRequest({ regionId: REGION, municipalities: [], districts: [], decisions: { [TEAM]: "x" } }).ok).toBe(false);
    expect(parseCoverageRequest({ regionId: REGION, municipalities: [], districts: [], decisions: {}, extra: 1 }).ok).toBe(false);
  });
});

describe("coverageErrorOf", () => {
  it("cada recusa do banco vira um texto da tela", () => {
    expect(coverageErrorOf({ code: "42501" })).toBe("forbidden");
    expect(coverageErrorOf({ code: "PT409", message: "mixed_team_decision_required" })).toBe("decision_required");
    expect(coverageErrorOf({ code: "PT422", message: "coverage_area_invalid" })).toBe("invalid_area");
    expect(coverageErrorOf({ code: "PT422", message: "coverage_area_overlap" })).toBe("invalid_area");
    expect(coverageErrorOf({ code: "PT422", message: "team_decision_invalid" })).toBe("invalid_decision");
    expect(coverageErrorOf({ code: "PT422", message: "coverage_unit_invalid" })).toBe("failed");
    expect(coverageErrorOf({ code: "XX000" })).toBe("failed");
  });
});

describe("losingRegions: as regiões que perdem área no pedido, como o banco calcula (#574)", () => {
  const NORTH = "north";
  const EAST = "east";
  const owners = [
    { unit: NORTH, municipality: 4109609, district: null },
    { unit: EAST, municipality: 4106902, district: 410690205 },
    { unit: EAST, municipality: 4106902, district: 410690210 },
    { unit: REGION, municipality: 4100103, district: null },
  ];

  it("perde quem tinha o município inteiro ou o distrito marcado; a própria região não conta", () => {
    expect(losingRegions(owners, REGION, { municipalities: [4109609, 4100103], districts: [] })).toEqual(new Set([NORTH]));
    expect(losingRegions(owners, REGION, { municipalities: [], districts: [410690210] })).toEqual(new Set([EAST]));
  });

  it("como no banco: o município inteiro não tira distritos de outra região, nem um distrito tira o município inteiro", () => {
    expect(losingRegions(owners, REGION, { municipalities: [4106902], districts: [410960905] })).toEqual(new Set());
  });
});

describe("splitAreaMembers: a lista mostra só o que muda (#574)", () => {
  const rows = [
    { unit: "state", members: 4 },
    { unit: "north", members: 0 },
    { unit: "east", members: 7 },
    { unit: REGION, members: 2 },
    { unit: "west", members: 3 },
    { unit: "south", members: 0 },
  ];

  it("esta região, as que perdem área e o estado ficam à vista, mesmo com zero; nas outras, o zero some", () => {
    expect(splitAreaMembers(rows, new Set([REGION, "north", "state"]))).toEqual({
      changing: [
        { unit: "state", members: 4 },
        { unit: "north", members: 0 },
        { unit: REGION, members: 2 },
      ],
      others: [
        { unit: "east", members: 7 },
        { unit: "west", members: 3 },
      ],
    });
  });

  it("sem linhas: as duas listas vazias", () => {
    expect(splitAreaMembers([], new Set([REGION]))).toEqual({ changing: [], others: [] });
  });
});
