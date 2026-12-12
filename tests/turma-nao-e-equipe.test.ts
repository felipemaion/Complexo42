// #517: turma é o ano de entrada na Academia, não a equipe. Nem os docs voltam a igualar as duas, nem a busca de
// pessoas chama a equipe de turma.
import { readdirSync, readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { instance } from "../config/instance";
import { academyYears, cohortLabel, parseAcademyForm } from "../src/modules/academy/domain/years";

const docs = ["README.md", ...readdirSync("docs", { recursive: true, encoding: "utf8" }).filter((f) => f.endsWith(".md")).map((f) => `docs/${f}`)];

/** "turma = equipe", "turma/equipe" e a hierarquia que termina em "> turma" (ou "→ Turma"). */
const EQUIVALENCE = /turmas?\s*(=|\/)\s*equipes?|equipes?\s*(=|\/)\s*turmas?|(>|→)\s*turma\b/i;

describe("turma não é equipe (#517)", () => {
  it("nenhum documento iguala turma e equipe", () => {
    const found = docs.flatMap((file) =>
      readFileSync(file, "utf8")
        .split("\n")
        .flatMap((line, i) => (EQUIVALENCE.test(line) ? [`${file}:${i + 1}`] : [])),
    );
    expect(found).toEqual([]);
  });

  it("o roadmap não chama o marco das equipes de turmas", () => {
    expect(readFileSync("docs/ROADMAP.md", "utf8")).not.toMatch(/equipes e turmas/i);
  });

  it("os rótulos da busca de pessoas falam em equipe", () => {
    const { teamLabel, noTeam, noTeamLabel } = instance.skills.search;
    expect([teamLabel, noTeam, noTeamLabel]).toEqual(["Equipe", "sem equipe", "Só quem está sem equipe"]);
  });

  it("as turmas vêm da configuração: 2020 (Piloto) a 2027 (7ª), e a que está com inscrição aberta já se marca (#519)", () => {
    expect(academyYears()).toEqual([2020, 2021, 2022, 2023, 2024, 2025, 2026, 2027]);
    expect([cohortLabel(2020), cohortLabel(2021), cohortLabel(2027)]).toEqual(["2020 · Turma Piloto", "2021 · 1ª Turma", "2027 · 7ª Turma"]);
    expect(parseAcademyForm({ participou: "sim", anos: ["2027"] })).toEqual({ ok: true, years: [2027] });
  });
});
