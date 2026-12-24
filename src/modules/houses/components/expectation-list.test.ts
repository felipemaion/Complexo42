// @vitest-environment jsdom
import { cleanup, fireEvent, render as screenRender, screen } from "@testing-library/react";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, describe, expect, it } from "vitest";
import { instance } from "@config/instance";
import { ExpectationList } from "./expectation-list";

// "O que se espera nesta casa" (#802): cada linha diz de onde vem a intensidade, e só as mais fortes ficam à vista.
const text = instance.houseSelection;
const items = (count: number) => Array.from({ length: count }, (_, index) => ({ text: `Frase ${index + 1}.`, answer: index === 0 ? -5 : -1 }));
const render = (count: number, basis: "answers" | "profile" = "answers") =>
  renderToStaticMarkup(createElement(ExpectationList, { items: items(count), basis, text }));

describe("ExpectationList", () => {
  afterEach(cleanup);

  it("diz que a intensidade é a resposta da pessoa", () => {
    const html = render(1);
    expect(html).toContain(text.compare.expectIntro);
    expect(html).toContain(text.compare.answerLine.replaceAll("{intensity}", text.scaleIntensities[0]!));
  });

  it("a linha diz que a pessoa ficou do outro lado: não se lê como concordância com a frase da casa", () => {
    expect(text.compare.answerLine).toContain("outro lado");
    expect(text.compare.profileLine).toContain("outro lado");
  });

  it("sem respostas guardadas, fala do perfil e nunca de uma resposta", () => {
    const html = render(1, "profile");
    expect(html).toContain(text.compare.expectIntroProfile);
    expect(html).toContain(text.compare.profileLine.replaceAll("{intensity}", text.scaleIntensities[0]!));
    expect(html).not.toContain("Sua resposta");
    expect(html).not.toContain(text.compare.expectIntro);
  });

  it("lista longa: as três primeiras à vista; o botão mostra o resto, continua no lugar e volta a recolher", () => {
    screenRender(createElement(ExpectationList, { items: items(12), basis: "answers", text }));
    const more = text.compare.expectMore.replaceAll("{count}", "9");
    expect(screen.getAllByTestId("expectation")).toHaveLength(3);
    const button = screen.getByRole("button", { name: more });
    expect(button.getAttribute("aria-expanded")).toBe("false");
    fireEvent.click(button);
    expect(screen.getAllByTestId("expectation")).toHaveLength(12);
    // O mesmo botão, para quem usa teclado não perder o foco.
    expect(screen.getByRole("button", { name: text.compare.expectLess })).toBe(button);
    expect(button.getAttribute("aria-expanded")).toBe("true");
    fireEvent.click(button);
    expect(screen.getAllByTestId("expectation")).toHaveLength(3);
  });

  it("não esconde uma linha só: com quatro, mostra todas", () => {
    expect(render(4)).not.toContain("<button");
    expect(render(5)).toContain(text.compare.expectMore.replaceAll("{count}", "2"));
  });

  it("com respostas e nada do outro lado, diz isso", () => {
    expect(render(0)).toContain(text.compare.expectNone);
  });

  it("sem respostas guardadas nem frase por eixo, não aparece: não afirma que nada contradiz (ADR 0014)", () => {
    expect(render(0, "profile")).toBe("");
  });
});
