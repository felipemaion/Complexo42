import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { consentTerm } from "@config/consent";
import { ConsentTermView } from "./consent-term-view";

describe("ConsentTermView", () => {
  it("no portão: o título é o h1 da página e a introdução fala do aceite", () => {
    const html = renderToStaticMarkup(createElement(ConsentTermView, { term: consentTerm }));
    expect(html).toContain(`<h1 class="text-3xl font-bold sm:text-4xl">${consentTerm.title}</h1>`);
    expect(html).toContain(consentTerm.intro);
  });

  it("na conta, só leitura: título h2 e a introdução trocada (sem falar da caixa de aceite)", () => {
    const html = renderToStaticMarkup(createElement(ConsentTermView, { term: consentTerm, titleTag: "h2", intro: "Este é o termo que você aceitou." }));
    expect(html).not.toContain("<h1");
    expect(html).toContain("<h2 class=\"text-3xl font-bold sm:text-4xl\">");
    expect(html).toContain("Este é o termo que você aceitou.");
    expect(html).not.toContain(consentTerm.intro);
  });

  it("o resumo do que mudou só aparece para quem já aceitou outra versão, antes do texto completo", () => {
    const first = renderToStaticMarkup(createElement(ConsentTermView, { term: consentTerm }));
    expect(first).not.toContain(consentTerm.changes.title);
    const again = renderToStaticMarkup(createElement(ConsentTermView, { term: consentTerm, showChanges: true }));
    expect(again).toContain(consentTerm.changes.intro);
    expect(again).not.toContain(consentTerm.intro);
    for (const item of consentTerm.changes.items) expect(again).toContain(item);
    expect(again.indexOf(consentTerm.changes.title)).toBeLessThan(again.indexOf(consentTerm.sections[0]!.heading));
    for (const section of consentTerm.sections) expect(again).toContain(section.heading);
  });
});
