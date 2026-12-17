import { describe, expect, it } from "vitest";
import { isPlaceholder } from "./placeholder";

describe("isPlaceholder", () => {
  it("reconhece o texto que a instância ainda não entregou", () => {
    expect(isPlaceholder("[PREENCHER] Atividade exemplo 1A")).toBe(true);
  });

  it("texto entregue não é marcador", () => {
    expect(isPlaceholder("Organizar um encontro no bairro")).toBe(false);
  });
});
