// O papel efetivo (#582): o coordenador de casa da região conta como monitor; fora de região, nada.
import { describe, expect, it } from "vitest";
import { effectiveScopeRole } from "./scope-roles";

describe("effectiveScopeRole", () => {
  it("monitor e gestor ficam como estão, em qualquer unidade", () => {
    expect(effectiveScopeRole("monitor", "team")).toBe("monitor");
    expect(effectiveScopeRole("manager", "state")).toBe("manager");
  });
  it("coordenador de casa: monitor só na região", () => {
    expect(effectiveScopeRole("house_coordinator", "region")).toBe("monitor");
    expect(effectiveScopeRole("house_coordinator", "state")).toBeNull();
    expect(effectiveScopeRole("house_coordinator", "national")).toBeNull();
  });
  it("porta-voz, admin técnico e papel desconhecido: sem escopo", () => {
    expect(effectiveScopeRole("spokesperson", "team")).toBeNull();
    expect(effectiveScopeRole("tech_admin", "national")).toBeNull();
    expect(effectiveScopeRole("x", "region")).toBeNull();
  });
});
