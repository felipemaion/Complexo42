import { describe, expect, it } from "vitest";
import { filterTeams } from "./team-search";

const teams = [
  { name: "Praça Central", parentName: "Incubadora ABC" },
  { name: "Equipe 1", parentName: "Incubadora Sorocaba" },
  { name: "Comunicação", parentName: null },
];
const names = (query: string) => filterTeams(teams, query).map((t) => t.name);

describe("filterTeams", () => {
  it("sem busca, devolve tudo", () => expect(names("   ")).toHaveLength(3));
  it("acha pelo nome sem ligar para acento nem caixa", () => expect(names("PRACA")).toEqual(["Praça Central"]));
  it("acha pela unidade, para separar nomes repetidos", () => expect(names("sorocaba")).toEqual(["Equipe 1"]));
  it("todas as palavras precisam aparecer", () => {
    expect(names("equipe sorocaba")).toEqual(["Equipe 1"]);
    expect(names("equipe abc")).toEqual([]);
  });
});
