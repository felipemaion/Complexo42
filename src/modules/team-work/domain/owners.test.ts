import { describe, expect, it } from "vitest";
import { missionOwners } from "./owners";

const people = [
  { id: "a", name: "Ana", isMember: true },
  { id: "b", name: "Bia", isMember: false },
];

describe("missionOwners (#684, ADR 0019 §2): membros, e quem coordena pode se escolher", () => {
  it("coordenação fora da equipe: entra como \"eu\", sem precisar estar no histórico", () => {
    expect(missionOwners(people, "c", true, "Eu")).toEqual([{ id: "a", name: "Ana" }, { id: "c", name: "Eu" }]);
    expect(missionOwners([], "c", true, "Eu")).toEqual([{ id: "c", name: "Eu" }]);
    expect(missionOwners(people, "b", true, "Eu")).toEqual([{ id: "a", name: "Ana" }, { id: "b", name: "Eu" }]);
  });
  it("quem é membro não repete; quem não conduz não entra", () => {
    expect(missionOwners(people, "a", true, "Eu")).toEqual([{ id: "a", name: "Ana" }]);
    expect(missionOwners(people, "c", false, "Eu")).toEqual([{ id: "a", name: "Ana" }]);
  });
});
