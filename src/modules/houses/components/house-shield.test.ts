import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { HouseWithShield } from "./house-shield";

// A casa com o escudo ao lado do nome (resultado da coordenação: casa sugerida E casa escolhida).
describe("HouseWithShield", () => {
  it("mostra o escudo da casa (alt = nome) ao lado do nome, com tamanho fixo", () => {
    const html = renderToStaticMarkup(createElement(HouseWithShield, { houseId: "casa-a", name: "Casa A", size: 24 }));
    expect(html).toContain('alt="Casa A"');
    expect(html).toContain('data-testid="house-shield"');
    expect(html).toContain("/casas/casa-a-128.webp");
    expect(html).toContain('width="24"');
    expect(html).toContain('height="24"');
    expect(html).toMatch(/<\/picture>\s*Casa A/);
  });

  it("em célula de tabela o escudo conta na largura da coluna (#621)", () => {
    // O `max-width: 100%` base de `img` zera a largura mínima do escudo e o nome invade a coluna seguinte.
    const html = renderToStaticMarkup(createElement(HouseWithShield, { houseId: "casa-a", name: "Casa A", size: 24 }));
    expect(html).toContain("[&amp;_img]:max-w-none");
  });

  it("não aceita id de casa que vira caminho fora de /casas", () => {
    expect(() => renderToStaticMarkup(createElement(HouseWithShield, { houseId: "../x", name: "X" }))).toThrow();
  });
});
