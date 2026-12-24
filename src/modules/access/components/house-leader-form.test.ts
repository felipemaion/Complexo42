// Seletor de território dos líderes de casa (#540, revisão do #597): agrupado por estado só quando há mais de um.
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { HouseLeaderForm } from "./house-leader-form";

const text = {
  emailLabel: "E-mail",
  regionLabel: "Território",
  chooseRegion: "Escolha o território",
  wholeState: "Todo o estado",
  houseLabel: "Casa",
  chooseHouse: "Escolha a casa",
  button: "Nomear",
  done: { named: "Feito", already: "Já era" },
  errors: { invalid: "i", forbidden: "f", rate_limited: "r", failed: "x", outside_territory: "t", other_house: "c", not_confirmed: "n" },
};
const action = async () => ({ status: "idle" as const });
const render = (units: Parameters<typeof HouseLeaderForm>[0]["units"]) =>
  renderToStaticMarkup(createElement(HouseLeaderForm, { action, text, units, houses: [{ id: "casa-a", name: "Casa A" }] }));

describe("HouseLeaderForm", () => {
  it("nacional: a raiz solta e um optgroup por estado, com o próprio estado como 'Todo o estado'", () => {
    const html = render([
      { id: "br", label: "Nacional", group: null, short: null },
      { id: "mg", label: "Minas Gerais", group: "Minas Gerais", short: null },
      { id: "bh", label: "Minas Gerais › Central", group: "Minas Gerais", short: "Central" },
      { id: "sp", label: "São Paulo", group: "São Paulo", short: null },
      { id: "abc", label: "São Paulo › ABC", group: "São Paulo", short: "ABC" },
    ]);
    expect(html).toContain('<option value="br">Nacional</option><optgroup label="Minas Gerais">');
    expect(html).toContain(
      '<optgroup label="Minas Gerais"><option value="mg">Todo o estado</option><option value="bh">Central</option></optgroup>',
    );
    expect(html).toContain('<optgroup label="São Paulo"><option value="sp">Todo o estado</option><option value="abc">ABC</option></optgroup>');
  });

  it("estadual (um estado só): lista simples, com o rótulo inteiro", () => {
    const html = render([
      { id: "sp", label: "São Paulo", group: "São Paulo", short: null },
      { id: "abc", label: "São Paulo › ABC", group: "São Paulo", short: "ABC" },
    ]);
    expect(html).not.toContain("<optgroup");
    expect(html).toContain('<option value="sp">São Paulo</option><option value="abc">São Paulo › ABC</option>');
  });
});
