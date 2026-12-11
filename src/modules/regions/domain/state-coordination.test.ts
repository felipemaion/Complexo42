// Coordenação estadual pelo mapa do Brasil (#541): o pedido de nomear e o de retirar, a URL de volta (só sigla e
// códigos) e o CSS do mapa, que só aceita sigla de UF no seletor.
import { describe, expect, it } from "vitest";
import {
  STATES_PATH,
  brazilMapCss,
  coordinationCounts,
  isStateCode,
  livesOutside,
  parseStateCoordinatorRequest,
  parseStateRevokeRequest,
  statesHref,
} from "./state-coordination";

const STATE = "5f0c8a1e-2b3d-4c5e-8f9a-0b1c2d3e4f5a";
const ASSIGNMENT = "1a2b3c4d-5e6f-4a7b-8c9d-0e1f2a3b4c5d";

function form(fields: Record<string, string>): FormData {
  const data = new FormData();
  for (const [name, value] of Object.entries(fields)) data.set(name, value);
  return data;
}

describe("isStateCode", () => {
  it("só duas letras maiúsculas", () => {
    expect(isStateCode("SP")).toBe(true);
    for (const bad of ["sp", "S", "SPX", 'S"', "", null, 35]) expect(isStateCode(bad)).toBe(false);
  });
});

describe("parseStateCoordinatorRequest", () => {
  it("normaliza o e-mail e confere o id do estado", () => {
    expect(parseStateCoordinatorRequest(form({ email: " Pessoa@Exemplo.org ", estado: STATE }))).toEqual({
      ok: true,
      request: { email: "pessoa@exemplo.org", stateId: STATE },
    });
  });

  it("e-mail inválido → invalid_email; estado que não é uuid → failed", () => {
    expect(parseStateCoordinatorRequest(form({ email: "sem-arroba", estado: STATE }))).toEqual({ ok: false, error: "invalid_email" });
    expect(parseStateCoordinatorRequest(form({ email: "a@exemplo.org", estado: "SP" }))).toEqual({ ok: false, error: "failed" });
  });
});

describe("parseStateRevokeRequest", () => {
  it("a atribuição e a sigla para voltar ao mesmo estado", () => {
    expect(parseStateRevokeRequest(form({ atribuicao: ASSIGNMENT, uf: "SP" }))).toEqual({ assignmentId: ASSIGNMENT, code: "SP" });
  });

  it("sigla inválida some; atribuição inválida → nulo", () => {
    expect(parseStateRevokeRequest(form({ atribuicao: ASSIGNMENT, uf: "<x>" }))).toEqual({ assignmentId: ASSIGNMENT, code: null });
    expect(parseStateRevokeRequest(form({ atribuicao: "1", uf: "SP" }))).toBeNull();
  });
});

describe("statesHref", () => {
  it("só a sigla e o código do aviso na URL", () => {
    expect(statesHref(null)).toBe(STATES_PATH);
    expect(statesHref("SP", { retirado: "1" })).toBe(`${STATES_PATH}?uf=SP&retirado=1`);
    expect(statesHref("x", { erro: "forbidden" })).toBe(`${STATES_PATH}?erro=forbidden`);
  });
});

describe("coordinationCounts", () => {
  it("conta os estados com e sem alguém na coordenação", () => {
    const states = [
      { id: STATE, code: "SP", name: "São Paulo", coordinators: [{ assignmentId: ASSIGNMENT, name: null, grantedAt: "2026-12-01T12:00:00Z", homeState: null }] },
      { id: ASSIGNMENT, code: "AC", name: "Acre", coordinators: [] },
    ];
    expect(coordinationCounts(states)).toEqual({ with: 1, without: 1 });
  });
});

describe("brazilMapCss", () => {
  it("pinta os estados com coordenação e contorna o escolhido, sempre dentro do escopo", () => {
    const css = brazilMapCss("#m", ["SP", "AC"], "RJ");
    expect(css).toContain('#m path[data-code="SP"],#m path[data-code="AC"]{fill:var(--color-primary)}');
    expect(css).toContain('#m path[data-code="RJ"]{');
  });

  it("contorna todos os estados com a cor de campo (3:1 contra o fundo), para os sem coordenação não sumirem", () => {
    const css = brazilMapCss("#m", [], null);
    expect(css).toBe("#m path{stroke:var(--color-field);stroke-width:1}");
  });

  it("sigla inválida nunca entra no seletor", () => {
    const css = brazilMapCss("#m", ['S"]{}', "sp"], '"]x');
    expect(css).not.toContain("data-code");
  });
});

describe("livesOutside (S4)", () => {
  it("só quando a UF de casa é conhecida e é outra", () => {
    expect(livesOutside("RJ", "SP")).toBe(true);
    expect(livesOutside("SP", "SP")).toBe(false);
    expect(livesOutside(null, "SP")).toBe(false);
  });
});
