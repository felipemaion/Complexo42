import { describe, expect, it } from "vitest";
import { teamLinkLabel } from "./team-list";

// Equipes de nome igual em unidades diferentes ("Equipe 1"): o leitor de tela ouvia "Abrir: Equipe 1" três vezes
// (relatório de UX 2026-12-16, A13). O nome acessível contém o texto visível (WCAG 2.5.3) e leva a unidade.
describe("nome acessível dos links da lista de equipes", () => {
  it("leva a unidade da equipe", () => {
    expect(teamLinkLabel("Abrir", { name: "Equipe 1", parentName: "Unidade ABC" })).toBe("Abrir: Equipe 1, Unidade ABC");
  });

  it("sem unidade, só o nome", () => {
    expect(teamLinkLabel("Abrir", { name: "Equipe 1", parentName: null })).toBe("Abrir: Equipe 1");
  });
});
