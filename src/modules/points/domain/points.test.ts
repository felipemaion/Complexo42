import { describe, expect, it } from "vitest";
import { canCorrect, parseAdjustForm, parseCursor, pointsText, type PointEntry } from "./points";

const PERSON = "11111111-1111-4111-8111-111111111111";
const form = (fields: Record<string, string>) => {
  const data = new FormData();
  for (const [key, value] of Object.entries(fields)) data.set(key, value);
  return data;
};
const entry = (over: Partial<PointEntry> = {}): PointEntry => ({
  id: 7, points: 20, reason: "course", elective: false, house: "casa-a", title: "Curso", adjustmentReason: null, canAdjust: true, createdAt: "2026-12-22T12:00:00Z", remaining: 20, ...over,
});

describe("parseAdjustForm", () => {
  const ok = { pessoa: PERSON, lancamento: "7", pontos: "5", motivo: "error" };

  it("a pessoa, o lançamento, quanto tirar e o motivo da lista", () => {
    expect(parseAdjustForm(form(ok))).toEqual({ person: PERSON, entry: 7, points: 5, reason: "error" });
  });

  it.each([
    ["pessoa torta", { pessoa: "x" }],
    ["sem lançamento", { lancamento: "" }],
    ["lançamento torto", { lancamento: "7;1" }],
    ["zero", { pontos: "0" }],
    ["negativo", { pontos: "-5" }],
    ["fração", { pontos: "1.5" }],
    ["motivo fora da lista", { motivo: "castigo" }],
    ["sem motivo", { motivo: "" }],
  ])("recusa %s", (_case, change) => {
    expect(parseAdjustForm(form({ ...ok, ...change }))).toBeNull();
  });
});

describe("canCorrect", () => {
  it("só quando o banco deixa e ainda resta o que tirar", () => {
    expect(canCorrect(entry())).toBe(true);
    expect(canCorrect(entry({ canAdjust: false }))).toBe(false);
    expect(canCorrect(entry({ remaining: 0 }))).toBe(false);
    expect(canCorrect(entry({ reason: "adjustment", remaining: null }))).toBe(false);
  });
});

describe("pointsText e parseCursor", () => {
  const text = { one: "{points} ponto", many: "{points} pontos" };

  it("singular, plural e o sinal de menos legível", () => {
    expect(pointsText(1, text)).toBe("1 ponto");
    expect(pointsText(20, text)).toBe("20 pontos");
    expect(pointsText(0, text)).toBe("0 pontos");
    expect(pointsText(-1, text)).toBe("−1 ponto");
    expect(pointsText(-10, text)).toBe("−10 pontos");
  });

  it("a página mais antiga vem de um número; o resto volta ao começo", () => {
    expect(parseCursor("12")).toBe(12);
    for (const raw of [undefined, "", "0", "-1", "x", "1.5", "9".repeat(20)]) expect(parseCursor(raw), String(raw)).toBeNull();
  });
});
