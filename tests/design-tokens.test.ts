import { readdirSync, readFileSync } from "node:fs";
import { join, relative } from "node:path";
import { describe, expect, it } from "vitest";
import { instance } from "@config/instance";
import { globalsCss, themeColor } from "./lib/theme-colors";

// Cores e fontes só pelos tokens de src/app/globals.css (#324): trocar a paleta ou a fonte é mexer num
// arquivo. Este teste barra, nos componentes (.tsx), a paleta crua do Tailwind (bg-red-700, text-white…),
// cor fixa (#1f4e79, bg-[#…], var(--color-…)) e fonte fixa (fontFamily, font-[…]).

const root = join(import.meta.dirname, "..");

const hardcodedStyle = new RegExp(
  [
    String.raw`\b(?:bg|text|border|ring|outline|fill|stroke|divide|accent|decoration|from|to|via|shadow|placeholder|caret)-(?:white|black|neutral|gray|slate|zinc|stone|red|orange|amber|yellow|lime|green|emerald|teal|cyan|sky|blue|indigo|violet|purple|fuchsia|pink|rose)\b`,
    String.raw`-\[#`,
    String.raw`var\(--color-`,
    String.raw`#[0-9a-fA-F]{6}\b`,
    String.raw`fontFamily`,
    String.raw`font-\[`,
  ].join("|"),
);

/** Classe de peso do Tailwind: ao lado de `font-display`, ganharia do 800 de globals.css. */
const weightClass = /\bfont-(?:thin|light|normal|medium|semibold|bold|extrabold|black)\b/;

/**
 * O texto de cada lista de classes: `className="…"`, a expressão inteira de `className={…}` (template, condição,
 * chamada) e os argumentos de `cn(…)`/`clsx(…)` fora do JSX. Lê até fechar as chaves ou parênteses, então uma
 * aspa no meio (`${x ? "font-bold" : ""}`) não corta a leitura.
 */
function classExpressions(source: string): string[] {
  const found: string[] = [];
  const closing: Record<string, string> = { "{": "}", "(": ")" };
  for (const match of source.matchAll(/className="([^"]*)"|className=\{|\b(?:cn|clsx)\(/g)) {
    if (match[1] !== undefined) {
      found.push(match[1]);
      continue;
    }
    const open = match[0].at(-1)!;
    let depth = 0;
    let end = match.index + match[0].length - 1;
    for (; end < source.length; end++) {
      if (source[end] === open) depth++;
      else if (source[end] === closing[open] && --depth === 0) break;
    }
    found.push(source.slice(match.index + match[0].length, end));
  }
  return found;
}

function mixesDisplayWeight(source: string): boolean {
  return classExpressions(source).some((classes) => /\bfont-display\b/.test(classes) && weightClass.test(classes));
}

function componentFiles(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const path = join(dir, entry.name);
    if (entry.isDirectory()) return componentFiles(path);
    return entry.name.endsWith(".tsx") ? [relative(root, path)] : [];
  });
}

const filesWithHardcodedStyle = componentFiles(join(root, "src"))
  .filter((file) => hardcodedStyle.test(readFileSync(join(root, file), "utf8")))
  .sort();

/** Razão de contraste WCAG entre duas cores #rrggbb. */
function contrastRatio(a: string, b: string): number {
  const channel = (hex: string, at: number) => {
    const c = parseInt(hex.slice(at, at + 2), 16) / 255;
    return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
  };
  const luminance = (hex: string) => 0.2126 * channel(hex, 1) + 0.7152 * channel(hex, 3) + 0.0722 * channel(hex, 5);
  const light = Math.max(luminance(a), luminance(b));
  const dark = Math.min(luminance(a), luminance(b));
  return (light + 0.05) / (dark + 0.05);
}

const css = globalsCss;

