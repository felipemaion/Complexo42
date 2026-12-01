import { describe, expect, it } from "vitest";
import { academyFirstYear, academyYears, approvedCount, parseAcademyForm, type AcademyEntry } from "./years";

const NOW = new Date("2026-12-01T15:00:00Z");

describe("academyYears (de 2020 até o ano anterior, cresce sozinha)", () => {
  it("em 2026 vai de 2020 a 2025", () => {
    expect(academyFirstYear).toBe(2020);
    expect(academyYears(NOW)).toEqual([2020, 2021, 2022, 2023, 2024, 2025]);
  });
  it("em 2027 ganha o 2026", () => {
    expect(academyYears(new Date("2027-03-01T12:00:00Z")).at(-1)).toBe(2026);
  });
  it("usa o ano de Brasília: 1º de janeiro de 2027 à 1h UTC ainda é 2026", () => {
    expect(academyYears(new Date("2027-01-01T01:00:00Z")).at(-1)).toBe(2025);
    expect(academyYears(new Date("2027-01-01T04:00:00Z")).at(-1)).toBe(2026);
  });
  it("em 2020 não há ano para marcar", () => {
    expect(academyYears(new Date("2020-06-01T12:00:00Z"))).toEqual([]);
  });
});

describe("parseAcademyForm", () => {
  it('"não" limpa: sem anos, mesmo que cheguem anos junto', () => {
    expect(parseAcademyForm({ participou: "nao", anos: ["2021"] }, NOW)).toEqual({ ok: true, years: null });
  });
  it('"sim" com anos: ordenados e sem repetir', () => {
    expect(parseAcademyForm({ participou: "sim", anos: ["2024", "2021", "2023"] }, NOW)).toEqual({ ok: true, years: [2021, 2023, 2024] });
  });
  it.each([
    ["sem resposta", { anos: ["2021"] }],
    ["resposta que não é sim nem não", { participou: "talvez", anos: ["2021"] }],
    ["sim sem nenhum ano", { participou: "sim", anos: [] }],
    ["ano repetido", { participou: "sim", anos: ["2021", "2021"] }],
    ["ano antes de 2020", { participou: "sim", anos: ["2019"] }],
    ["o ano atual (só até o anterior)", { participou: "sim", anos: ["2026"] }],
    ["ano futuro", { participou: "sim", anos: ["2030"] }],
    ["não inteiro", { participou: "sim", anos: ["2021.5"] }],
    ["texto", { participou: "sim", anos: ["abc"] }],
    ["ano com sinal ou espaço", { participou: "sim", anos: [" 2021", "+2022"] }],
    ["valor que não é texto", { participou: "sim", anos: [2021] }],
  ])("recusa %s", (_name, raw) => {
    expect(parseAcademyForm(raw as { participou?: unknown; anos?: unknown[] }, NOW)).toEqual({ ok: false, error: "invalid" });
  });
});

const entry = (year: number, state: AcademyEntry["state"]): AcademyEntry => ({ year, state });

describe("approvedCount ('quantas vezes' conta só os anos aprovados)", () => {
  it("conta só os aprovados", () => {
    expect(approvedCount([entry(2021, "approved"), entry(2022, "refused"), entry(2023, "pending"), entry(2024, "approved")])).toBe(2);
    expect(approvedCount([])).toBe(0);
  });
});
