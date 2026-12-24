import { describe, expect, it } from "vitest";
import { hasAllWords } from "./text-search";

describe("hasAllWords", () => {
  it("todas as palavras, em qualquer ordem, sem ligar para acento nem caixa", () => {
    expect(hasAllWords("Doação de sangue Região Sul", "SUL doacao")).toBe(true);
    expect(hasAllWords("Doação de sangue Região Sul", "sul norte")).toBe(false);
  });

  it("busca vazia ou só com espaços acha tudo", () => {
    for (const query of ["", "   "]) expect(hasAllWords("qualquer", query)).toBe(true);
  });
});
