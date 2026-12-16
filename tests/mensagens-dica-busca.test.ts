// B8 (UX 16/12): a busca por nome continua exigindo 4 letras; a dica diz como passar do mínimo com nome curto.
import { describe, expect, it } from "vitest";
import { instance } from "@config/instance";

describe("dica de Nova mensagem", () => {
  it("mantém o mínimo de 4 letras e sugere nome e sobrenome", () => {
    expect(instance.messages.searchHint).toContain("4 letras");
    expect(instance.messages.searchHint).toContain("nome e sobrenome ajudam");
  });
});
