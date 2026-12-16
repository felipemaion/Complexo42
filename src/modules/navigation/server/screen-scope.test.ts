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
const client = (data: { id: string }[] | null, error: unknown = null, maxRows = 1000) =>
  ({
    from: () => ({
      select: () => ({
        order: () => ({
          range: async (from: number, to: number) => ({ data: data && [...data].sort((x, y) => x.id.localeCompare(y.id)).slice(from, Math.min(to + 1, from + maxRows)), error }),
        }),
      }),
    }),
  }) as unknown as HouseClient;

describe("readSubtreeUnitIds", () => {
  it("a unidade e as de baixo, sem a vizinha de nome parecido", async () => {
    expect(await readSubtreeUnitIds(client(units), "sp")).toEqual(new Set(["sp", "abc"]));
  });

  it("lê todas as páginas: o PostgREST corta cada resposta sem avisar", async () => {
    const many = [...units, ...Array.from({ length: 2500 }, (_, n) => ({ id: `t${n}`, path: `br.sp.t${n}` }))];
    for (const maxRows of [1000, 300]) expect((await readSubtreeUnitIds(client(many, null, maxRows), "sp")).size, String(maxRows)).toBe(2502);
  });

  it("falha ou unidade que não veio: conjunto vazio (não mostra o que é de fora)", async () => {
    expect(await readSubtreeUnitIds(client(null, {}), "sp")).toEqual(new Set());
    expect(await readSubtreeUnitIds(client(units), "rj")).toEqual(new Set());
  });
});
