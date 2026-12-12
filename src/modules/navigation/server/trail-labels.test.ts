import { describe, expect, it } from "vitest";
import { trailPages } from "../domain/parent-path";
import { trailLabels } from "./trail-labels";

describe("trailLabels", () => {
  it("toda página que pode entrar na trilha tem nome, e nenhum nome sobra", () => {
    expect(Object.keys(trailLabels).sort()).toEqual([...trailPages].sort());
    for (const label of Object.values(trailLabels)) expect(label.trim()).not.toBe("");
  });
});
