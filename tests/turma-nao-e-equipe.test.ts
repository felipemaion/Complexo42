// #517: turma é o ano de entrada na Academia, não a equipe. Nem os docs voltam a igualar as duas, nem a busca de
// pessoas chama a equipe de turma.
import { readdirSync, readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { instance } from "../config/instance";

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

  it("os rótulos da busca de pessoas falam em equipe", () => {
    const { teamLabel, noTeam, noTeamLabel } = instance.skills.search;
    expect([teamLabel, noTeam, noTeamLabel]).toEqual(["Equipe", "sem equipe", "Só quem está sem equipe"]);
  });
});
