import { describe, expect, it } from "vitest";
import { missionsAcrossTeams } from "./missions-overview";

const teams = [
  { id: "a", name: "Alfa", parentName: "ABC" },
  { id: "b", name: "Beta", parentName: null },
];
const missions = [
  { id: "m1", title: "Feira", teamId: "a", dueOn: "2027-01-10" },
  { id: "m2", title: "Horta", teamId: "b", dueOn: "2027-01-05" },
  { id: "m3", title: "Sarau", teamId: "b", dueOn: "2027-03-01" },
  { id: "x", title: "De fora", teamId: "z", dueOn: "2027-01-01" },
];
const task = (missionId: string, status: "todo" | "delivered", assigneeId: string | null = "outra") => ({ missionId, status, assigneeId });

describe("missionsAcrossTeams", () => {
  it("só das equipes coordenadas; primeiro as com entrega para aprovar, depois por prazo", () => {
    const rows = missionsAcrossTeams(teams, missions, [task("m3", "delivered"), task("m3", "todo"), task("m1", "delivered", "eu")], "eu");
    expect(rows.map((r) => [r.id, r.teamName, r.tasks, r.toApprove])).toEqual([
      ["m3", "Beta", 2, 1],
      ["m2", "Beta", 0, 0],
      ["m1", "Alfa", 1, 0],
    ]);
    expect(rows[2]).toMatchObject({ parentName: "ABC", teamId: "a", dueOn: "2027-01-10", title: "Feira" });
  });
});
