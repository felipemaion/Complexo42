// Papéis na equipe pela casa (#526): a leitura do que o banco devolve (`team_member_roles`) e o que a tela oferece.
import { describe, expect, it } from "vitest";
import { houseNameForRole, managesAbove, parseTeamMemberRoles, teamRolesView, type MemberRole } from "./team-roles";

const A = "5a4b3c2d-1e0f-4a9b-8c7d-6e5f4a3b2c1a";
const B = "5a4b3c2d-1e0f-4a9b-8c7d-6e5f4a3b2c1b";
const C = "5a4b3c2d-1e0f-4a9b-8c7d-6e5f4a3b2c1c";
const houses = [
  { id: "casa-a", name: "Casa A", teamRole: "lead" as const },
  { id: "casa-b", name: "Casa B", teamRole: "spokesperson" as const },
  { id: "casa-c", name: "Casa C", teamRole: "researcher" as const },
];
const role = (teamRole: MemberRole["teamRole"], houseRole: MemberRole["houseRole"], houseFits = true): MemberRole => ({
  teamRole,
  houseRole,
  houseFits,
});

describe("parseTeamMemberRoles", () => {
  it("lê as linhas da função do banco", () => {
    const roles = parseTeamMemberRoles([{ profile_id: A, team_role: "lead", house_fits: false, house_role: "mediator" }]);
    expect(roles?.get(A)).toEqual({ teamRole: "lead", houseFits: false, houseRole: "mediator" });
  });
  it.each([null, "x", [{ profile_id: A, team_role: "chefe", house_fits: true, house_role: null }]])("fora do formato (%j): nulo", (raw) => {
    expect(parseTeamMemberRoles(raw)).toBeNull();
  });
});

describe("houseNameForRole", () => {
  it("o nome da casa que cumpre o papel, da config", () => {
    expect(houseNameForRole("lead", houses)).toBe("Casa A");
    expect(houseNameForRole("spokesperson", houses)).toBe("Casa B");
  });
  it("papel sem casa: nulo", () => {
    expect(houseNameForRole("mediator", houses)).toBeNull();
  });
});

describe("teamRolesView", () => {
  it("coordenador e porta-voz da casa certa; o resto pode ser escolhido só se for da casa", () => {
    const roles = new Map([
      [A, role("lead", "lead")],
      [B, role("spokesperson", "spokesperson")],
      [C, role("militant", "lead")],
    ]);
    const view = teamRolesView(roles);
    expect(view.lead).toEqual({ holder: A, offRule: false, candidates: true });
    expect(view.spokesperson).toEqual({ holder: B, offRule: false, candidates: false }); // ninguém mais da casa do porta-voz
    expect(view.canBeLead(C)).toBe(true);
    expect(view.canBeLead(B)).toBe(false);
    expect(view.canBeSpokesperson(C)).toBe(false);
    expect(view.canBeLead(A)).toBe(false); // já é
  });

  it("cargo de antes da regra: marcado como fora da regra, sem sumir", () => {
    const view = teamRolesView(new Map([[A, role("lead", "mediator", false)]]));
    expect(view.lead).toEqual({ holder: A, offRule: true, candidates: false });
  });

  it("sem ninguém da casa certa: sem candidatos", () => {
    const view = teamRolesView(new Map([[A, role("researcher", "researcher")]]));
    expect(view.lead).toEqual({ holder: null, offRule: false, candidates: false });
    expect(view.spokesperson).toEqual({ holder: null, offRule: false, candidates: false });
  });
});

describe("managesAbove", () => {
  it("manager num nível acima da equipe", () => {
    expect(managesAbove(["br.sp"], "br.sp.abc.eq1")).toBe(true);
    expect(managesAbove(["br"], "br.sp.abc.eq1")).toBe(true);
  });
  it("na própria equipe ou em outro ramo: não", () => {
    expect(managesAbove(["br.sp.abc.eq1"], "br.sp.abc.eq1")).toBe(false);
    expect(managesAbove(["br.mg"], "br.sp.abc.eq1")).toBe(false);
    expect(managesAbove(["br.sp.ab"], "br.sp.abc.eq1")).toBe(false);
  });
});
