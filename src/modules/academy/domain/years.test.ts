import { describe, expect, it } from "vitest";
import { academyYears, approvedCount, cohortLabel, parseAcademyForm, type AcademyEntry } from "./years";

const COHORTS = [{ year: 2021, name: "primeira" }, { year: 2020, name: "piloto" }, { year: 2023 }, { year: 2022, name: "segunda" }, { year: 2024, name: "quarta" }];

describe("coortes da instância (#519)", () => {
  it("a lista vem da configuração, ordenada: uma linha nova abre a coorte", () => {
    expect(academyYears(COHORTS)).toEqual([2020, 2021, 2022, 2023, 2024]);
    expect(academyYears([...COHORTS, { year: 2028 }]).at(-1)).toBe(2028);
  });
  it('o rótulo junta ano e nome ("2021 · primeira")', () => {
    expect(cohortLabel(2021, COHORTS)).toBe("2021 · primeira");
  });
  it("ano sem nome (ou fora da lista) mostra só o ano", () => {
    expect(cohortLabel(2023, COHORTS)).toBe("2023");
    expect(cohortLabel(2040, COHORTS)).toBe("2040");
  });
});

describe("parseAcademyForm", () => {
  it('"não" limpa: sem anos, mesmo que cheguem anos junto', () => {
    expect(parseAcademyForm({ participou: "nao", anos: ["2021"] }, COHORTS)).toEqual({ ok: true, years: null });
  });
  it('"sim" com anos: ordenados e sem repetir', () => {
    expect(parseAcademyForm({ participou: "sim", anos: ["2024", "2021", "2023"] }, COHORTS)).toEqual({ ok: true, years: [2021, 2023, 2024] });
  });
  it.each([
    ["sem resposta", { anos: ["2021"] }],
    ["resposta que não é sim nem não", { participou: "talvez", anos: ["2021"] }],
    ["sim sem nenhum ano", { participou: "sim", anos: [] }],
    ["ano repetido", { participou: "sim", anos: ["2021", "2021"] }],
    ["ano antes de 2020", { participou: "sim", anos: ["2019"] }],
    ["ano que não está na lista", { participou: "sim", anos: ["2025"] }],
    ["ano futuro", { participou: "sim", anos: ["2030"] }],
    ["não inteiro", { participou: "sim", anos: ["2021.5"] }],
    ["texto", { participou: "sim", anos: ["abc"] }],
    ["ano com sinal ou espaço", { participou: "sim", anos: [" 2021", "+2022"] }],
    ["valor que não é texto", { participou: "sim", anos: [2021] }],
  ])("recusa %s", (_name, raw) => {
    expect(parseAcademyForm(raw as { participou?: unknown; anos?: unknown[] }, COHORTS)).toEqual({ ok: false, error: "invalid" });
  });
});

const entry = (year: number, state: AcademyEntry["state"]): AcademyEntry => ({ year, state });

describe("approvedCount ('quantas vezes' conta só os anos aprovados)", () => {
  it("conta só os aprovados", () => {
    expect(approvedCount([entry(2021, "approved"), entry(2022, "refused"), entry(2023, "pending"), entry(2024, "approved")])).toBe(2);
    expect(approvedCount([])).toBe(0);
  });
});
