import { describe, expect, it } from "vitest";
import { academyFirstYear, academyYears, approvedCount, decideEntry, hasPending, mergeDeclaration, parseAcademyForm, parseStoredEntries, serializeEntries, type AcademyEntry } from "./years";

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

const pending = (year: number): AcademyEntry => ({ year, state: "pending" });
const approved = (year: number): AcademyEntry => ({ year, state: "approved", decidedAt: "2026-11-25T10:00:00.000Z" });
const refused = (year: number): AcademyEntry => ({ year, state: "refused", decidedAt: "2026-11-26T10:00:00.000Z" });

describe("serializeEntries e parseStoredEntries (o que vai cifrado: cada ano com a sua situação)", () => {
  it("vai e volta, em ordem de ano", () => {
    const text = serializeEntries([approved(2023), pending(2021)]);
    expect(JSON.parse(text)).toEqual([{ year: 2021, state: "pending" }, { year: 2023, state: "approved", decidedAt: "2026-11-25T10:00:00.000Z" }]);
    expect(parseStoredEntries(text, NOW)).toEqual([pending(2021), approved(2023)]);
  });
  it("o que foi gravado em outro ano ainda vale, mas lixo não", () => {
    expect(parseStoredEntries(serializeEntries([pending(2025)]), new Date("2027-06-01T12:00:00Z"))).toEqual([pending(2025)]);
    for (const bad of ["", "x", "{}", "[]", "null", "[2021]", '[{"year":"2021","state":"pending"}]', '[{"year":2019,"state":"pending"}]', '[{"year":2050,"state":"pending"}]',
      '[{"year":2021,"state":"voando"}]', '[{"year":2021,"state":"pending"},{"year":2021,"state":"approved"}]', '[{"year":2021,"state":"approved","decidedAt":5}]'])
      expect(parseStoredEntries(bad, NOW)).toBeNull();
  });
});

describe("mergeDeclaration (alterar a resposta)", () => {
  it("ano novo entra pendente", () => {
    expect(mergeDeclaration([], [2022, 2021])).toEqual([pending(2021), pending(2022)]);
  });
  it("ano retirado sai", () => {
    expect(mergeDeclaration([pending(2021), approved(2022)], [2022])).toEqual([approved(2022)]);
  });
  it("ano já decidido que continua marcado mantém a decisão (aprovado ou recusado)", () => {
    expect(mergeDeclaration([approved(2021), refused(2022), pending(2023)], [2021, 2022, 2023, 2024])).toEqual([approved(2021), refused(2022), pending(2023), pending(2024)]);
  });
  it("ano retirado e marcado de novo volta pendente (a decisão não é lembrada)", () => {
    const afterRemoval = mergeDeclaration([approved(2021)], []);
    expect(mergeDeclaration(afterRemoval, [2021])).toEqual([pending(2021)]);
  });
});

describe("resumo e decisão por ano", () => {
  it("hasPending e a contagem de 'quantas vezes' (só os anos aprovados)", () => {
    expect(hasPending([approved(2021), refused(2022)])).toBe(false);
    expect(hasPending([approved(2021), pending(2022)])).toBe(true);
    expect(approvedCount([approved(2021), refused(2022), pending(2023), approved(2024)])).toBe(2);
    expect(approvedCount([])).toBe(0);
  });
  it("decideEntry decide só o ano pedido, se ele estiver pendente", () => {
    const at = "2026-12-01T12:00:00.000Z";
    expect(decideEntry([pending(2021), pending(2022)], 2021, true, at)).toEqual([{ year: 2021, state: "approved", decidedAt: at }, pending(2022)]);
    expect(decideEntry([pending(2021), pending(2022)], 2022, false, at)).toEqual([pending(2021), { year: 2022, state: "refused", decidedAt: at }]);
  });
  it("ano já decidido ou que não está na lista: nulo (not_pending)", () => {
    expect(decideEntry([approved(2021)], 2021, false, "x")).toBeNull();
    expect(decideEntry([refused(2021)], 2021, true, "x")).toBeNull();
    expect(decideEntry([pending(2021)], 2022, true, "x")).toBeNull();
  });
});
