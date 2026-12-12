import { describe, expect, it } from "vitest";
import { canCreateTeamUnder } from "./team-parents";

// Espelha app.can_create_team_under (ADR 0020 §6), só para não oferecer na tela o que o banco recusa (R15).
const root = { path: "br", parentId: null, stateCode: null };
const state = { path: "br.sp", parentId: "root", stateCode: "SP" };
const region = { path: "br.sp.abc", parentId: "state", stateCode: null };

describe("canCreateTeamUnder", () => {
  it("raiz: só o gestor da própria raiz", () => {
    expect(canCreateTeamUnder(root, [{ role: "manager", path: "br" }])).toBe(true);
    expect(canCreateTeamUnder(root, [{ role: "monitor", path: "br" }])).toBe(false);
    expect(canCreateTeamUnder(root, [{ role: "manager", path: "br.sp" }])).toBe(false);
  });

  it("estado: só gestor do estado ou acima; monitor do estado não", () => {
    expect(canCreateTeamUnder(state, [{ role: "manager", path: "br.sp" }])).toBe(true);
    expect(canCreateTeamUnder(state, [{ role: "manager", path: "br" }])).toBe(true);
    expect(canCreateTeamUnder(state, [{ role: "monitor", path: "br.sp" }])).toBe(false);
    expect(canCreateTeamUnder(state, [{ role: "manager", path: "br.sp.abc" }])).toBe(false);
  });

  it("região: quem a coordena (monitor ou gestor nela ou acima)", () => {
    expect(canCreateTeamUnder(region, [{ role: "monitor", path: "br.sp" }])).toBe(true);
    expect(canCreateTeamUnder(region, [{ role: "manager", path: "br.sp.abc" }])).toBe(true);
    expect(canCreateTeamUnder(region, [{ role: "manager", path: "br.sp.abcd" }])).toBe(false);
    expect(canCreateTeamUnder(region, [])).toBe(false);
  });
});
