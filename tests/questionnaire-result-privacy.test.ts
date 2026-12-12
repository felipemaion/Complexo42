// O resultado do questionário é só uma sugestão de casa (ADR 0014, "Limites"; issue #395): não entra em avaliação,
// acesso, equipe, bloqueio nem ranking. Só os módulos de casa, o questionário e "Baixar meus dados" (privacy) leem o
// resultado. Estas guardas leem o código-fonte.
import { readdirSync, readFileSync } from "node:fs";
import { join, sep } from "node:path";
import { describe, expect, it } from "vitest";

const sensitive = /questionnaire_results|scores_enc|own_questionnaire_answers_enc|house_member_scores_enc/;
const allowed = ["src/modules/houses/", "src/modules/questionnaire/", "src/modules/privacy/"];

const sources = (readdirSync("src", { recursive: true }) as string[])
  .map((file) => join("src", file).split(sep).join("/"))
  .filter((file) => /\.tsx?$/.test(file) && !/\.test\.tsx?$/.test(file));
const readers = sources.filter((file) => sensitive.test(readFileSync(file, "utf8")));

describe("o resultado do questionário não sai dos módulos de casa", () => {
  it("a guarda enxerga os leitores que existem", () => {
    expect(readers).toContain("src/modules/houses/server/compare.ts");
  });

  it("nenhum outro código lê a tabela, as notas, as respostas ou a média da casa", () => {
    expect(readers.filter((file) => !allowed.some((prefix) => file.startsWith(prefix)))).toEqual([]);
  });
});
