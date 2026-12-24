import { describe, expect, it } from "vitest";
import { parseSeriesMove, seriesMoves } from "./series";

const levels = ["d", "c", "b", "a"];
const moves = (current: string) => seriesMoves(levels, current).map((m) => `${m.to}|${m.reason}`);

describe("seriesMoves (ADR 0029 §2)", () => {
  it("da primeira série: para a seguinte com a trilha cumprida, ou direto na terceira por avaliação", () => {
    expect(moves("d")).toEqual(["c|trail_done", "b|direct_entry"]);
  });

  it("das demais sobe um degrau e desce qualquer um, com os motivos de rebaixamento", () => {
    expect(moves("b")).toEqual([
      "a|criteria_met",
      "c|missed_deliveries",
      "c|missed_module",
      "c|other",
      "d|missed_deliveries",
      "d|missed_module",
      "d|other",
    ]);
  });

  it("na última só desce; série desconhecida não tem movimento", () => {
    expect(moves("a").every((m) => !m.endsWith("criteria_met"))).toBe(true);
    expect(moves("x")).toEqual([]);
  });
});

describe("parseSeriesMove", () => {
  it("lê série e motivo", () => {
    expect(parseSeriesMove("c|trail_done")).toEqual({ level: "c", reason: "trail_done" });
  });

  it("recusa o que não tem a forma série|motivo", () => {
    for (const bad of ["", "c", "c|", "|x", "c|a|b", "C|x", null, 3]) expect(parseSeriesMove(bad)).toBeNull();
  });
});
