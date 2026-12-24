import { describe, expect, it, vi } from "vitest";
import type { HouseClient } from "@/modules/houses";

vi.mock("server-only", () => ({}));
const { readMyTasks } = await import("./my-tasks");

/** Cliente falso que grava os filtros pedidos e devolve uma linha válida. */
function fakeClient() {
  const calls: [string, ...unknown[]][] = [];
  const row = { id: "t1", title: "Levar", status: "todo", assignee_id: "eu", assigned_by: "lider", due_on: "2027-01-05", unit_id: "e1", created_by: "lider", points: 10, mission: { id: "m1", title: "M", due_on: "2027-02-01" },
    items: [{ done_at: null }, { done_at: "2026-12-16T10:00:00+00:00" }, { done_at: null }] };
  const query: Record<string, unknown> = {};
  for (const name of ["select", "eq", "in", "neq", "order"]) query[name] = (...args: unknown[]) => (calls.push([name, ...args]), query);
  query.limit = async (...args: unknown[]) => (calls.push(["limit", ...args]), { data: [row], error: null });
  return { client: { from: () => query } as unknown as HouseClient, calls };
}

describe("readMyTasks", () => {
  it("no Início, filtra as abertas no banco, antes do limite (as aprovadas não ocupam as 200)", async () => {
    const { client, calls } = fakeClient();
    const tasks = await readMyTasks(client, "eu", { openOnly: true });
    expect(calls).toContainEqual(["in", "status", ["todo", "doing"]]);
    expect(calls.some(([name]) => name === "neq")).toBe(false);
    expect(tasks?.[0]).toMatchObject({ id: "t1", teamId: "e1", createdBy: "lider", points: 10, missionId: "m1", missionTitle: "M" });
  });
  it("conta os subitens abertos, para \"Entregar\" pedir confirmação (ADR 0025, T4)", async () => {
    const { client } = fakeClient();
    expect((await readMyTasks(client, "eu"))?.[0]?.openItems).toBe(2);
  });
  it("em Minhas tarefas, só tira as canceladas", async () => {
    const { client, calls } = fakeClient();
    await readMyTasks(client, "eu");
    expect(calls).toContainEqual(["neq", "status", "cancelled"]);
    expect(calls.some(([name]) => name === "in")).toBe(false);
  });
});
