// Guard e `loading.tsx` (#623, #636): com um `loading.tsx` no segmento ou acima, a resposta começa a sair (200) antes de
// a página rodar, e o `notFound()` da página não vira 404. Toda página que chama `notFound()` ou o guard de tela
// debaixo de um `loading.tsx` precisa ter o guard num `layout.tsx` no segmento desse `loading.tsx` ou acima dele: um
// layout abaixo dele já roda dentro do Suspense e também sai como 200.
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, relative } from "node:path";
import { describe, expect, it } from "vitest";

const APP = join(process.cwd(), "src/app");
const GUARD = /\bnotFound\(|\brequireCoordinationScreen\(/;

function pages(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const path = join(dir, entry.name);
    if (entry.isDirectory()) return pages(path);
    return entry.name === "page.tsx" ? [path] : [];
  });
}

/** Os segmentos da página até `src/app`, do mais perto ao mais longe. */
function segments(page: string, root = APP): string[] {
  const chain: string[] = [];
  for (let dir = dirname(page); inside(dir, root); dir = dirname(dir)) chain.push(dir);
  return chain;
}

const inside = (dir: string, root: string) => dir === root || dir.startsWith(`${root}/`);
const hasGuard = (file: string) => existsSync(file) && GUARD.test(readFileSync(file, "utf8"));

/** As páginas com guard debaixo de um `loading.tsx` sem o guard num layout no segmento dele ou acima. */
export function guardsAfterLoading(root = APP): string[] {
  return pages(root).flatMap((page) => {
    if (!GUARD.test(readFileSync(page, "utf8"))) return [];
    const chain = segments(page, root);
    const boundary = chain.findIndex((dir) => existsSync(join(dir, "loading.tsx")));
    if (boundary === -1) return [];
    const guarded = chain.slice(boundary).some((dir) => hasGuard(join(dir, "layout.tsx")));
    return guarded ? [] : [relative(process.cwd(), page)];
  });
}

describe("guard e loading.tsx", () => {
  it("toda página com notFound() ou guard de tela debaixo de um loading.tsx tem o guard num layout no segmento dele ou acima (senão responde 200)", () => {
    expect(guardsAfterLoading()).toEqual([]);
  });

  it("aponta a página com notFound() debaixo de um loading.tsx; só o layout no segmento do loading.tsx ou acima protege", () => {
    const root = mkdtempSync(join(tmpdir(), "loading-guard-"));
    mkdirSync(join(root, "a/b"), { recursive: true });
    writeFileSync(join(root, "a/loading.tsx"), "export default function L() { return null; }");
    writeFileSync(join(root, "a/b/page.tsx"), "notFound();");
    expect(guardsAfterLoading(root)).toHaveLength(1);
    writeFileSync(join(root, "a/b/layout.tsx"), "notFound();");
    expect(guardsAfterLoading(root)).toHaveLength(1);
    writeFileSync(join(root, "a/layout.tsx"), "notFound();");
    expect(guardsAfterLoading(root)).toEqual([]);
  });

  it("acha as telas que já precisaram disso (o teste não passa por não achar nada)", () => {
    const guarded = pages(APP).filter((page) => GUARD.test(readFileSync(page, "utf8")) && segments(page).some((dir) => existsSync(join(dir, "loading.tsx"))));
    expect(guarded.map((page) => relative(APP, page))).toContain("(conta)/coordenacao/ciclos/page.tsx");
    expect(existsSync(join(APP, "(conta)/tarefas/troca-de-equipe/layout.tsx"))).toBe(true);
  });
});
