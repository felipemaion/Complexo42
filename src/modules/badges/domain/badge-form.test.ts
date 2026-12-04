import { describe, expect, it } from "vitest";
import { badgeIcons, parseBadgeForm, parseReason } from "./badge-form";

describe("parseBadgeForm", () => {
  it("apara, junta as quebras de linha e aceita descrição vazia", () => {
    expect(parseBadgeForm({ name: "  Primeira missão ", description: "Concluiu\r\na primeira", icon: "estrela" })).toEqual({
      ok: true,
      badge: { name: "Primeira missão", description: "Concluiu a primeira", icon: "estrela" },
    });
    expect(parseBadgeForm({ name: "Ab", description: "", icon: "escudo" })).toMatchObject({ ok: true, badge: { description: "" } });
  });

  it("os ícones são os oito que o banco aceita", () => {
    expect(badgeIcons).toEqual(["estrela", "trofeu", "fogo", "livro", "megafone", "camera", "coracao", "escudo"]);
  });

  it.each([
    ["nome curto", { name: "A", description: "", icon: "estrela" }],
    ["nome longo", { name: "a".repeat(61), description: "", icon: "estrela" }],
    ["HTML no nome", { name: "<b>x", description: "", icon: "estrela" }],
    ["caractere invisível no nome", { name: "ab​cd", description: "", icon: "estrela" }],
    ["descrição longa", { name: "Boa", description: "a".repeat(301), icon: "estrela" }],
    ["HTML na descrição", { name: "Boa", description: "a > b", icon: "estrela" }],
    ["ícone fora da lista", { name: "Boa", description: "", icon: "foguete" }],
    ["campo ausente", { name: null, description: "", icon: "estrela" }],
  ])("recusa %s", (_case, input) => {
    expect(parseBadgeForm(input)).toEqual({ ok: false, error: "invalid" });
  });

  it("conta letras como o banco: emoji vale um", () => {
    expect(parseBadgeForm({ name: "🔥".repeat(60), description: "", icon: "fogo" })).toMatchObject({ ok: true });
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
