import { readdirSync, readFileSync } from "node:fs";
import { join, relative } from "node:path";
import { describe, expect, it } from "vitest";
import { instance } from "@config/instance";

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

describe("tokens visuais (#324)", () => {
  it("as cores da instância contrastam com o texto escuro dos botões e com o fundo do tema Cinema (4,5:1)", () => {
    // Tema escuro só (Cinema, #540): --c-on-primary, --c-canvas e --c-surface de src/app/globals.css. Trocar a cor
    // em config/ não pode quebrar o contraste dos botões, dos links e do foco.
    const onPrimary = "#0b0d12";
    const backgrounds = ["#0b0d12", "#12151c", "#1d222d"];
    for (const color of [instance.colors.primary, instance.colors.secondary]) {
      expect(contrastRatio(color, onPrimary), color).toBeGreaterThanOrEqual(4.5);
      for (const background of backgrounds) expect(contrastRatio(color, background), `${color} sobre ${background}`).toBeGreaterThanOrEqual(4.5);
    }
  });

  it("o tema Cinema é escuro e não segue o tema claro do aparelho", () => {
    const css = readFileSync(join(root, "src/app/globals.css"), "utf8");
    expect(css).toMatch(/color-scheme:\s*dark;/);
    expect(css).not.toMatch(/prefers-color-scheme/);
  });

  it("toda variável var(--color-…) usada no código existe em globals.css", () => {
    // O alias de um nome antigo some e a cor fica vazia sem erro nenhum (revisão do #328: polo B do questionário).
    const css = readFileSync(join(root, "src/app/globals.css"), "utf8");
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
