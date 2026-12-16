import { describe, expect, it } from "vitest";
import { pageOf } from "./team-page";

const items = Array.from({ length: 65 }, (_, n) => n);

describe("pageOf", () => {
  it("corta a página pedida e diz quantas há", () => {
    expect(pageOf(items, "2", 30)).toEqual({ items: items.slice(30, 60), page: 2, pages: 3 });
  });

  it("pedido inválido vai para a primeira; além do fim, para a última; lista vazia tem uma página", () => {
    for (const raw of [undefined, "0", "-1", "abc", "1.5", ["2"]]) expect(pageOf(items, raw, 30).page, String(raw)).toBe(1);
    expect(pageOf(items, "99", 30)).toEqual({ items: items.slice(60), page: 3, pages: 3 });
    expect(pageOf([], "3", 30)).toEqual({ items: [], page: 1, pages: 1 });
  });
});
