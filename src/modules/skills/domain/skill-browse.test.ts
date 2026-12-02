import { describe, expect, it } from "vitest";
import { groupSkills, highlightParts, matchSkill, splitChosen } from "./skill-browse";

const violao = { id: "1", name: "Violão", category: "Música", aliases: ["guitarra acustica", "viola"] };
const canto = { id: "2", name: "Canto", category: "Música", aliases: ["coral"] };
const horta = { id: "3", name: "Horta", category: "Conhecimento da administração pública", aliases: [] };

describe("matchSkill", () => {
  it("acha tudo com o termo vazio, sem sinônimo a mostrar", () => {
    expect(matchSkill(violao, "")).toEqual({ found: true, alias: null });
    expect(matchSkill(violao, "   ")).toEqual({ found: true, alias: null });
  });

  it("acha pelo nome sem caixa e sem acento", () => {
    expect(matchSkill(violao, "VIOLAO")).toEqual({ found: true, alias: null });
    expect(matchSkill(violao, "olã")).toEqual({ found: true, alias: null });
  });

  it("acha pelo sinônimo e diz qual sinônimo achou", () => {
    expect(matchSkill(violao, "Guitarra")).toEqual({ found: true, alias: "guitarra acustica" });
    expect(matchSkill(canto, "coral")).toEqual({ found: true, alias: "coral" });
  });

  it("acha pelo nome do grupo", () => {
    expect(matchSkill(horta, "administracao")).toEqual({ found: true, alias: null });
  });

  it("não acha o que não bate em nada", () => {
    expect(matchSkill(canto, "bateria")).toEqual({ found: false, alias: null });
  });
});

describe("highlightParts", () => {
  it("sem termo, devolve o texto inteiro sem destaque", () => {
    expect(highlightParts("Violão", "")).toEqual([{ text: "Violão", match: false }]);
  });

  it("destaca o trecho original (com acento) que bate com o termo sem acento", () => {
    expect(highlightParts("Violão de sete cordas", "violao")).toEqual([
      { text: "Violão", match: true },
      { text: " de sete cordas", match: false },
    ]);
  });

  it("destaca todas as ocorrências, sem caixa", () => {
    expect(highlightParts("Ana e Anabela", "ana")).toEqual([
      { text: "Ana", match: true },
      { text: " e ", match: false },
      { text: "Ana", match: true },
      { text: "bela", match: false },
    ]);
  });

  it("mantém letras decompostas (NFD) inteiras no trecho", () => {
    const decomposed = "Educação";
    const parts = highlightParts(decomposed, "cacao");
    expect(parts.map((p) => p.text).join("")).toBe(decomposed);
    expect(parts.find((p) => p.match)?.text).toBe("cação");
  });

  it("sem ocorrência, devolve o texto inteiro", () => {
    expect(highlightParts("Canto", "xyz")).toEqual([{ text: "Canto", match: false }]);
  });
});

describe("groupSkills", () => {
  it("agrupa na ordem em que os grupos aparecem e mantém a ordem das habilidades", () => {
    expect(groupSkills([violao, horta, canto])).toEqual([
      { category: "Música", skills: [violao, canto] },
      { category: "Conhecimento da administração pública", skills: [horta] },
    ]);
  });

  it("lista vazia, nenhum grupo", () => {
    expect(groupSkills([])).toEqual([]);
  });
});

describe("splitChosen", () => {
  it("mostra até o limite e separa o resto", () => {
    expect(splitChosen(["a", "b", "c", "d", "e", "f"], 4)).toEqual({ visible: ["a", "b", "c", "d"], hidden: ["e", "f"] });
  });

  it("dentro do limite, nada escondido", () => {
    expect(splitChosen(["a", "b"], 4)).toEqual({ visible: ["a", "b"], hidden: [] });
  });
});
