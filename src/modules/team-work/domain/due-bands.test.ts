import { describe, expect, it } from "vitest";
import { dueBands, type DueState } from "./due-bands";

// 2026-12-23 é quarta-feira: a semana vai até domingo, 27.
const TODAY = "2026-12-23";
const item = (dueOn: string, state: DueState = "open") => ({ dueOn, state });
const bandsOf = (...items: ReturnType<typeof item>[]) => dueBands(items, (i) => i, TODAY).map((b) => [b.key, b.items.map((i) => i.dueOn)]);

describe("dueBands", () => {
  it.each([
    ["2026-12-22", "overdue"],
    ["2026-12-23", "today"],
    ["2026-12-24", "week"],
    ["2026-12-27", "week"],
    ["2026-12-28", "next"],
    ["2027-01-03", "next"],
    ["2027-01-04", "later"],
  ])("aberta com prazo %s: %s", (dueOn, band) => expect(bandsOf(item(dueOn))).toEqual([[band, [dueOn]]]));

  it("no domingo, a semana acaba hoje e a segunda já é a próxima", () => {
    expect(dueBands([item("2026-12-27"), item("2026-12-28")], (i) => i, "2026-12-27").map((b) => b.key)).toEqual(["today", "next"]);
  });

  it("a ordem das faixas é fixa e a vazia não aparece", () => {
    const all = [item("2027-02-01"), item("2026-12-01", "finished"), item("2026-12-30"), item("2026-12-20", "delivered"), item("2026-12-23"), item("2026-12-01"), item("2027-03-01", "pinned")];
    expect(bandsOf(...all).map(([key]) => key)).toEqual(["pinned", "overdue", "today", "next", "later", "delivered", "finished"]);
    expect(bandsOf()).toEqual([]);
  });

  it("dentro da faixa, por prazo; o empate mantém a ordem recebida", () => {
    const items = [{ id: "b", ...item("2026-12-26") }, { id: "a", ...item("2026-12-25") }, { id: "c", ...item("2026-12-26") }];
    expect(dueBands(items, (i) => i, TODAY)[0]!.items.map((i) => i.id)).toEqual(["a", "b", "c"]);
  });

  it("nas concluídas, a mais recente vem primeiro", () => {
    expect(bandsOf(item("2026-12-01", "finished"), item("2026-12-20", "finished"))).toEqual([["finished", ["2026-12-20", "2026-12-01"]]]);
  });

  it("entregue não atrasa, e o optativo com prazo passado fica em Depois", () => {
    expect(bandsOf(item("2026-12-01", "delivered"))).toEqual([["delivered", ["2026-12-01"]]]);
    expect(bandsOf(item("2026-12-01", "optional"))).toEqual([["later", ["2026-12-01"]]]);
    expect(bandsOf(item("2026-12-23", "optional"))).toEqual([["today", ["2026-12-23"]]]);
  });
});
