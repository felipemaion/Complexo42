import { describe, expect, it } from "vitest";
import { lookupOwn } from "./lookup-own";

const map: Record<string, string> = { "42501": "forbidden" };

describe("lookupOwn (#374)", () => {
  it("chave própria devolve o valor", () => expect(lookupOwn(map, "42501")).toBe("forbidden"));
  it.each(["constructor", "__proto__", "toString", "hasOwnProperty", "valueOf", "outro", ""])("%s não vale", (key) => {
    expect(lookupOwn(map, key)).toBeUndefined();
  });
  it("o que não é texto não vale", () => {
    for (const key of [undefined, null, 42501, ["42501"]]) expect(lookupOwn(map, key)).toBeUndefined();
  });
});
