import { describe, expect, it } from "vitest";
import { eraseNotice, trailDeadline } from "./series-trail";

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
});
