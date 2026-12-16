import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { pollIntervalMs, pollWhileVisible } from "./visible-polling";

function fakeDocument(state: "visible" | "hidden") {
  const listeners = new Set<() => void>();
  return {
    visibilityState: state as "visible" | "hidden",
    addEventListener: (_: "visibilitychange", listener: () => void) => void listeners.add(listener),
    removeEventListener: (_: "visibilitychange", listener: () => void) => void listeners.delete(listener),
    change(next: "visible" | "hidden") {
      this.visibilityState = next;
      listeners.forEach((listener) => listener());
    },
  };
}

describe("consulta periódica só com a aba visível (ADR 0023)", () => {
  beforeEach(() => void vi.useFakeTimers());
  afterEach(() => void vi.useRealTimers());

  it("a cada 30 s, e não logo ao montar (a tela acabou de chegar)", async () => {
    const run = vi.fn(async () => {});
    pollWhileVisible(run, fakeDocument("visible"));
    expect(pollIntervalMs).toBe(30_000);
    await vi.advanceTimersByTimeAsync(29_999);
    expect(run).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(1);
    await vi.advanceTimersByTimeAsync(30_000);
    expect(run).toHaveBeenCalledTimes(2);
  });

  it("nada com a aba escondida; ao voltar, consulta na hora e retoma o intervalo", async () => {
    const run = vi.fn(async () => {});
    const doc = fakeDocument("visible");
    pollWhileVisible(run, doc);
    doc.change("hidden");
    await vi.advanceTimersByTimeAsync(300_000);
    expect(run).not.toHaveBeenCalled();
    doc.change("visible");
    expect(run).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(30_000);
    expect(run).toHaveBeenCalledTimes(2);
  });

  it("aberta já escondida, não consulta; parada, não consulta mais", async () => {
    const run = vi.fn(async () => {});
    const doc = fakeDocument("hidden");
    const stop = pollWhileVisible(run, doc);
    await vi.advanceTimersByTimeAsync(90_000);
    expect(run).not.toHaveBeenCalled();
    stop();
    doc.change("visible");
    await vi.advanceTimersByTimeAsync(90_000);
    expect(run).not.toHaveBeenCalled();
  });

  it("não empilha consultas, e uma falha (sem rede) não para as seguintes", async () => {
    let fail: (reason: Error) => void = () => {};
    const run = vi.fn(() => new Promise<void>((_, reject) => (fail = reject)));
    pollWhileVisible(run, fakeDocument("visible"));
    await vi.advanceTimersByTimeAsync(90_000);
    expect(run).toHaveBeenCalledTimes(1);
    fail(new Error("sem rede"));
    await vi.advanceTimersByTimeAsync(30_000);
    expect(run).toHaveBeenCalledTimes(2);
  });
});
