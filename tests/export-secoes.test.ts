// `export_own_data` é recriada inteira a cada migration que lhe acrescenta algo. Dois PRs que partem da mesma versão não dão
// conflito no git, e o segundo apaga em silêncio o que o primeiro pôs em "Baixar meus dados" (LGPD, art. 18). Aqui, cada
// versão tem de manter todas as seções e campos da anterior.
import { readdirSync, readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

const DIR = new URL("../supabase/migrations/", import.meta.url);

/** Saíram de propósito: o distrito virou `district_code`; o bloqueio da troca de casa deixou de existir. */
const REMOVED_ON_PURPOSE = new Set(["profile.district", "house_memberships.locked_until"]);

/** "seção" e "seção.campo" do objeto que a função devolve. Seção: chave com 4 espaços de recuo. */
function exportedKeys(sql: string): Set<string> | null {
  const body = /function public\.export_own_data\(\)[^]*?\n\$\$;/.exec(sql)?.[0];
  if (!body) return null;
  const keys = new Set<string>();
  let section = "";
  for (const line of body.split("\n")) {
    const start = /^ {4}'([a-z_]+)', /.exec(line);
    if (start) keys.add((section = start[1]!));
    if (!section) continue;
    for (const [, field] of line.slice(start?.[0].length ?? 0).matchAll(/'([a-z_]+)',(?= |$)/g)) keys.add(`${section}.${field}`);
  }
  return keys;
}

const lost = (before: ReadonlySet<string>, after: ReadonlySet<string>) => [...before].filter((key) => !after.has(key) && !REMOVED_ON_PURPOSE.has(key));

const versions = readdirSync(DIR)
  .filter((file) => file.endsWith(".sql"))
  .sort()
  .flatMap((file) => {
    const sql = readFileSync(new URL(file, DIR), "utf8");
    const keys = exportedKeys(sql);
    if (!keys && /create (or replace )?function public\.export_own_data\(/.test(sql)) throw new Error(`${file}: não foi possível ler export_own_data`);
    return keys ? [{ file, keys }] : [];
  });

describe("export_own_data", () => {
  it("nenhuma migration perde seção ou campo da versão anterior", () => {
    expect(versions.length).toBeGreaterThan(30);
    const losses = versions.slice(1).flatMap((version, i) => lost(versions[i]!.keys, version.keys).map((key) => `${version.file}: ${key}`));
    expect(losses, "refaça a função a partir da última versão da main").toEqual([]);
  });

  it("o arquivo que a pessoa baixa lê todas as seções da versão vigente", () => {
    const reader = readFileSync(new URL("../src/modules/privacy/domain/export.ts", import.meta.url), "utf8");
    const sections = [...versions.at(-1)!.keys].filter((key) => !key.includes("."));
    expect(sections.length).toBeGreaterThan(30);
    expect(sections.filter((section) => !new RegExp(`\\b${section}\\b`).test(reader))).toEqual([]);
  });
});
