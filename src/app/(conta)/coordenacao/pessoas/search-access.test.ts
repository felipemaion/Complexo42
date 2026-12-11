import { describe, expect, it } from "vitest";
import type { CoordinationScope } from "@/modules/navigation";
import { searchAccess } from "./search-access";

const scope = (kind: CoordinationScope["kind"]): CoordinationScope =>
  ({ kind, unitId: "u", houseKey: kind === "house" ? "casa-x" : null, title: kind, href: `/coordenacao/${kind}`, hasQuestionnaireDelegation: false }) as CoordinationScope;

describe("searchAccess (#540, PR 7b)", () => {
  it("gestor: busca, por nome, e histórico e equipes", () => {
    expect(searchAccess(true, [scope("state")])).toEqual({ allowed: true, byName: true, teamWork: true });
  });

  it("coordenador de casa: busca por habilidade e coorte, sem nome nem histórico", () => {
    expect(searchAccess(false, [scope("house")])).toEqual({ allowed: true, byName: false, teamWork: false });
  });

  it("coordenador de casa da região (também monitor): ganha histórico e equipes, mas não o nome", () => {
    expect(searchAccess(false, [scope("house"), scope("monitoring")])).toEqual({ allowed: true, byName: false, teamWork: true });
  });

  it("monitor sozinho não abre a busca (o banco recusa o nome e a tela dele não tem o comando)", () => {
    expect(searchAccess(false, [scope("monitoring")]).allowed).toBe(false);
  });

  it("escopos ilegíveis: só o que o papel de gestor dá", () => {
    expect(searchAccess(false, null)).toEqual({ allowed: false, byName: false, teamWork: false });
    expect(searchAccess(true, null)).toEqual({ allowed: true, byName: true, teamWork: true });
  });
});
