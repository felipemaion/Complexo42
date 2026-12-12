// O resultado do questionário é só uma sugestão de casa (ADR 0014, "Limites"; issue #395): não entra em avaliação,
// acesso, equipe, bloqueio nem ranking. Só os módulos de casa, o questionário e "Baixar meus dados" (privacy) leem o
// resultado. Estas guardas leem o código-fonte.
import { readdirSync, readFileSync } from "node:fs";
import { join, sep } from "node:path";
import { describe, expect, it } from "vitest";

const sensitive = /questionnaire_results|scores_enc|own_questionnaire_answers_enc|house_member_scores_enc/;
const allowed = ["src/modules/houses/", "src/modules/questionnaire/", "src/modules/privacy/"];

const sources = (readdirSync("src", { recursive: true }) as string[])
  .map((file) => join("src", file).split(sep).join("/"))
  .filter((file) => /\.tsx?$/.test(file) && !/\.test\.tsx?$/.test(file));
const readers = sources.filter((file) => sensitive.test(readFileSync(file, "utf8")));

describe("o resultado do questionário não sai dos módulos de casa", () => {
  it("a guarda enxerga os leitores que existem", () => {
    expect(readers).toContain("src/modules/houses/server/compare.ts");
  });

  it("nenhum outro código lê a tabela, as notas, as respostas ou a média da casa", () => {
    expect(readers.filter((file) => !allowed.some((prefix) => file.startsWith(prefix)))).toEqual([]);
  });
});

// O código de fora também não pode pedir o resultado pelo módulo de casa. Cada leitor tem a lista fechada de quem o importa.
const coordination = "src/app/(conta)/coordenacao/casas/";
const readerImporters: Record<string, string[]> = {
  listResults: [coordination],
  openResult: [coordination],
  listCases: [coordination],
  openCase: [coordination],
  choseOtherHouse: [coordination],
  // Telas da própria pessoa: o cartão da casa, a troca de casa e a medalha do totem.
  readOwnHouseCard: ["src/app/(conta)/inicio/page.tsx"],
  readChangeHouse: ["src/app/(conta)/casa/page.tsx"],
  readMemberTotems: ["src/app/(conta)/inicio/page.tsx", "src/app/(conta)/pessoas/[id]/badge-views.tsx"],
};

const statement = /\b(?:import|export)\s+(?:type\s+)?([\w*\s{},$]+?)\s+from\s+["']([^"']+)["']/g;
const dynamic = /\bimport\(\s*["']([^"']+)["']\s*\)/g;
const isHouses = (specifier: string) => /^(@\/|\.)/.test(specifier) && /(^|\/)houses(\/|$)/.test(specifier);

function forbiddenImports(file: string, source: string): string[] {
  if (allowed.some((prefix) => file.startsWith(prefix))) return [];
  const found: string[] = [];
  for (const [, specifier] of source.matchAll(dynamic)) if (isHouses(specifier!)) found.push(`${file}: import() de ${specifier}`);
  for (const [, clause, specifier] of source.matchAll(statement)) {
    if (!isHouses(specifier!)) continue;
    // `import * as` e `export *` levariam todos os leitores de uma vez.
    if (clause!.includes("*")) found.push(`${file}: * de ${specifier}`);
    for (const word of clause!.replace(/[{}]/g, ",").split(",")) {
      const name = word.trim().replace(/^type\s+/, "").split(/\s+as\s+/)[0]!;
      const who = Object.hasOwn(readerImporters, name) ? readerImporters[name]! : null;
      if (who && !who.some((prefix) => file.startsWith(prefix))) found.push(`${file}: ${name}`);
    }
  }
  return found;
}

describe("os leitores do resultado só são importados por quem está na lista", () => {
  it("a guarda pega importação nomeada, com outro nome, em bloco, por caminho interno e dinâmica", () => {
    const outside = "src/modules/teams/server/x.ts";
    for (const source of [
      'import { listResults } from "@/modules/houses";',
      'import {\n  sessionHouseClient,\n  openResult as abrir,\n} from "@/modules/houses";',
      'export { openCase } from "@/modules/houses/server/coordination-views";',
      'import * as houses from "@/modules/houses";',
      'export * from "../../houses";',
      'const houses = await import("@/modules/houses");',
    ]) {
      expect(forbiddenImports(outside, source), source).not.toEqual([]);
    }
    expect(forbiddenImports(outside, 'import { sessionHouseClient } from "@/modules/houses";')).toEqual([]);
  });

  it("os leitores existem e são exportados pelo módulo de casa", () => {
    const index = readFileSync("src/modules/houses/index.ts", "utf8");
    for (const name of Object.keys(readerImporters)) expect(index, name).toMatch(new RegExp(`\\b${name}\\b`));
  });

  it("nenhum arquivo de fora da lista importa um leitor", () => {
    expect(sources.flatMap((file) => forbiddenImports(file, readFileSync(file, "utf8")))).toEqual([]);
  });
});
