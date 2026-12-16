import { describe, expect, it, vi } from "vitest";
import type { HouseClient } from "@/modules/houses";

vi.mock("server-only", () => ({}));
const { readPending } = await import("./pending");
const client = (data: unknown, error: unknown = null) => ({ rpc: vi.fn(async () => ({ data, error })) }) as unknown as HouseClient;

describe("readPending", () => {
  it("chama a função do banco e devolve a contagem por fila", async () => {
    const c = client([{ queue: "waitlist", total: 2 }]);
    expect(await readPending(c)).toEqual(new Map([["waitlist", 2]]));
    expect(c.rpc).toHaveBeenCalledWith("coordination_pending", {});
  });

  it("erro, formato inesperado ou fila desconhecida: null", async () => {
    expect(await readPending(client(null, {}))).toBeNull();
    expect(await readPending(client([{ queue: "outra", total: 1 }]))).toBeNull();
  });
});
