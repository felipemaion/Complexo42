import { describe, expect, it } from "vitest";
import { coordinationOverview } from "./overview";

const teams = [
  { id: "a", name: "Alfa", parentName: "ABC" },
  { id: "b", name: "Beta", parentName: null },
];

describe("coordinationOverview", () => {
  it("conta missões abertas, tarefas em aberto e as que esperam a minha aprovação, por equipe", () => {
    const rows = coordinationOverview(
      teams,
      [{ teamId: "b" }, { teamId: "b" }, { teamId: "outra" }],
      [
        { teamId: "b", status: "delivered", assigneeId: "x" },
        { teamId: "b", status: "delivered", assigneeId: "eu" },
        { teamId: "b", status: "todo", assigneeId: null },
        { teamId: "outra", status: "delivered", assigneeId: "x" },
      ],
      "eu",
    );
    expect(rows).toEqual([
      { id: "b", name: "Beta", parentName: null, missions: 2, tasks: 3, toApprove: 1 },
      { id: "a", name: "Alfa", parentName: "ABC", missions: 0, tasks: 0, toApprove: 0 },
    ]);
  });

  it("sem pendência, ordena pelo nome e não repete equipe", () => {
    const rows = coordinationOverview([teams[1]!, teams[0]!, teams[1]!], [], [], "eu");
    expect(rows.map((r) => r.id)).toEqual(["a", "b"]);
  });
});
