// Mapa do estado (#541): o pincel por região, a capital por distrito, o pedido único de `set_state_coverage`, a chave
// da prévia e as cores do mapa. Funções puras: quem decide é o banco (R15).
import { describe, expect, it } from "vitest";
import {
  REGION_COLORS,
  districtKey,
  mapFillRules,
  municipalityKey,
  municipalityPaint,
  paintChanged,
  paintDistrict,
  paintFromCoverage,
  paintMunicipality,
  paintWholeMunicipality,
  parseStateCoverageRequest,
  regionColors,
  stateCoverageErrorOf,
  stateCoverageRegions,
  changedCoverageRegions,
  stateCoverageSummarySchema,
  stateRequestKey,
} from "./state-coverage";

const NORTH = "1a2b3c4d-5e6f-4a7b-8c9d-0e1f2a3b4c5d";
const EAST = "2b3c4d5e-6f7a-4b8c-9d0e-1f2a3b4c5d6e";
const STATE = "3c4d5e6f-7a8b-4c9d-8e1f-2a3b4c5d6e7f";
const TEAM = "5f0c8a1e-2b3d-4c5e-8f9a-0b1c2d3e4f5a";
/** A versão da cobertura do estado (`state_coverage_version`): um md5. */
const VERSION = "0123456789abcdef0123456789abcdef";
const CAPITAL = 3550308;
const CAPITAL_DISTRICTS = [355030801, 355030802, 355030803];
const GUARULHOS = 3518800;

describe("paintFromCoverage", () => {
  it("cada área marcada fica com a cor da sua região", () => {
    const paint = paintFromCoverage([
      { id: NORTH, municipalities: [GUARULHOS], districts: [] },
      { id: EAST, municipalities: [], districts: [355030801] },
    ]);
    expect(paint).toEqual({ [municipalityKey(GUARULHOS)]: NORTH, [districtKey(355030801)]: EAST });
  });
});

describe("paintMunicipality", () => {
  it("pinta com o pincel; clicar de novo com a mesma cor tira a região", () => {
    const painted = paintMunicipality({}, GUARULHOS, NORTH);
    expect(painted).toEqual({ [municipalityKey(GUARULHOS)]: NORTH });
    expect(paintMunicipality(painted, GUARULHOS, NORTH)).toEqual({});
  });

  it("outra cor troca a região; o Apagar (sem pincel) tira", () => {
    const painted = paintMunicipality({}, GUARULHOS, NORTH);
    expect(paintMunicipality(painted, GUARULHOS, EAST)).toEqual({ [municipalityKey(GUARULHOS)]: EAST });
    expect(paintMunicipality(painted, GUARULHOS, null)).toEqual({});
  });

  it("pintar o município inteiro desfaz a divisão por distrito", () => {
    const split = { [districtKey(355030801)]: NORTH, [districtKey(355030802)]: EAST };
    expect(paintMunicipality(split, CAPITAL, EAST)).toEqual({ [municipalityKey(CAPITAL)]: EAST });
  });

  it("não muda o pedido recebido", () => {
    const paint = Object.freeze({ [municipalityKey(GUARULHOS)]: NORTH });
    paintMunicipality(paint, GUARULHOS, EAST);
    expect(paint).toEqual({ [municipalityKey(GUARULHOS)]: NORTH });
  });
});

describe("paintDistrict", () => {
  it("pinta e tira o distrito como o município", () => {
    const painted = paintDistrict({}, 355030801, NORTH, CAPITAL_DISTRICTS);
    expect(painted).toEqual({ [districtKey(355030801)]: NORTH });
    expect(paintDistrict(painted, 355030801, NORTH, CAPITAL_DISTRICTS)).toEqual({});
  });

  it("dividir a capital inteira: os outros distritos ficam com a região que a cidade tinha", () => {
    const whole = { [municipalityKey(CAPITAL)]: NORTH };
    expect(paintDistrict(whole, 355030802, EAST, CAPITAL_DISTRICTS)).toEqual({
      [districtKey(355030801)]: NORTH,
      [districtKey(355030802)]: EAST,
      [districtKey(355030803)]: NORTH,
    });
  });
});

describe("paintWholeMunicipality", () => {
  it("a capital inteira com o pincel, sem os distritos; sem pincel, limpa tudo", () => {
    const split = { [districtKey(355030801)]: NORTH, [municipalityKey(GUARULHOS)]: EAST };
    expect(paintWholeMunicipality(split, CAPITAL, EAST)).toEqual({ [municipalityKey(CAPITAL)]: EAST, [municipalityKey(GUARULHOS)]: EAST });
    expect(paintWholeMunicipality(split, CAPITAL, null)).toEqual({ [municipalityKey(GUARULHOS)]: EAST });
  });

  it("não alterna: pintar de novo com a mesma cor mantém", () => {
    const whole = { [municipalityKey(CAPITAL)]: EAST };
    expect(paintWholeMunicipality(whole, CAPITAL, EAST)).toEqual(whole);
  });
});

