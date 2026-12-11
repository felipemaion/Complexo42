// Leitor das cores do tema em src/app/globals.css (#540): os testes de contraste leem a cor da fonte
// única, em vez de copiar o hexadecimal, e trocar a paleta lá não deixa teste conferindo cor velha.
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { instance } from "@config/instance";

/** O texto de globals.css. */
export const globalsCss = readFileSync(join(import.meta.dirname, "../../src/app/globals.css"), "utf8");

/** As variáveis do `:root` de globals.css; a marca (--brand-*) é a de config/, que o layout raiz grava no <html>. */
const rootVariables = new Map<string, string>([
  ...[...(globalsCss.match(/:root\s*\{([^}]*)\}/)?.[1] ?? "").matchAll(/(--[a-z-]+):\s*([^;]+);/g)].map((m): [string, string] => [m[1]!, m[2]!.trim()]),
  ["--brand-primary", instance.colors.primary],
  ["--brand-secondary", instance.colors.secondary],
]);

/** A cor #rrggbb de `--c-<name>`, seguindo os `var(…)`. Valor que não é cor fixa nem `var` faz o teste falhar. */
export function themeColor(name: string): string {
  let value = rootVariables.get(`--c-${name}`);
  for (let hops = 0; value?.startsWith("var(") && hops < 5; hops += 1) value = rootVariables.get(value.slice(4, -1));
  if (!value || !/^#[0-9a-f]{6}$/i.test(value)) throw new Error(`--c-${name} não é uma cor #rrggbb em globals.css: ${value}`);
  return value;
}
