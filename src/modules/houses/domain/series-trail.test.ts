import { describe, expect, it } from "vitest";
import { confirmedSteps, eraseNotice, trailComplete, trailDeadline } from "./series-trail";

const now = Date.parse("2027-05-01T00:00:00Z");

describe("avisos da trilha da série (#762)", () => {
  it.each([
    ["2027-05-31T00:00:00Z", "2027-05-31T00:00:00Z"],
    ["2027-05-02T00:00:00Z", "2027-05-02T00:00:00Z"],
    ["2027-06-01T00:00:00Z", null],
    ["2027-05-01T00:00:00Z", null],
    [null, null],
  ])("apagamento em %s avisa %s", (keepUntil, expected) => {
    expect(eraseNotice(keepUntil, now)).toBe(expected);
  });

  it.each([
    ["2027-05-02T00:00:00Z", "2027-08-02T00:00:00Z", "due"],
    ["2027-05-01T00:00:00Z", "2027-08-01T00:00:00Z", "late"],
    ["2027-02-01T00:00:00Z", "2027-05-01T00:00:00Z", "overdue"],
  ])("prazo %s e final %s: %s", (due, final, expected) => {
    expect(trailDeadline(due, final, now)).toBe(expected);
  });

  it("a conta das etapas não inclui o perfil antigo, que é opcional", () => {
    const all = ["networks", "old_profile", "columns", "analysis"].map((item) => ({ item, status: "approved" }));
    expect(confirmedSteps(all)).toBe(3);
    expect(confirmedSteps([{ item: "old_profile", status: "approved" }, { item: "columns", status: "delivered" }])).toBe(0);
  });

  it.each([
    [undefined, true],
    ["doing", true],
    ["approved", true],
    ["delivered", false],
    ["returned", false],
  ])("com as três confirmadas e o perfil antigo %s, pode passar: %s", (optional, expected) => {
    const required = ["networks", "columns", "analysis"].map((item) => ({ item, status: "approved" }));
    const items = optional ? [...required, { item: "old_profile", status: optional }] : required;
    expect(trailComplete(items)).toBe(expected);
    expect(trailComplete(items.slice(1))).toBe(false);
  });
});
