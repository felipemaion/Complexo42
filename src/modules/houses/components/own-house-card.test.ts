import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { instance } from "@config/instance";
import example from "@config/questionnaire.example.json";
import type { HouseByPoles } from "@/modules/questionnaire";
import { OwnHouse } from "./own-house-card";

// A casa da própria pessoa na página dela (#203) e, desde o #303 (ADR 0014, revisão de 28/11), a medalha do
// totem ao lado do brasão: todo membro vê o totem. Aqui só a apresentação; quem lê e decifra é o servidor.
const house = instance.houses[0]!;
const byPoles = example.houseByPoles as unknown as HouseByPoles;
const card = { kind: "house" as const, houseId: house.id, isAccepted: true, chart: null, byPoles };
type Props = { totem?: { code: string; name: string } | null; card?: Parameters<typeof OwnHouse>[0]["card"]; variant?: "home" | "profile" };
const render = (props: Props) =>
  renderToStaticMarkup(createElement(OwnHouse, { variant: props.variant ?? "profile", card: props.card ?? card, houses: instance.houses, text: instance.houseSelection, totem: props.totem }));
const images = (html: string) => [...html.matchAll(/<img[^>]*>/g)].map((m) => m[0]);

describe("OwnHouse no Início: só escudo, nome e link", () => {
  const chart = [{ axis: "house1", score: 40 }] as never;
  const html = () => render({ variant: "home", card: { ...card, chart }, totem: { code: "PR", name: "Nome do Totem" } });

  it("mostra o escudo, o nome e o link para Minha casa", () => {
    expect(images(html())).toHaveLength(1);
    expect(html()).toContain(`/casas/${house.id}`);
    expect(html()).toContain(house.name);
    expect(html()).toContain('href="/casa"');
  });

  it("com a casa só sugerida, o link convida a escolher", () => {
    const suggested = render({ variant: "home", card: { ...card, isAccepted: false } });
    expect(suggested).toContain(`>${instance.houseSelection.chooseHouseLink}</a>`);
    expect(suggested).not.toContain(instance.houseSelection.viewHouseLink);
    expect(html()).toContain(`>${instance.houseSelection.viewHouseLink}</a>`);
  });

  it("sem descrição, gráfico nem medalha", () => {
    expect(html()).not.toContain(house.description);
    expect(html()).not.toContain('data-testid="spider-chart"');
    expect(html()).not.toContain("/totens/");
  });
});

describe("OwnHouse em Minha casa: medalha do totem (#303), sem repetir o brasão", () => {
  it("com totem: a medalha com o nome do totem", () => {
    const out = render({ totem: { code: "PR", name: "Nome do Totem" } });
    expect(images(out)).toHaveLength(1);
    expect(out).toContain('alt="Nome do Totem"');
    // Diz o que é o totem e quem o vê (#806).
    expect(out).toContain(instance.houseSelection.totemHint);
    expect(out).not.toContain(`/casas/${house.id}`);
    expect(out).not.toContain(house.description);
  });

  it("sem totem nem gráfico: nada", () => {
    for (const totem of [undefined, null]) expect(render({ totem })).toBe("");
  });

  it("código sem medalha na lista de assets: nada de imagem quebrada", () => {
    expect(render({ totem: { code: "ZZ", name: "x" }, card: { ...card, chart: [{ key: "house1", label: "D1", poleA: "a", poleB: "b", score: 40 }] } })).not.toContain(instance.houseSelection.totemHint);
    expect(render({ totem: { code: "ZZ", name: "x" } })).not.toContain("/totens/");
  });

  it("o convite (sem casa nem resultado) não mostra medalha mesmo que chegue um totem", () => {
    const out = render({ variant: "home", card: { kind: "invite" }, totem: { code: "PR", name: "Nome do Totem" } });
    expect(out).not.toContain("/totens/");
    expect(out).toContain('data-testid="own-house-invite"');
  });
});
