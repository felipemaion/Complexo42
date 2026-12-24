import { describe, expect, it } from "vitest";
import { missionCards } from "./mission-cards";

const teams = new Map([["a", "Equipe A"]]);
const missions = [
  { id: "m2", title: "Rifa", teamId: "a", dueOn: "2027-01-20" },
  { id: "m1", title: "Feira", teamId: "a", dueOn: "2027-01-10" },
  { id: "m3", title: "De outra equipe", teamId: "b", dueOn: "2027-01-05" },
];

describe("missionCards", () => {
  it("só as missões das equipes da pessoa, por prazo, com o andamento de cada uma", () => {
    const tasks = [
      { missionId: "m1", status: "approved", dueOn: "2027-01-01" },
      { missionId: "m1", status: "todo", dueOn: "2027-01-04" },
      { missionId: "m1", status: "delivered", dueOn: "2027-01-04" },
      { missionId: "m1", status: "doing", dueOn: "2027-01-05" },
      { missionId: "m3", status: "todo", dueOn: "2027-01-01" },
    ] as const;
    expect(missionCards(missions, tasks, teams, "2027-01-05")).toEqual([
      { id: "m1", title: "Feira", teamId: "a", teamName: "Equipe A", dueOn: "2027-01-10", summary: { total: 4, approved: 1, overdue: 1, waiting: 0, unassigned: 0 } },
      { id: "m2", title: "Rifa", teamId: "a", teamName: "Equipe A", dueOn: "2027-01-20", summary: { total: 0, approved: 0, overdue: 0, waiting: 0, unassigned: 0 } },
    ]);
  });

  it("sem a leitura das tarefas, a missão aparece sem andamento, e não com zero", () => {
    expect(missionCards(missions, null, teams, "2027-01-05").map((card) => card.summary)).toEqual([null, null]);
  });
});