describe("municipalityPaint", () => {
  it("a região do município inteiro, dividido ou sem região", () => {
    const paint = { [municipalityKey(GUARULHOS)]: NORTH, [districtKey(355030801)]: EAST };
    expect(municipalityPaint(paint, GUARULHOS)).toEqual({ kind: "region", region: NORTH });
    expect(municipalityPaint(paint, CAPITAL)).toEqual({ kind: "split" });
    expect(municipalityPaint(paint, 3500105)).toEqual({ kind: "none" });
  });
});

describe("stateCoverageRegions", () => {
  it("toda região do estado entra no pedido, inclusive a que ficou sem área", () => {
    const paint = { [municipalityKey(GUARULHOS)]: NORTH, [districtKey(355030801)]: NORTH };
    expect(stateCoverageRegions([NORTH, EAST], paint)).toEqual({
      [NORTH]: { municipalities: [GUARULHOS], districts: [355030801] },
      [EAST]: { municipalities: [], districts: [] },
    });
  });

  it("ignora a cor de uma região que não é do estado", () => {
    expect(stateCoverageRegions([NORTH], { [municipalityKey(GUARULHOS)]: EAST })).toEqual({ [NORTH]: { municipalities: [], districts: [] } });
  });
});

describe("changedCoverageRegions", () => {
  const baseline = { [municipalityKey(GUARULHOS)]: NORTH, [districtKey(355030801)]: EAST };

  it("pintar só numa região manda só ela: as outras não são regravadas com a base da página", () => {
    const paint = paintMunicipality(baseline, 3500105, EAST);
    expect(changedCoverageRegions([NORTH, EAST], baseline, paint)).toEqual({
      [EAST]: { municipalities: [3500105], districts: [355030801] },
    });
  });

  it("área apagada ou tomada: vai a região que mudou de lista", () => {
    const erased = paintMunicipality(baseline, GUARULHOS, null);
    expect(changedCoverageRegions([NORTH, EAST], baseline, erased)).toEqual({ [NORTH]: { municipalities: [], districts: [] } });
    const taken = paintMunicipality(baseline, GUARULHOS, EAST);
    expect(changedCoverageRegions([NORTH, EAST], baseline, taken)).toEqual({
      [NORTH]: { municipalities: [], districts: [] },
      [EAST]: { municipalities: [GUARULHOS], districts: [355030801] },
    });
  });

  it("nada mudou (só decisões, ou a prévia inicial): uma região com a lista atual, que o banco não regrava", () => {
    expect(changedCoverageRegions([NORTH, EAST], baseline, baseline)).toEqual({
      [NORTH]: { municipalities: [GUARULHOS], districts: [] },
    });
  });
});

describe("paintChanged e stateRequestKey", () => {
  it("só muda quando alguma área troca de região, sem depender da ordem", () => {
    const a = { [municipalityKey(GUARULHOS)]: NORTH, [districtKey(355030801)]: EAST };
    const b = { [districtKey(355030801)]: EAST, [municipalityKey(GUARULHOS)]: NORTH };
    expect(paintChanged(a, b)).toBe(false);
    expect(stateRequestKey(a)).toBe(stateRequestKey(b));
    expect(paintChanged(a, { [municipalityKey(GUARULHOS)]: NORTH })).toBe(true);
    expect(paintChanged(a, { ...a, [municipalityKey(GUARULHOS)]: EAST })).toBe(true);
  });

  it("a decisão de equipe muda a chave e conta como mudança", () => {
    expect(stateRequestKey({}, { [TEAM]: NORTH })).not.toBe(stateRequestKey({}));
    expect(paintChanged({}, {}, { [TEAM]: NORTH })).toBe(true);
  });
});

