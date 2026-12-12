import { describe, expect, it } from "vitest";
import { daysUntilErase, messageError, parseMessageText, parseRecipientTerm, parseReportReason } from "./message";

describe("texto da mensagem", () => {
  it("tira os espaços das pontas e iguala a quebra de linha", () => {
    expect(parseMessageText("  Oi,\r\ntudo bem?  ")).toEqual({ ok: true, text: "Oi,\ntudo bem?" });
  });
  it("vazio, só espaço ou não texto é recusado", () => {
    for (const raw of ["", "   \n ", null, 3]) expect(parseMessageText(raw)).toEqual({ ok: false, error: "empty" });
  });
  it("conta caracteres, não unidades UTF-16: 1000 passam, 1001 não", () => {
    expect(parseMessageText("😀".repeat(1000)).ok).toBe(true);
    expect(parseMessageText("a".repeat(1001))).toEqual({ ok: false, error: "too_long" });
  });
});

describe("nome buscado", () => {
  it("vazio não busca", () => {
    expect(parseRecipientTerm(undefined)).toEqual({ kind: "none" });
    expect(parseRecipientTerm("  ")).toEqual({ kind: "none" });
  });
  it("pede 4 letras; número, ponto e espaço não contam", () => {
    expect(parseRecipientTerm("ana")).toEqual({ kind: "short", term: "ana" });
    expect(parseRecipientTerm("an1 . 2")).toEqual({ kind: "short", term: "an1 . 2" });
    expect(parseRecipientTerm("  Joana   Lima ")).toEqual({ kind: "term", term: "Joana Lima" });
    expect(parseRecipientTerm("João")).toEqual({ kind: "term", term: "João" });
  });
  it("corta o que passa de 80 caracteres", () => {
    const parsed = parseRecipientTerm("a".repeat(200));
    expect(parsed.kind === "term" && parsed.term.length).toBe(80);
  });
});

describe("aviso do prazo", () => {
  const now = new Date("2026-12-12T12:00:00Z");
  const sent = (daysAgo: number) => new Date(now.getTime() - daysAgo * 86_400_000).toISOString();
  it("só a menos de 14 dias de sumir", () => {
    expect(daysUntilErase(sent(10), 180, now)).toBeNull();
    expect(daysUntilErase(sent(166), 180, now)).toBeNull();
    expect(daysUntilErase(sent(167), 180, now)).toBe(13);
  });
  it("arredonda para cima e nunca diz zero", () => {
    expect(daysUntilErase(sent(179.5), 180, now)).toBe(1);
    expect(daysUntilErase(sent(181), 180, now)).toBe(1);
  });
});

describe("motivo da denúncia", () => {
  it("só os da lista; o resto é sem motivo", () => {
    expect(parseReportReason("threat")).toBe("threat");
    for (const raw of ["", "outro motivo", null, undefined]) expect(parseReportReason(raw)).toBeNull();
  });
});

describe("recusa do banco", () => {
  it.each([
    [{ code: "PT422", message: "message_unavailable" }, { error: "unavailable" }],
    [{ code: "PT409", message: "unblock_first" }, { error: "unblock_first" }],
    [{ code: "PT409", message: "delete_window_closed" }, { error: "window_closed" }],
    [{ code: "54000", details: "12" }, { error: "rate_limited", minutes: 12 }],
    [{ code: "54000", details: "1440" }, { error: "rate_limited", minutes: 1440 }],
    [{ code: "54000", details: "muito" }, { error: "rate_limited" }],
    [{ code: "XX000", message: "qualquer" }, { error: "failed" }],
    [{}, { error: "failed" }],
  ])("%o", (error, expected) => {
    expect(messageError(error)).toEqual(expected);
  });
});
