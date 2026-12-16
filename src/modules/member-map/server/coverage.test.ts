import { describe, expect, it, vi } from "vitest";
import type { HouseClient } from "@/modules/houses";

vi.mock("server-only", () => ({}));
const { readMapCoverage } = await import("./coverage");
const { readMemberMap } = await import("./member-map");

const client = (path: string | null, error: unknown = null) =>
  ({ from: () => ({ select: () => ({ eq: () => ({ maybeSingle: async () => ({ data: path === null ? null : { path }, error }) }) }) }) }) as unknown as HouseClient;
const UNIT = "11111111-1111-4111-8111-111111111111";

describe("mapa recortado (#661)", () => {
  it("os mapas cobrem o país e o que está em SP", async () => {
    for (const path of ["br", "br.sp", "br.sp.abc"]) expect(await readMapCoverage(client(path), UNIT), path).toBe(true);
    for (const path of ["br.rj", "br.rj.norte", "br.spx"]) expect(await readMapCoverage(client(path), UNIT), path).toBe(false);
  });

  it("sem conseguir ler a unidade, o mapa segue como antes", async () => {
    expect(await readMapCoverage(client(null, {}), UNIT)).toBe(true);
  });

  it("unidade fora do formato não vai ao banco", async () => {
    const rpc = vi.fn();
    const from = () => ({ select: () => ({ eq: () => ({ data: [], error: null }) }) });
    expect(await readMemberMap({ rpc, from } as unknown as HouseClient, "sp", "x")).toEqual({ ok: false, error: "failed" });
    expect(rpc).not.toHaveBeenCalled();
  });
});