describe("tokens visuais (#324)", () => {
  it("os pares de cor do tema passam no WCAG 2.2 AA: texto 4,5:1, borda de campo e foco 3:1", () => {
    // Lê as cores de globals.css; trocar uma cor lá, ou a cor da marca em config/, não pode quebrar o contraste.
    const backgrounds = ["canvas", "surface", "soft"].map(themeColor);
    const pairs: [name: string, foreground: string, background: string, minimum: number][] = [
      ...["ink", "ink-muted", "link", "primary-ink", "secondary-ink"].flatMap((name) =>
        backgrounds.map((background): [string, string, string, number] => [name, themeColor(name), background, 4.5]),
      ),
      ["on-primary sobre primary", themeColor("on-primary"), themeColor("primary"), 4.5],
      ["on-primary sobre a secundária", themeColor("on-primary"), instance.colors.secondary, 4.5],
      ...["danger", "success", "warning"].flatMap((state) =>
        [`${state}-soft`, "canvas", "surface"].map((background): [string, string, string, number] => [state, themeColor(state), themeColor(background), 4.5]),
      ),
      ...["field", "focus"].flatMap((name) => backgrounds.map((background): [string, string, string, number] => [name, themeColor(name), background, 3])),
    ];
    for (const [name, foreground, background, minimum] of pairs) {
      expect(contrastRatio(foreground, background), `${name} (${foreground}) sobre ${background}`).toBeGreaterThanOrEqual(minimum);
    }
  });

  it("o tema Cinema é escuro e não segue o tema claro do aparelho", () => {
    expect(css).toMatch(/color-scheme:\s*dark;/);
    expect(css).not.toMatch(/prefers-color-scheme/);
  });

  it("as fontes vêm do repositório, cada uma com a licença OFL: o build não depende do Google Fonts", () => {
    const layout = readFileSync(join(root, "src/app/layout.tsx"), "utf8");
    expect(layout).not.toMatch(/next\/font\/google/);
    const fonts = readdirSync(join(root, "src/app/fonts"));
    for (const [file, license] of [["atkinson-corpo.woff2", "OFL-Atkinson.txt"], ["archivo-titulos.woff2", "OFL-Archivo.txt"]]) {
      expect(layout, file).toContain(`./fonts/${file}`);
      expect(fonts, license).toContain(license);
      expect(readFileSync(join(root, "src/app/fonts", license!), "utf8"), license).toMatch(/SIL Open Font License, Version 1\.1/);
    }
  });

  it("o título em Archivo (font-display) não leva outra classe de peso, que ganharia do 800 de globals.css", () => {
    const offenders = componentFiles(join(root, "src")).filter((file) => mixesDisplayWeight(readFileSync(join(root, file), "utf8")));
    expect(offenders).toEqual([]);
  });

  it("a varredura de peso lê a expressão inteira: string, template com condição, cn() e clsx() (revisão do #550, S4)", () => {
    for (const bad of [
      'className="font-display text-2xl font-bold"',
      "className={`font-bold ${size} font-display`}",
      'className={`font-display ${isBig ? "font-bold" : ""}`}',
      'className={cn("font-display", isBig && "font-semibold")}',
      'const title = clsx("font-medium", { "font-display": isTitle });',
    ]) {
      expect(mixesDisplayWeight(bad), bad).toBe(true);
    }
    for (const ok of ['className="font-display text-2xl"', 'className={`font-display ${size}`} />\n<p className="font-bold">x</p>']) {
      expect(mixesDisplayWeight(ok), ok).toBe(false);
    }
  });

  it("toda variável var(--color-…) usada no código existe em globals.css", () => {
    // O alias de um nome antigo some e a cor fica vazia sem erro nenhum (revisão do #328: polo B do questionário).
    const used = new Set(
      componentFiles(join(root, "src")).flatMap((file) => [...readFileSync(join(root, file), "utf8").matchAll(/var\((--color-[a-z-]+)\)/g)].map((m) => m[1])),
    );
    expect([...used].filter((name) => !css.includes(`${name}:`))).toEqual([]);
  });

  it("nenhum componente usa cor ou fonte fixa", () => {
    expect(filesWithHardcodedStyle).toEqual([]);
  });

  it("o padrão pega cor e fonte fixas e deixa passar os tokens", () => {
    for (const bad of ["bg-red-700", "text-white", "border-neutral-400", "bg-[#1f4e79]", "bg-[var(--color-primary)]", "fontFamily: 'x'", "font-[Inter]"]) {
      expect(hardcodedStyle.test(bad), bad).toBe(true);
    }
    for (const ok of ["bg-primary", "text-on-primary", "border-field", "text-ink-muted", "bg-danger-soft", "border-current", "font-display"]) {
      expect(hardcodedStyle.test(ok), ok).toBe(false);
    }
  });
});
