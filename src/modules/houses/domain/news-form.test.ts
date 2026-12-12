import { describe, expect, it } from "vitest";
import { newsDateBounds, parseNewsForm } from "./news-form";

const UNIT = "11111111-1111-4111-8111-111111111111";
const NOW = new Date("2026-11-28T12:00:00Z");
const base = { unidade: UNIT, titulo: "Encontro", texto: "Sábado, 10h.", link: "", validade: "" };

describe("parseNewsForm (#307)", () => {
  it("aceita o mínimo e apara os espaços", () => {
    expect(parseNewsForm({ ...base, titulo: "  Encontro  " }, NOW)).toEqual({
      ok: true,
      value: { unitId: UNIT, title: "Encontro", body: "Sábado, 10h.", link: null, expiresAt: null, houseKey: null },
    });
  });

  it("aceita link https e validade futura (fim do dia, horário de Brasília)", () => {
    const parsed = parseNewsForm({ ...base, link: "https://exemplo.org/encontro", validade: "2026-12-05" }, NOW);
    expect(parsed).toEqual({
      ok: true,
      value: { unitId: UNIT, title: "Encontro", body: "Sábado, 10h.", link: "https://exemplo.org/encontro", expiresAt: "2026-12-05T23:59:59-03:00", houseKey: null },
    });
  });

  it.each([
    ["unidade que não é id", { unidade: "x" }],
    ["unidade ausente", { unidade: undefined }],
    ["título vazio", { titulo: "   " }],
    ["título com mais de 80", { titulo: "x".repeat(81) }],
    ["texto vazio", { texto: "" }],
    ["texto com mais de 280", { texto: "x".repeat(281) }],
    ["HTML no título", { titulo: "<b>oi</b>" }],
    ["HTML no texto", { texto: "a > b" }],
    ["link http", { link: "http://exemplo.org" }],
    ["link javascript:", { link: "javascript:alert(1)" }],
    ["link data:", { link: "data:text/html,oi" }],
    ["link sem domínio", { link: "https://localhost/x" }],
    ["validade em formato errado", { validade: "05/12/2026" }],
    ["validade que não existe", { validade: "2026-02-31" }],
    ["validade no passado", { validade: "2026-11-27" }],
  ])("recusa %s", (_name, patch) => {
    expect(parseNewsForm({ ...base, ...patch }, NOW)).toEqual({ ok: false, error: "invalid" });
  });

  it("ignora campos desconhecidos e valores que não são texto", () => {
    expect(parseNewsForm({ ...base, titulo: 7 as unknown as string, extra: "x" }, NOW)).toEqual({ ok: false, error: "invalid" });
  });

  it("a casa vem junto da unidade (`unidade|casa`), só para o líder dela (ADR 0022)", () => {
    const parsed = parseNewsForm({ ...base, unidade: `${UNIT}|casa-a` }, NOW);
    expect(parsed).toEqual({ ok: true, value: { unitId: UNIT, title: "Encontro", body: "Sábado, 10h.", link: null, expiresAt: null, houseKey: "casa-a" } });
    expect(parseNewsForm({ ...base, unidade: `${UNIT}|Casa Ruim!` }, NOW)).toEqual({ ok: false, error: "invalid" });
    expect(parseNewsForm({ ...base, unidade: `${UNIT}|` }, NOW)).toEqual({ ok: false, error: "invalid" });
  });

  it("validade de até 90 dias: no 90º dia, vale até 90 dias depois de agora menos 60 s (folga de relógio); depois, recusa", () => {
    const limit = new Date(NOW.getTime() + 90 * 24 * 60 * 60 * 1000 - 60 * 1000).toISOString();
    expect(parseNewsForm({ ...base, validade: "2027-02-26" }, NOW)).toEqual({
      ok: true,
      value: { unitId: UNIT, title: "Encontro", body: "Sábado, 10h.", link: null, expiresAt: limit, houseKey: null },
    });
    expect(parseNewsForm({ ...base, validade: "2027-02-27" }, NOW)).toEqual({ ok: false, error: "invalid" });
  });
});

describe("newsDateBounds (o campo de data da tela)", () => {
  it("de hoje até 90 dias, 14 por padrão, no calendário de Brasília", () => {
    expect(newsDateBounds(NOW)).toEqual({ min: "2026-11-28", max: "2027-02-26", initial: "2026-12-12" });
  });

  it("perto da meia-noite em UTC, o dia ainda é o de Brasília", () => {
    expect(newsDateBounds(new Date("2026-11-29T02:00:00Z")).min).toBe("2026-11-28");
  });

  it("o teto do campo é aceito pelo formulário, e o dia seguinte não", () => {
    const { max } = newsDateBounds(NOW);
    expect(parseNewsForm({ ...base, validade: max }, NOW).ok).toBe(true);
    const next = new Date(Date.parse(`${max}T12:00:00Z`) + 24 * 60 * 60 * 1000).toISOString().slice(0, 10);
    expect(parseNewsForm({ ...base, validade: next }, NOW).ok).toBe(false);
  });

  it("nos primeiros 60 s do dia, o teto do campo recua um dia (a folga de relógio vale também para o campo)", () => {
    const now = new Date("2026-11-28T03:00:30Z");
    const { max } = newsDateBounds(now);
    expect(max).toBe("2027-02-25");
    expect(parseNewsForm({ ...base, validade: max }, now).ok).toBe(true);
  });
});
