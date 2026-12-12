import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

const page = readFileSync("src/app/(conta)/coordenacao/casas/delegacoes/page.tsx", "utf8");
const cells = [...page.matchAll(/<td className="([^"]*)"/g)].map((match) => match[1]!.split(" "));

describe("tabela de delegações (#621)", () => {
  it("toda coluna antes das ações tem respiro à direita, como o cabeçalho", () => {
    expect(cells).toHaveLength(4);
    for (const classes of cells.slice(0, -1)) expect(classes).toContain("pr-4");
  });
});
