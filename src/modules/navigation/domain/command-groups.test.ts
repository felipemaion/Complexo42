// Tela do escopo agrupada por tema (#667, fatia 2 da UX): cada comando num grupo só, na ordem do grupo, e grupo vazio some.
import { describe, expect, it } from "vitest";
import { commandGroupKeys, groupCommands } from "./command-groups";
import { coordinationCommands, screenCommands } from "./coordination-screens";

const all = [...coordinationCommands];

describe("groupCommands", () => {
  it("todo comando cai em exatamente um grupo", () => {
    const grouped = groupCommands(all).flatMap((group) => group.commands);
    expect([...grouped].sort()).toEqual([...all].sort());
    expect(new Set(grouped).size).toBe(grouped.length);
  });

  it("os grupos vêm na ordem fixa: pessoas, equipes, comunicação, administração", () => {
    expect(commandGroupKeys).toEqual(["people", "teams", "communication", "admin"]);
    expect(groupCommands(all).map((group) => group.key)).toEqual(["people", "teams", "communication", "admin"]);
  });

  it("dentro do grupo, a ordem é a do grupo, não a da lista recebida", () => {
    const people = groupCommands(["memberMap", "peopleSearch", "waitlist"]).find((group) => group.key === "people");
    expect(people?.commands).toEqual(["waitlist", "peopleSearch", "memberMap"]);
  });

  it("os confusos ficam juntos: papéis, estados e regiões em Administração; o questionário em Pessoas", () => {
    const groups = Object.fromEntries(groupCommands(all).map((group) => [group.key, group.commands]));
    expect(groups.admin).toEqual(expect.arrayContaining(["roles", "states", "regions"]));
    expect(groups.people).toEqual(expect.arrayContaining(["results", "queue", "delegations"]));
    expect(groups.communication).toEqual(expect.arrayContaining(["news", "activities", "messageReports"]));
    expect(groups.teams).toEqual(expect.arrayContaining(["teams", "missions", "window", "badges"]));
  });

  it("só entram os comandos recebidos, e grupo sem comando some", () => {
    expect(groupCommands([])).toEqual([]);
    const monitor = groupCommands(screenCommands({ kind: "monitoring", hasQuestionnaireDelegation: false }, { questionnaireNational: false }));
    expect(monitor).toEqual([
      { key: "people", commands: ["memberMap"] },
      { key: "teams", commands: ["teams", "missions", "badges"] },
    ]);
    const house = groupCommands(screenCommands({ kind: "house", hasQuestionnaireDelegation: false }, { questionnaireNational: false }));
    expect(house).toEqual([
      { key: "people", commands: ["peopleSearch", "houseMembers"] },
      { key: "communication", commands: ["news", "activities"] },
    ]);
  });
});
