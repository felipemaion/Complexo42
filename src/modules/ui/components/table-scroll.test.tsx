import { readFileSync } from "node:fs";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { TableScroll } from "./table-scroll";

const css = readFileSync("src/app/globals.css", "utf8");
const rule = /\.table-scroll\s*\{([^}]*)\}/.exec(css)?.[1] ?? "";

describe("TableScroll (#595)", () => {
  it("leva a classe do indicador e continua região focável com nome", () => {
    const html = renderToStaticMarkup(<TableScroll label="Papéis ativos">x</TableScroll>);
    const classes = /class="([^"]*)"/.exec(html)?.[1]?.split(" ") ?? [];
    expect(classes).toEqual(expect.arrayContaining(["table-scroll", "max-w-full", "overflow-x-auto", "bg-surface"]));
    expect(html).toContain('role="region"');
    expect(html).toContain('aria-label="Papéis ativos"');
    expect(html).toContain('tabindex="0"');
  });

  it("também quando o nome vem de um título visível", () => {
    const html = renderToStaticMarkup(<TableScroll labelledBy="titulo">x</TableScroll>);
    expect(html).toContain('aria-labelledby="titulo"');
    expect(html).not.toContain("aria-label=");
  });

  it("as duas capas andam com o conteúdo e as duas sombras ficam na caixa: só aparece onde há mais", () => {
    expect(rule).toMatch(/background-attachment:\s*local,\s*local,\s*scroll,\s*scroll;/);
    expect(rule).toMatch(/background-position:\s*left,\s*right,\s*left,\s*right;/);
  });

  it("sem animação, então nada a desligar com prefers-reduced-motion", () => {
    expect(rule).not.toBe("");
    expect(rule).not.toMatch(/animation|transition/);
  });
});
