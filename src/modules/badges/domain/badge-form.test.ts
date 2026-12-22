import { describe, expect, it } from "vitest";
import { parseAwardPrefsForm, parseBadgeForm, parseReason, parseThreshold } from "./badge-form";

describe("parseBadgeForm", () => {
  it("apara, junta as quebras de linha e aceita descrição vazia", () => {
    expect(parseBadgeForm({ name: "  Primeira missão ", description: "Concluiu\r\na primeira" })).toEqual({
      ok: true,
      badge: { name: "Primeira missão", description: "Concluiu a primeira" },
    });
    expect(parseBadgeForm({ name: "Ab", description: "" })).toMatchObject({ ok: true, badge: { description: "" } });
  });

  it.each([
    ["nome curto", { name: "A", description: "" }],
    ["nome longo", { name: "a".repeat(61), description: "" }],
    ["HTML no nome", { name: "<b>x", description: "" }],
    ["caractere invisível no nome", { name: "ab​cd", description: "" }],
    ["descrição longa", { name: "Boa", description: "a".repeat(301) }],
    ["HTML na descrição", { name: "Boa", description: "a > b" }],
    ["campo ausente", { name: null, description: "" }],
  ])("recusa %s", (_case, input) => {
    expect(parseBadgeForm(input)).toEqual({ ok: false, error: "invalid" });
  });

  it("conta letras como o banco: emoji vale um", () => {
    expect(parseBadgeForm({ name: "🔥".repeat(60), description: "" })).toMatchObject({ ok: true });
  });
});

describe("parseThreshold (medalha por limite de pontos, #36)", () => {
  it("vazio: medalha de conceder na mão; número inteiro de 1 a 100000", () => {
    expect(parseThreshold("")).toEqual({ ok: true, threshold: null });
    expect(parseThreshold(undefined)).toEqual({ ok: true, threshold: null });
    expect(parseThreshold(" 100 ")).toEqual({ ok: true, threshold: 100 });
    expect(parseThreshold("100000")).toEqual({ ok: true, threshold: 100_000 });
  });

  it.each(["0", "-1", "1.5", "100001", "1e3", "abc", 5])("recusa %j", (raw) => {
    expect(parseThreshold(raw)).toEqual({ ok: false });
  });
});

describe("parseReason (justificativa obrigatória)", () => {
  it("apara e junta as linhas", () => {
    expect(parseReason("  Organizou o mutirão.\nDuas vezes ")).toBe("Organizou o mutirão. Duas vezes");
  });

  it.each(["", "   ", "ok", "a".repeat(301), "<script>", "abc‮def", null, undefined, 3])("recusa %j", (raw) => {
    expect(parseReason(raw)).toBeNull();
  });
});

describe("parseAwardPrefsForm (o que o dono mostra no perfil, #37)", () => {
  const A = "11111111-1111-4111-8111-111111111111";
  const B = "22222222-2222-4222-8222-222222222222";
  const form = (fields: [string, string][]) => {
    const data = new FormData();
    for (const [key, value] of fields) data.append(key, value);
    return data;
  };

  it("ordena pela posição, empata pela ordem da tela e caixa desmarcada oculta", () => {
    expect(parseAwardPrefsForm(form([["medalha", A], [`ordem-${A}`, "2"], [`mostrar-${A}`, "on"], ["medalha", B], [`ordem-${B}`, "1"]]))).toEqual([
      { awardId: B, shown: false },
      { awardId: A, shown: true },
    ]);
    expect(parseAwardPrefsForm(form([["medalha", A], [`ordem-${A}`, "1"], ["medalha", B], [`ordem-${B}`, "1"]]))?.map((p) => p.awardId)).toEqual([A, B]);
  });

  it.each([
    ["nenhuma medalha", []],
    ["id torto", [["medalha", "x"], ["ordem-x", "1"]]],
    ["medalha repetida", [["medalha", A], ["medalha", A], [`ordem-${A}`, "1"]]],
    ["sem posição", [["medalha", A]]],
    ["posição zero", [["medalha", A], [`ordem-${A}`, "0"]]],
    ["posição que não é número", [["medalha", A], [`ordem-${A}`, "1e2"]]],
  ] as [string, [string, string][]][])("recusa %s", (_case, fields) => {
    expect(parseAwardPrefsForm(form(fields))).toBeNull();
  });
});
