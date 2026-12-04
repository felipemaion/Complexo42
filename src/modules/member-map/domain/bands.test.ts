import { describe, expect, it } from "vitest";
import { bandFill, MAP_BANDS, parseBand } from "./bands";

describe("faixas do mapa (#24)", () => {
  it("aceita só as faixas do banco, nunca um número", () => {
    for (const band of MAP_BANDS) expect(parseBand(band)).toBe(band);
    for (const other of ["3", 3, "0", "", null, undefined, "< 4", "5-9"]) expect(parseBand(other)).toBeNull();
  });

  it("cada faixa tem uma cor diferente, cada vez mais forte; sem faixa, a cor neutra", () => {
    const fills = MAP_BANDS.map(bandFill);
    expect(new Set(fills).size).toBe(MAP_BANDS.length);
    const strength = fills.map((f) => Number(/(\d+)%/.exec(f)?.[1]));
    expect([...strength].sort((a, b) => a - b)).toEqual(strength);
    expect(bandFill(null)).toBe("var(--c-soft)");
  });
});
