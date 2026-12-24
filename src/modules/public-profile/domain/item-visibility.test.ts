import { describe, expect, it } from "vitest";
import { itemVisibilityFromRows, parseItemVisibilityForm, parseItemVisibilityStatus } from "./item-visibility";

const form = (entries: Record<string, string>) => {
  const data = new FormData();
  for (const [key, value] of Object.entries(entries)) data.append(key, value);
  return data;
};

describe("quem vê as habilidades e o portfólio (#305)", () => {
  it("sem linha vale só a coordenação; linha desconhecida é ignorada", () => {
    expect(itemVisibilityFromRows([])).toEqual({ skills: "none", portfolio: "none" });
    expect(itemVisibilityFromRows([{ item: "portfolio", scope: "members" }, { item: "contact", scope: "members" }, { item: "skills", scope: "todos" }])).toEqual({
      skills: "none",
      portfolio: "members",
    });
  });

  it("o formulário só aceita item e público da lista", () => {
    expect(parseItemVisibilityForm(form({ item: "skills", publico: "team_house" }))).toEqual({ item: "skills", scope: "team_house" });
    for (const bad of [{ item: "contact", publico: "members" }, { item: "skills", publico: "team" }, { item: "skills" }, {}] as Record<string, string>[]) {
      expect(parseItemVisibilityForm(form(bad))).toBeNull();
    }
  });

  it("o aviso da tela só aceita os dois valores", () => {
    expect(parseItemVisibilityStatus("salva")).toBe("salva");
    expect(parseItemVisibilityStatus("<b>")).toBeNull();
  });
});
