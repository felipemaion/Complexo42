import { describe, expect, it } from "vitest";
import { parseRelocationRequestForm, parseRequestId, relocationRequestErrorHref, relocationRequestErrorOf, relocationRequestsHref } from "./relocation-request";

const A = "00000000-0000-4000-8000-000000000001";
const B = "00000000-0000-4000-8000-000000000002";
const form = (fields: Record<string, string>) => {
  const data = new FormData();
  for (const [key, value] of Object.entries(fields)) data.set(key, value);
  return data;
};

describe("parseRelocationRequestForm", () => {
  it("aceita a pessoa, o destino e um motivo da lista", () =>
    expect(parseRelocationRequestForm(form({ pessoa: A, para: B, motivo: "team_size" }))).toEqual({ person: A, to: B, reason: "team_size", note: null }));
  it("motivo fora da lista → recusado", () => expect(parseRelocationRequestForm(form({ pessoa: A, para: B, motivo: "porque sim" }))).toBeNull());
  it("outro motivo exige um texto de 3 a 120 letras, numa linha", () => {
    const other = (outro: string) => parseRelocationRequestForm(form({ pessoa: A, para: B, motivo: "other", outro }));
    expect(other("  Mudança de turno ")).toEqual({ person: A, to: B, reason: "other", note: "Mudança de turno" });
    for (const bad of ["", "ab", "x".repeat(121), "duas\nlinhas"]) expect(other(bad), bad).toBeNull();
  });
  it("texto que sobrou de outro motivo é ignorado", () =>
    expect(parseRelocationRequestForm(form({ pessoa: A, para: B, motivo: "proximity", outro: "resto" }))?.note).toBeNull());
  it("sem motivo ou sem destino → recusado", () => {
    expect(parseRelocationRequestForm(form({ pessoa: A, para: B }))).toBeNull();
    expect(parseRelocationRequestForm(form({ pessoa: A, motivo: "team_size" }))).toBeNull();
  });
});

describe("parseRequestId", () => {
  it("só uuid", () => {
    expect(parseRequestId(A)).toBe(A);
    expect(parseRequestId("x")).toBeNull();
    expect(parseRequestId([A, B])).toBeNull();
  });
});

describe("relocationRequestErrorOf", () => {
  it("já há um pedido pendente", () => expect(relocationRequestErrorOf({ code: "PT409", message: "relocation_request_exists" })).toEqual({ error: "exists" }));
  it("o pedido já foi encerrado", () => expect(relocationRequestErrorOf({ code: "PT409", message: "relocation_request_closed" })).toEqual({ error: "closed" }));
  it("os demais, como no remanejamento direto", () => {
    expect(relocationRequestErrorOf({ code: "42501" })).toEqual({ error: "forbidden" });
    expect(relocationRequestErrorOf({ code: "22023", message: "role_at_origin:monitor" })).toEqual({ error: "role", role: "monitor" });
    expect(relocationRequestErrorOf(null)).toEqual({ error: "failed" });
  });
});

describe("endereços", () => {
  it("o erro na tela do pedido, com o papel", () =>
    expect(relocationRequestErrorHref(A, "role", "monitor")).toBe(`/coordenacao/pessoas/${A}/pedir-remanejamento?erro=role&papel=monitor`));
  it("o resultado na lista", () => {
    expect(relocationRequestsHref({ done: "approved" })).toBe("/coordenacao/remanejamentos?feito=approved");
    expect(relocationRequestsHref({ error: "closed" })).toBe("/coordenacao/remanejamentos?erro=closed");
  });
});
