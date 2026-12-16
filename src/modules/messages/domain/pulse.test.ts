import { describe, expect, it } from "vitest";
import { conversationPulse, hasNewIncoming, inboxPulse } from "./pulse";

const message = (id: string, fromMe: boolean, at = "2026-12-12T12:00:00+00:00") => ({ id, fromMe, at, read: false, erased: false });

describe("o que mudou desde a tela (ADR 0023)", () => {
  it("muda com mensagem nova, apagada e com a minha lida; não muda quando eu leio a que recebi", () => {
    const mine = message("a", true);
    const theirs = message("b", false);
    const base = conversationPulse([mine, theirs]).version;
    expect(conversationPulse([mine, theirs, message("c", false)]).version).not.toBe(base);
    expect(conversationPulse([mine, { ...theirs, erased: true }]).version).not.toBe(base);
    expect(conversationPulse([{ ...mine, read: true }, theirs]).version).not.toBe(base);
    expect(conversationPulse([mine, { ...theirs, read: true }]).version).toBe(base);
  });

  it("só anuncia o que chegou de outra pessoa e é mais novo", () => {
    const before = conversationPulse([message("b", false, "2026-12-12T12:00:00+00:00")]);
    expect(hasNewIncoming(before, conversationPulse([message("c", false, "2026-12-12T12:00:01+00:00")]))).toBe(true);
    expect(hasNewIncoming(before, conversationPulse([message("a", true, "2026-12-12T13:00:00+00:00")]))).toBe(false);
    expect(hasNewIncoming(before, conversationPulse([message("z", false, "2026-12-12T11:00:00+00:00")]))).toBe(false);
    expect(hasNewIncoming(conversationPulse([]), before)).toBe(true);
  });

  it("caixa de entrada: muda com mensagem, contador, leitura e apagada", () => {
    const item = { conversationId: "c1", at: "2026-12-12T12:00:00+00:00", fromMe: false, read: false, erased: false, unread: 1 };
    const base = inboxPulse([item]).version;
    expect(inboxPulse([{ ...item, unread: 2 }]).version).not.toBe(base);
    expect(inboxPulse([{ ...item, at: "2026-12-12T12:01:00+00:00" }]).version).not.toBe(base);
    expect(inboxPulse([{ ...item, erased: true }]).version).not.toBe(base);
    expect(inboxPulse([item, { ...item, conversationId: "c2" }]).version).not.toBe(base);
  });
});
