import { describe, expect, it } from "vitest";
import { matchesName, normalizePersonName, parsePeopleQuery } from "./people-query";

describe("parsePeopleQuery (#420): um campo só", () => {
  it("vazio ou só espaços: sem busca por texto", () => {
    expect(parsePeopleQuery(undefined)).toEqual({ kind: "none" });
    expect(parsePeopleQuery("   ")).toEqual({ kind: "none" });
  });

  it("sem @ é nome; os espaços sobram aparados", () => {
    expect(parsePeopleQuery("  João   Silva ")).toEqual({ kind: "name", term: "João Silva" });
  });

  it("com @ é e-mail inteiro, em minúsculas", () => {
    expect(parsePeopleQuery(" Joao.Silva@Exemplo.ORG ")).toEqual({ kind: "email", email: "joao.silva@exemplo.org" });
  });

  it.each([["uma letra", "a"], ["81 letras", "a".repeat(81)], ["e-mail pela metade", "joao@"], ["só o domínio", "@exemplo.org"], ["e-mail com espaço", "jo ao@exemplo.org"], ["e-mail longo demais", `${"a".repeat(250)}@x.org`]])("recusa %s", (_, raw) => {
    expect(parsePeopleQuery(raw)).toEqual({ kind: "invalid" });
  });
});

describe("comparação de nome", () => {
  it("ignora acento, caixa e espaço repetido", () => {
    expect(normalizePersonName("  JOÃO   da  Sílva ")).toBe("joao da silva");
  });

  it("acha por parte do nome", () => {
    expect(matchesName("João Silva", "joao")).toBe(true);
    expect(matchesName("João Silva", "SILV")).toBe(true);
    expect(matchesName("João Silva", "joão sil")).toBe(true);
    expect(matchesName("João Silva", "maria")).toBe(false);
  });

  it("todas as palavras do termo precisam aparecer", () => {
    expect(matchesName("João da Silva", "joao silva")).toBe(true);
    expect(matchesName("João da Silva", "joao souza")).toBe(false);
  });
});
