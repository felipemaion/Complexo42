// #374: mapa literal de chave aberta (`Record<string, …>`) não se lê com `mapa[chave]`, que aceita chave herdada do
// Object; nem se testa a chave com `chave in mapa`, pelo mesmo motivo. Usa-se `lookupOwn` (src/lib/lookup-own.ts).
//
// O que este teste NÃO cobre na leitura `mapa[chave]`: mapas montados com `Object.fromEntries`, mapas de tipo inferido
// (sem a anotação `Record<string, …>`), os `as const` e os recebidos por parâmetro ou propriedade. Nesses, a revisão é
// quem confere. O `in` é procurado em qualquer objeto.
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import ts from "typescript";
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

/** Os `chave in objeto` com chave que não é um texto fixo. Pela árvore do TypeScript: texto, comentário e tipo não contam. */
export function dynamicIns(source: string): string[] {
  const file = ts.createSourceFile("x.tsx", source, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
  const found: string[] = [];
  const visit = (node: ts.Node): void => {
    if (ts.isBinaryExpression(node) && node.operatorToken.kind === ts.SyntaxKind.InKeyword && !ts.isStringLiteralLike(node.left)) found.push(node.getText(file));
    ts.forEachChild(node, visit);
  };
  visit(file);
  return found;
}

describe("mapas por código (#374)", () => {
  it("o detector acha o `in` com chave dinâmica e ignora chave fixa, `for…in`, tipo e texto", () => {
    expect(dynamicIns("const n = (key: string) => (key in deps.axes ? 1 : 2);")).toEqual(["key in deps.axes"]);
    expect(dynamicIns('if ("code" in error) {}\nfor (const k in o) {}\ntype M = { [K in Keys]: 1 };\n// a in b\nconst t = "x in y";')).toEqual([]);
  });

  it("nenhum arquivo de src usa `chave in objeto` com chave dinâmica", () => {
    expect(sources.flatMap((file) => dynamicIns(readFileSync(file, "utf8")).map((expr) => `${file}: ${expr}`))).toEqual([]);
  });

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