describe("regionColors e mapFillRules", () => {
  it("uma cor por região, na ordem, voltando ao começo da paleta", () => {
    const ids = Array.from({ length: REGION_COLORS.length + 1 }, (_, index) => `r${index}`);
    const colors = regionColors(ids);
    expect(colors.r0).toBe(REGION_COLORS[0]);
    expect(colors[`r${REGION_COLORS.length}`]).toBe(REGION_COLORS[0]);
  });

  it("agrupa os códigos por cor e marca o município dividido", () => {
    const paint = { [municipalityKey(GUARULHOS)]: NORTH, [districtKey(355030801)]: EAST };
    const css = mapFillRules(paint, { [NORTH]: "#111111", [EAST]: "#222222" }, "#mapa");
    expect(css).toContain(`#mapa [data-code="${GUARULHOS}"]{fill:#111111}`);
    expect(css).toContain(`#mapa [data-code="355030801"]{fill:#222222}`);
    expect(css).toMatch(new RegExp(`#mapa \\[data-code="${CAPITAL}"\\]\\{fill:[^}]+\\}`));
  });

  it("região sem cor conhecida não gera regra", () => {
    expect(mapFillRules({ [municipalityKey(GUARULHOS)]: NORTH }, {}, "#mapa")).toBe("");
  });
});

describe("parseStateCoverageRequest", () => {
  const request = {
    stateId: STATE,
    regions: { [NORTH]: { municipalities: [GUARULHOS, GUARULHOS], districts: [] } },
    decisions: { [TEAM]: STATE },
    version: VERSION,
  };

  it("aceita ids e códigos, sem repetição", () => {
    const parsed = parseStateCoverageRequest(request);
    expect(parsed).toEqual({ ok: true, request: { ...request, regions: { [NORTH]: { municipalities: [GUARULHOS], districts: [] } } } });
  });

  it("formato estranho, região que não é uuid ou pedido sem região: failed", () => {
    expect(parseStateCoverageRequest({ ...request, extra: 1 })).toEqual({ ok: false, error: "failed" });
    expect(parseStateCoverageRequest({ ...request, regions: { norte: { municipalities: [], districts: [] } } })).toEqual({ ok: false, error: "failed" });
    expect(parseStateCoverageRequest({ ...request, regions: {} })).toEqual({ ok: false, error: "failed" });
    expect(parseStateCoverageRequest({ ...request, regions: { [NORTH]: { municipalities: [-1], districts: [] } } })).toEqual({ ok: false, error: "failed" });
  });

  it("sem a versão da base, ou com versão fora do formato (md5): failed", () => {
    expect(parseStateCoverageRequest({ ...request, version: undefined })).toEqual({ ok: false, error: "failed" });
    expect(parseStateCoverageRequest({ ...request, version: "velha" })).toEqual({ ok: false, error: "failed" });
  });
});

describe("stateCoverageErrorOf", () => {
  it("a área repetida e a região de fora são área inválida; o resto como na região", () => {
    expect(stateCoverageErrorOf({ code: "PT422", message: "coverage_area_duplicated" })).toBe("invalid_area");
    expect(stateCoverageErrorOf({ code: "PT422", message: "coverage_unit_invalid" })).toBe("invalid_area");
    expect(stateCoverageErrorOf({ code: "PT409" })).toBe("decision_required");
    expect(stateCoverageErrorOf({ code: "PT409", message: "coverage_stale" })).toBe("outdated");
    expect(stateCoverageErrorOf({ code: "42501" })).toBe("forbidden");
    expect(stateCoverageErrorOf({ code: "XX000" })).toBe("failed");
  });
});

describe("stateCoverageSummarySchema", () => {
  it("lê o resumo de set_state_coverage, com as áreas por região", () => {
    const summary = {
      regions: [{ unit: NORTH, areas: 2 }],
      members_moved: 1,
      members_to_state: 1,
      teams_moved: 0,
      moved_teams: [{ team: TEAM, from: STATE, to: NORTH }],
      mixed_teams: [{ team: TEAM, decision_required: true, targets: [STATE, NORTH] }],
      region_members: [{ unit: NORTH, members: 4 }],
      version: VERSION,
    };
    expect(stateCoverageSummarySchema.parse(summary)).toEqual(summary);
  });

  it("exige quem volta para o estado (`members_to_state`, #541): a prévia sempre mostra esse número", () => {
    const summary = { regions: [], members_moved: 0, teams_moved: 0, mixed_teams: [], region_members: [], version: VERSION };
    expect(stateCoverageSummarySchema.safeParse(summary).success).toBe(false);
  });

  it("exige as equipes que mudam (`moved_teams`, #536): a prévia mostra o nome de cada uma", () => {
    const summary = { regions: [], members_moved: 0, members_to_state: 0, teams_moved: 0, mixed_teams: [], version: VERSION };
    expect(stateCoverageSummarySchema.safeParse(summary).success).toBe(false);
    expect(stateCoverageSummarySchema.safeParse({ ...summary, moved_teams: [] }).success).toBe(true);
  });
});
