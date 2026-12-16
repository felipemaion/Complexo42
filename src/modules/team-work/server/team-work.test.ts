import { describe, expect, it, vi } from "vitest";
import type { HouseClient } from "@/modules/houses";

vi.mock("server-only", () => ({}));
const { runWorkCall } = await import("./team-work");
const client = (error: unknown) => ({ rpc: vi.fn(async () => ({ data: null, error })) }) as unknown as HouseClient;
const call = { rpc: "start_team_task", args: { p_task: "x" } };

describe("runWorkCall", () => {
  it("sem erro do banco: ok", async () => expect(await runWorkCall(client(null), call)).toEqual({ ok: true }));
  it("devolve o id do que o banco criou (#666)", async () => {
    const created = { rpc: vi.fn(async () => ({ data: "novo-id", error: null })) } as unknown as HouseClient;
    expect(await runWorkCall(created, call)).toEqual({ ok: true, id: "novo-id" });
  });
  it("traduz só o código: negado, inválido e o resto", async () => {
    expect(await runWorkCall(client({ code: "42501", message: "segredo" }), call)).toEqual({ ok: false, error: "forbidden" });
    expect(await runWorkCall(client({ code: "22023" }), call)).toEqual({ ok: false, error: "invalid" });
    expect(await runWorkCall(client({ code: "XX000" }), call)).toEqual({ ok: false, error: "failed" });
  });
});
