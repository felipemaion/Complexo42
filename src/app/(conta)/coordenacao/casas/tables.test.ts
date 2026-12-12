import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

// Cada `<td>` com as suas listas de classes: a string fixa, ou as duas de um `condição ? "a" : "b"`.
function cells(screen: string): string[][][] {
  const page = readFileSync(`src/app/(conta)/coordenacao/casas/${screen}/page.tsx`, "utf8");
  return [...page.matchAll(/<td className=(?:"([^"]*)"|\{([^}]*)\})/g)].map(([, fixed, expression]) =>
    (fixed !== undefined ? [fixed] : [...expression!.matchAll(/[?:]\s*"([^"]*)"/g)].map((match) => match[1]!)).map((list) => list.split(" ")),
  );
}

describe("tabelas das casas (#621)", () => {
  it.each([
    ["delegacoes", 4],
    ["resultados", 5],
    ["analise", 4],
  ])("%s: toda coluna antes das ações tem respiro à direita, como o cabeçalho", (screen, columns) => {
    const row = cells(screen);
    expect(row).toHaveLength(columns);
    for (const variants of row.slice(0, -1)) {
      expect(variants.length).toBeGreaterThan(0);
      for (const classes of variants) expect(classes).toContain("pr-4");
    }
  });
});
