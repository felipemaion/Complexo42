import { describe, expect, it } from "vitest";
import { itemsProgress } from "./items";

// Subitens (ADR 0025 §1): "2 de 5 subitens feitos" e "2/5" no quadro, na lista e no Gantt.
describe("itemsProgress", () => {
  it("conta os feitos e o total", () => {
    expect(itemsProgress([{ done: true }, { done: false }, { done: true }])).toEqual({ done: 2, total: 3, open: 1 });
  });
  it("sem subitens, nada a mostrar", () => {
    expect(itemsProgress([])).toBeNull();
  });
});
