import { describe, expect, it } from "vitest";
import { groupTargets, parseRelocateForm, relocateErrorOf, relocationHref, RELOCATION_FIELDS } from "./relocation";

const A = "00000000-0000-4000-8000-000000000001";
const B = "00000000-0000-4000-8000-000000000002";

describe("groupTargets", () => {
  it("agrupa por estado, na ordem do banco, com o estado antes das regiões", () => {
    const groups = groupTargets([
      { id: "1", name: "São Paulo", state: "SP", is_state: true },
      { id: "2", name: "Região A", state: "SP", is_state: false },
      { id: "3", name: "Minas Gerais", state: "MG", is_state: true },
    ]);
    expect(groups).toEqual([
      { state: "SP", targets: [{ id: "1", name: "São Paulo", isState: true }, { id: "2", name: "Região A", isState: false }] },
      { state: "MG", targets: [{ id: "3", name: "Minas Gerais", isState: true }] },
    ]);
  });
});

describe("parseRelocateForm", () => {
  const form = (person: string, to: string) => {
    const data = new FormData();
    data.set(RELOCATION_FIELDS.person, person);
    data.set(RELOCATION_FIELDS.to, to);
    return data;
  };
  it("aceita dois uuids", () => expect(parseRelocateForm(form(A, B))).toEqual({ person: A, to: B }));
  it("recusa id inválido", () => expect(parseRelocateForm(form(A, "x"))).toBeNull());
  it("recusa a mesma pessoa e destino vazios", () => expect(parseRelocateForm(new FormData())).toBeNull());
});

describe("relocateErrorOf", () => {
  it("sem permissão", () => expect(relocateErrorOf({ code: "42501", message: "sem permissão" })).toEqual({ error: "forbidden" }));
  it("papel na origem, com o papel", () =>
    expect(relocateErrorOf({ code: "22023", message: "role_at_origin:house_coordinator" })).toEqual({ error: "role", role: "house_coordinator" }));
  it("papel desconhecido não vaza", () => expect(relocateErrorOf({ code: "22023", message: "role_at_origin:<b>" })).toEqual({ error: "role" }));
  it("destino ou pessoa inválidos", () => expect(relocateErrorOf({ code: "22023", message: "invalid_destination" })).toEqual({ error: "invalid" }));
  it("o resto é falha", () => expect(relocateErrorOf({ code: "XX000" })).toEqual({ error: "failed" }));
  it("erro sem forma é falha", () => expect(relocateErrorOf("boom")).toEqual({ error: "failed" }));
});

describe("relocationHref", () => {
  it("monta o endereço com o destino escolhido", () => expect(relocationHref(A, { to: B })).toBe(`/coordenacao/pessoas/${A}/remanejar?para=${B}`));
  it("e com o resultado", () => expect(relocationHref(A, { result: "ok" })).toBe(`/coordenacao/pessoas/${A}/remanejar?ok=1`));
  it("e com o erro e o papel", () =>
    expect(relocationHref(A, { result: "role", role: "monitor" })).toBe(`/coordenacao/pessoas/${A}/remanejar?erro=role&papel=monitor`));
});
