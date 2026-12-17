import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { instance } from "@config/instance";
import { HousePresentation } from "./house-presentation";

// Texto ainda não recebido da instância ("[PREENCHER] …") não aparece para o membro (levantamento de UX de 2026-12-16).
const base = instance.houses[0]!;
const video = "https://example.com/video";
const render = (text: string, videoUrls: string[] = []) =>
  renderToStaticMarkup(
    createElement(HousePresentation, {
      house: { ...base, firstSteps: { text, videoUrls } },
      title: "Minha casa",
      firstStepsTitle: "Primeiros passos",
      videosTitle: "Vídeos",
    }),
  );

describe("HousePresentation: primeiros passos", () => {
  it("com o texto ainda por preencher, o bloco não aparece", () => {
    const html = render("[PREENCHER] História e objetivos da casa.");
    expect(html).not.toContain("PREENCHER");
    expect(html).not.toContain("Primeiros passos");
    expect(html).toContain(base.description);
  });

  it("com o texto recebido, o bloco aparece", () => {
    const html = render("Comece conhecendo a sua equipe.");
    expect(html).toContain("Primeiros passos");
    expect(html).toContain("Comece conhecendo a sua equipe.");
  });

  it("com vídeos e sem texto, mostra o título e os vídeos, sem o marcador", () => {
    const html = render("[PREENCHER] História.", [video]);
    expect(html).toContain("Primeiros passos");
    expect(html).toContain(video);
    expect(html).not.toContain("PREENCHER");
  });
});
