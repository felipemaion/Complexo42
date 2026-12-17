import { describe, expect, it, vi } from "vitest";
import type { ProfileDbClient } from "../types";

vi.mock("server-only", () => ({}));
vi.mock("@/server/log", () => ({ log: { info: () => {}, warn: () => {}, error: () => {} } }));
const { countPendingContactRequests } = await import("./contact-requests");

const ME = "11111111-1111-4111-8111-111111111111";

function client(result: { count: number | null; error: unknown }) {
  const calls: unknown[][] = [];
  const query = {
    select: (...a: unknown[]) => (calls.push(["select", ...a]), query),
    eq: (...a: unknown[]) => (calls.push(["eq", ...a]), query),
    gt: (...a: unknown[]) => (calls.push(["gt", ...a]), Promise.resolve(result)),
  };
  return { calls, db: { from: () => query } as unknown as ProfileDbClient };
}

describe("countPendingContactRequests (#591)", () => {
  it("conta só os meus, pendentes e no prazo, sem trazer linha", async () => {
    const { calls, db } = client({ count: 2, error: null });
    expect(await countPendingContactRequests(db, ME, new Date("2026-12-16T12:00:00Z"))).toBe(2);
    expect(calls).toEqual([
      ["select", "id", { count: "exact", head: true }],
      ["eq", "owner_id", ME],
      ["eq", "status", "pending"],
      ["gt", "created_at", "2026-12-09T12:00:00.000Z"],
    ]);
  });
  it("falha na leitura: sem contador", async () => expect(await countPendingContactRequests(client({ count: null, error: { code: "XX000" } }).db, ME, new Date())).toBe(0));
});
