import { describe, expect, it } from "vitest";
import { missionOwners, ownerName } from "./owners";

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

describe("ownerName (#690): o nome no cartão da missão", () => {
  const labels = { noOne: "Sem responsável", unnamed: "Nome indisponível", you: "Você (coordenação)", coordination: "Coordenação" };
  it("quem coordena sem ser membro se reconhece", () => expect(ownerName(people, "b", "b", labels)).toBe("Você (coordenação)"));
  it("fora da lista da equipe: coordenação, nunca \"nome indisponível\"", () => {
    expect(ownerName(people, "c", "a", labels)).toBe("Coordenação");
    expect(ownerName(people, "c", "c", labels)).toBe("Você (coordenação)");
  });
  it("na lista: o nome; sem nome que decifre, o aviso; sem responsável", () => {
    expect(ownerName(people, "b", "a", labels)).toBe("Bia");
    expect(ownerName(people, "a", "a", labels)).toBe("Ana");
    expect(ownerName([{ id: "a", name: null, isMember: true }], "a", "z", labels)).toBe("Nome indisponível");
    expect(ownerName(people, null, "a", labels)).toBe("Sem responsável");
  });
});
