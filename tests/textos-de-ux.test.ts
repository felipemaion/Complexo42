// Textos apontados no levantamento de UX de 2026-12-16.
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { instance } from "../config/instance";

/** Todos os textos da instância, com o caminho de cada um. */
function texts(value: unknown, path = ""): [string, string][] {
  if (typeof value === "string") return [[path, value]];
  if (!value || typeof value !== "object") return [];
  return Object.entries(value).flatMap(([key, child]) => texts(child, path ? `${path}.${key}` : key));
}

const all = texts(instance);

describe("textos da interface", () => {
  it("o link de voltar segue um padrão só: \"Voltar para …\"", () => {
    expect(all.filter(([, text]) => /^Voltar (à|às|ao|aos) /.test(text) && !/^Voltar ao começo|^Voltar aos mais recentes/.test(text))).toEqual([]);
  });

  it("Excluir conta aponta o botão que baixa os dados", () => {
    const warnings = all.filter(([, text]) => text.includes("baixe antes"));
    expect(warnings).toHaveLength(1);
    expect(warnings[0]?.[1]).toContain(`“${instance.myData.downloadButton}”`);
  });

  it("contadores sem \"itens:\" nem \"Suas 0 de 10\"", () => {
    expect(all.filter(([, text]) => /\((itens|equipes): \{count\}\)|^Suas \{count\}/.test(text))).toEqual([]);
  });

  it("papel sem candidato e busca de município em frases simples", () => {
    expect(all.filter(([, text]) => /ela fica sem|Enter põe/.test(text))).toEqual([]);
  });

  it("Atividades volta para a coordenação com o texto de voltar, não com o nome da tela", () => {
    const page = readFileSync("src/app/(conta)/coordenacao/atividades/page.tsx", "utf8");
    expect(page).toContain("{instance.coordination.backLink}");
  });
});
