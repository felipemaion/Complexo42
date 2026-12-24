import { describe, expect, it } from "vitest";
import { countTasks, counterValue, matchesCounter, mineCounters, parseCounter, runCounters } from "./task-counters";

const today = "2026-12-16";

describe("contadores da aba Tarefas (#719)", () => {
  it("conta por prazo só o que ainda está por fazer", () =>
    expect(
      countTasks([{ dueOn: "2026-12-10", isOpen: true }, { dueOn: "2026-12-10", isOpen: false }, { dueOn: today, isOpen: true, isUnassigned: true }, { dueOn: "2026-12-20", isOpen: true }, { dueOn: today, isOpen: false, canDecide: true }], today),
    ).toEqual({ overdue: 1, today: 1, toApprove: 1, unassigned: 1 }));

  it("a opcional conta em para hoje, mas nunca em atrasadas", () => {
    expect(matchesCounter("today", { dueOn: today, isOpen: true, isOptional: true }, today)).toBe(true);
    expect(matchesCounter("overdue", { dueOn: "2026-12-10", isOpen: true, isOptional: true }, today)).toBe(false);
  });

  it("a entregue sem responsável não conta: não há mais o que assumir", () => expect(matchesCounter("unassigned", { dueOn: today, isOpen: false, isUnassigned: true }, today)).toBe(false));

  it("a URL só aceita o que a aba oferece, e o valor vai e volta", () => {
    expect(parseCounter("aprovar", runCounters)).toBe("toApprove");
    for (const value of ["aprovar", "toApprove", "toString", "", undefined, ["hoje"]]) expect(parseCounter(value, mineCounters)).toBeUndefined();
    for (const counter of runCounters) expect(parseCounter(counterValue(counter), runCounters)).toBe(counter);
  });
});
