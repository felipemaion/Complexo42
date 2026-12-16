import { describe, expect, it, vi } from "vitest";
import type { HouseClient } from "@/modules/houses";

vi.mock("server-only", () => ({}));
const { readSubtreeUnitIds } = await import("./screen-scope");

const units = [
  { id: "br", path: "br" },
  { id: "sp", path: "br.sp" },
  { id: "abc", path: "br.sp.abc" },
  { id: "spx", path: "br.spx" },
];
const client = (data: unknown, error: unknown = null) => ({ from: () => ({ select: async () => ({ data, error }) }) }) as unknown as HouseClient;

describe("readSubtreeUnitIds", () => {
  it("a unidade e as de baixo, sem a vizinha de nome parecido", async () => {
    expect(await readSubtreeUnitIds(client(units), "sp")).toEqual(new Set(["sp", "abc"]));
  });

  it("falha ou unidade que não veio: conjunto vazio (não mostra o que é de fora)", async () => {
    expect(await readSubtreeUnitIds(client(null, {}), "sp")).toEqual(new Set());
    expect(await readSubtreeUnitIds(client(units), "rj")).toEqual(new Set());
  });
});
