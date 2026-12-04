import { describe, expect, it } from "vitest";
import { colleagues } from "./colleagues";

const person = (id: string, name: string | null, isMember = true, isLead = false) => ({ id, name, isMember, isLead });

describe("colegas da equipe (#29)", () => {
  it("só quem está na equipe hoje, sem a própria pessoa", () => {
    const list = colleagues([person("eu", "Eu"), person("a", "Ana"), person("ex", "Ex-membro", false), person("coord", "Coordenação", false)], "eu");
    expect(list.map((c) => c.id)).toEqual(["a"]);
  });

  it("o líder primeiro, depois pelo nome; sem nome vai para o fim", () => {
    const list = colleagues([person("z", "Zeca"), person("sem", null), person("b", "Bia"), person("l", "Lia", true, true)], "eu");
    expect(list.map((c) => c.id)).toEqual(["l", "b", "z", "sem"]);
  });

  it("não leva a marca de membro adiante (só id, nome e líder)", () => {
    expect(colleagues([person("a", "Ana")], "eu")).toEqual([{ id: "a", name: "Ana", isLead: false }]);
  });

  it("sozinho na equipe: lista vazia", () => {
    expect(colleagues([person("eu", "Eu")], "eu")).toEqual([]);
  });
});
