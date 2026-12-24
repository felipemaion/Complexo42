// @vitest-environment jsdom
import { createElement } from "react";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { instance } from "@config/instance";
import type { Answer } from "../domain/score";
import { IntensityScale } from "./intensity-scale";

// #798: a escala se explica antes da primeira escolha.
const text = instance.houseSelection;
const mount = (value?: Answer) =>
  render(createElement(IntensityScale, { legend: text.scaleLegend, hint: text.scaleHint, intensities: text.scaleIntensities, poleA: "ler;", poleB: "correr;", value, onChange: vi.fn() }));

describe("IntensityScale: legenda antes da primeira escolha (#798)", () => {
  afterEach(cleanup);

  it("sem resposta, diz o que o tamanho do círculo quer dizer e nomeia as pontas e o meio", () => {
    mount();
    expect(screen.getByTestId("scale-hint").textContent).toBe(text.scaleHint);
    expect(screen.getByTestId("scale-ends").textContent).toBe(`${text.scaleIntensities[0]}${text.scaleIntensities[2]}${text.scaleIntensities[5]}`);
  });

  it("com resposta (ou foco num círculo), a dica dá lugar à frase; a legenda fica", () => {
    mount(-5);
    expect(screen.queryByTestId("scale-hint")).toBeNull();
    expect(screen.getByTestId("scale-reading").textContent).toBe("Totalmente: ler.");
    expect(screen.getByTestId("scale-ends")).toBeTruthy();
    cleanup();
    mount();
    fireEvent.focus(screen.getByTestId("scale-1"));
    expect(screen.getByTestId("scale-reading").textContent).toBe("Um pouco mais: correr.");
  });

  it("para o leitor de tela: a pergunta do grupo não cita \"a\" e \"b\", que não aparecem na tela, e a dica descreve o grupo", () => {
    mount();
    const group = screen.getByRole("radiogroup", { name: text.scaleLegend });
    expect(text.scaleLegend).not.toMatch(/\bcom [ab]\b/);
    expect(document.getElementById(group.getAttribute("aria-describedby")!)?.textContent).toBe(text.scaleHint);
  });
});
