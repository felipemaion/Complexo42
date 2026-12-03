import { describe, expect, it } from "vitest";
import { parseTimelineQuery, timelinePage, whenBr } from "./timeline";

const mission = "11111111-1111-4111-8111-111111111111";

describe("parseTimelineQuery", () => {
  it("aceita missão (uuid) e cursor (número)", () => expect(parseTimelineQuery({ missao: mission, antes: "42" })).toEqual({ missionId: mission, before: 42 }));
  it("ignora o que não for isso", () => {
    expect(parseTimelineQuery({ missao: "x", antes: "-1" })).toEqual({ missionId: null, before: null });
    expect(parseTimelineQuery({ missao: ["a", "b"], antes: "1e9" })).toEqual({ missionId: null, before: null });
    expect(parseTimelineQuery({ antes: "9".repeat(20) })).toEqual({ missionId: null, before: null });
  });
});

describe("timelinePage", () => {
  const rows = [{ id: 9 }, { id: 7 }, { id: 4 }];
  it("veio um a mais: mostra o tamanho da página e devolve o cursor", () => expect(timelinePage(rows, 2)).toEqual({ items: [{ id: 9 }, { id: 7 }], next: 7 }));
  it("fim da lista: sem cursor", () => expect(timelinePage(rows, 3)).toEqual({ items: rows, next: null }));
});

describe("whenBr", () => {
  it("mostra no horário de Brasília", () => expect(whenBr("2026-12-04T01:30:00+00:00")).toBe("03/12/2026, 22:30"));
});
