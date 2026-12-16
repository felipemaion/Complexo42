import { describe, expect, it } from "vitest";
import { readAllPages } from "./read-all-pages";

const rows = Array.from({ length: 2300 }, (_, n) => n);
const source = (maxRows: number) => async (from: number, to: number) => ({ data: rows.slice(from, Math.min(to + 1, from + maxRows)), error: null });

describe("readAllPages", () => {
  it("junta todas as páginas, mesmo se o servidor cortar abaixo do pedido", async () => {
    for (const maxRows of [1000, 300]) expect((await readAllPages(source(maxRows)))?.length, String(maxRows)).toBe(2300);
  });

  it("falha ou resposta que não é lista: null, nunca parte", async () => {
    let calls = 0;
    expect(await readAllPages(async () => (calls++ === 0 ? { data: [1], error: null } : { data: null, error: {} }))).toBeNull();
    expect(await readAllPages(async () => ({ data: "x", error: null }))).toBeNull();
  });
});
