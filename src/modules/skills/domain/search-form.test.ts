import { describe, expect, it } from "vitest";
import { maxCarriedIds, parseSearchForm } from "./search-form";

const A = "8f1c2a4e-0b5d-4c3a-9e7f-1a2b3c4d5e6f";
const B = "9a1c2a4e-0b5d-4c3a-9e7f-1a2b3c4d5e70";

function form(entries: [string, string][]): FormData {
  const data = new FormData();
  for (const [key, value] of entries) data.append(key, value);
  return data;
}

describe("parseSearchForm (#420): a busca chega por POST", () => {
  it("separa o termo e a página dos filtros que podem ir para a URL", () => {
    const parsed = parseSearchForm(form([["q", "  joao  "], ["pag", "2"], ["h", A], ["h", B], ["modo", "qualquer"], ["uf", "sp"], ["atual", "uf=SP"]]));
    expect(parsed).toEqual({ q: "joao", page: 2, current: "uf=SP", rest: [], total: 0, filters: { skillIds: [A, B], mode: "any", state: "SP" } });
  });

  it("sem termo, página 1; valores estranhos caem fora", () => {
    expect(parseSearchForm(form([["q", "   "], ["pag", "abc"]]))).toEqual({ page: 1, current: "", rest: [], total: 0, filters: { skillIds: [], mode: "all" } });
  });

  it("a página seguinte traz os ids que faltam e o total; lista adulterada é ignorada", () => {
    expect(parseSearchForm(form([["resto", `${A},${B}`], ["total", "45"]]))).toMatchObject({ rest: [A, B], total: 45 });
    expect(parseSearchForm(form([["resto", `${A},x`], ["total", "-1"]]))).toMatchObject({ rest: [], total: 0 });
  });

  it("o formulário carrega no máximo 500 ids (cerca de 18 KB por página); acima disso a lista é descartada", () => {
    const list = (n: number) => form([["resto", Array.from({ length: n }, () => A).join(",")]]);
    expect(maxCarriedIds).toBe(500);
    expect(parseSearchForm(list(500)).rest).toHaveLength(500);
    expect(parseSearchForm(list(501)).rest).toEqual([]);
  });

  it("termo longo demais não é cortado: segue para ser recusado", () => {
    expect(parseSearchForm(form([["q", "a".repeat(300)]])).q).toHaveLength(300);
  });
});
