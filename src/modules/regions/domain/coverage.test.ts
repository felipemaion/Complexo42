// Áreas da região (#528): a busca pelo nome, se há o que salvar, a leitura do pedido e o erro do banco em linguagem clara.
import { describe, expect, it } from "vitest";
import { coverageChanged, coverageErrorOf, coverageRequestKey, parseCoverageRequest, searchPlaces } from "./coverage";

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
