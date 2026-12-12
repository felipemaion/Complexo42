import { instance } from "@config/instance";
import { describe, expect, it } from "vitest";

// ADR 0008 (emenda da #610): entra quem fez a formação, sem exigir aprovação.
describe("critério de entrada nos textos da lista de autorizados", () => {
  const { allowlist } = instance.coordination;

  it("a origem da lista fala em quem fez, não em quem concluiu", () => {
    expect(allowlist.sources.academy).toBe("Lista de quem fez a formação");
  });

  it("a tela diz que a aprovação não é exigida", () => {
    expect(allowlist.intro).toContain("com ou sem aprovação");
  });
});
