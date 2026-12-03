// #374: mapa literal de chave aberta (`Record<string, …>`) não se lê com `mapa[chave]`, que aceita chave herdada do
// Object. Usa-se `lookupOwn` (src/lib/lookup-own.ts).
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

const sources = readdirSync("src", { recursive: true, encoding: "utf8" })
  .filter((file) => /\.tsx?$/.test(file) && !/\.test\.tsx?$/.test(file))
  .map((file) => join("src", file));

/** Os mapas literais de chave aberta declarados no arquivo, e os `…ByCode` de qualquer origem. */
export function unsafeReads(source: string): string[] {
  const declared = [...source.matchAll(/\bconst\s+(\w+)\s*:\s*(?:Readonly<\s*)?Record<\s*string\s*,[^=]*=\s*\{/g)].map((m) => m[1]!);
  const names = [...new Set([...declared, ...[...source.matchAll(/\b(\w*ByCode)\b/g)].map((m) => m[1]!)])];
  // Índice por literal fixo (`mapa["a"]`) não vem de fora.
  return names.filter((name) => new RegExp(`\\b${name}!?\\s*(?:\\?\\.)?\\[(?!\\s*["'\\d])`).test(source));
}

describe("mapas por código (#374)", () => {
  it("o detector acha a leitura direta e aceita o lookupOwn", () => {
    expect(unsafeReads('const errorByCode: Record<string, E> = { a: "x" };\nreturn errorByCode[code] || "failed";')).toEqual(["errorByCode"]);
    expect(unsafeReads("const labels: Readonly<Record<string, string>> = {};\nlabels?.[key];")).toEqual(["labels"]);
    expect(unsafeReads('const errorByCode: Record<string, E> = {};\nreturn lookupOwn(errorByCode, code);\nerrorByCode["42501"];')).toEqual([]);
  });

  it("nenhum arquivo de src lê esses mapas com `mapa[chave]`", () => {
    expect(sources.length).toBeGreaterThan(100);
    const found = sources.flatMap((file) => unsafeReads(readFileSync(file, "utf8")).map((name) => `${file}: ${name}[…]`));
    expect(found).toEqual([]);
  });
});
