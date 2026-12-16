import { describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));
const { listWaitlist } = await import("./access");

describe("listWaitlist recortada (#661)", () => {
  it("manda a unidade do escopo ao banco; sem escopo, não manda o parâmetro", async () => {
    const rpc = vi.fn(async () => ({ data: [], error: null }));
    const client = { rpc } as unknown as Parameters<typeof listWaitlist>[0];
    await listWaitlist(client, { limit: 20, unitId: "11111111-1111-4111-8111-111111111111" });
    expect(rpc).toHaveBeenLastCalledWith("list_waitlist", { p_limit: 20, p_after_created_at: null, p_after_id: null, p_unit: "11111111-1111-4111-8111-111111111111" });
    await listWaitlist(client, { limit: 20 });
    expect(rpc).toHaveBeenLastCalledWith("list_waitlist", { p_limit: 20, p_after_created_at: null, p_after_id: null });
  });
});
