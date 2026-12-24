// Os specs que criam missões as fecham no fim (#678): no banco local, que não é recriado a cada rodada, elas se
// acumulavam até passar das 100 que "Missões abertas" mostra, e o spec de tarefas falhava.
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { closeMissions } from "../e2e/close-missions";

type Row = { id: string; created_by: string; status: string };
type Task = { mission_id: string; status: string };

/** Um PostgREST de mentira: entende os filtros `in.(…)` e `eq.` que o helper usa. */
function fakeAdmin(missions: Row[], tasks: Task[], refuse?: string) {
  return async (path: string, init: RequestInit = {}): Promise<Response> => {
    const url = new URL(path, "http://banco.invalid");
    const table = url.pathname.split("/").pop();
    const rows: Record<string, unknown>[] = table === "team_missions" ? missions : tasks;
    const hit = rows.filter((row) =>
      [...url.searchParams].every(([key, value]) => {
        if (key === "select") return true;
        const list = /^in\.\((.*)\)$/.exec(value);
        return list ? list[1]!.split(",").includes(String(row[key])) : value === `eq.${String(row[key])}`;
      }),
    );
    if (init.method !== "PATCH") return Response.json(hit);
    if (table === refuse) return new Response(null, { status: 403 });
    for (const row of hit) Object.assign(row, JSON.parse(String(init.body)));
    return new Response(null, { status: 204 });
  };
}

const data = () => ({
  missions: [
    { id: "m1", created_by: "ana", status: "open" },
    { id: "m2", created_by: "ana", status: "completed" },
    { id: "m3", created_by: "outra", status: "open" },
  ],
  tasks: [
    { mission_id: "m1", status: "delivered" },
    { mission_id: "m1", status: "approved" },
    { mission_id: "m3", status: "todo" },
  ],
});

describe("closeMissions", () => {
  it("cancela as missões abertas de quem o spec criou, com as tarefas em aberto; o resto fica como está", async () => {
    const { missions, tasks } = data();
    await closeMissions(fakeAdmin(missions, tasks), ["ana"]);
    expect(missions.map((m) => m.status)).toEqual(["cancelled", "completed", "open"]);
    expect(tasks.map((t) => t.status)).toEqual(["cancelled", "approved", "todo"]);
  });

  it("sem ninguém criado, não chama o banco", async () => {
    await closeMissions(() => Promise.reject(new Error("não devia chamar")), []);
  });

  it.each(["team_tasks", "team_missions"])("a recusa do banco em %s derruba o spec, não passa em silêncio", async (table) => {
    const { missions, tasks } = data();
    await expect(closeMissions(fakeAdmin(missions, tasks, table), ["ana"])).rejects.toThrow();
  });
});

it.each(["team-work-live", "piloto-live"])("%s fecha as missões no fim, com todas as pessoas que criou", (name) => {
  const spec = readFileSync(new URL(`../e2e/${name}.spec.ts`, import.meta.url), "utf8");
  expect(spec).toContain("test.afterAll(() => closeMissions(admin, createdPeople));");
  expect(spec).toContain("createdPeople.push(user.id);");
});
