import { describe, expect, it } from "vitest";
import { answerValues } from "@/modules/questionnaire";
import { clearDraft, readDraft, saveDraft } from "./answers-draft";

const ids = ["i1", "i2", "i3"];
const who = { owner: "u1", version: "termo-1" };
function store(initial: Record<string, string> = {}) {
  const data = new Map(Object.entries(initial));
  return {
    data,
    getItem: (k: string) => data.get(k) ?? null,
    setItem: (k: string, v: string) => void data.set(k, v),
    removeItem: (k: string) => void data.delete(k),
  };
}

describe("andamento do questionário na aba (#797)", () => {
  it("grava e devolve as respostas e a pergunta", () => {
    const s = store();
    saveDraft(s, who, { i1: 5, i2: -3 } as const, 1);
    expect(readDraft(s, who, ids)).toEqual({ answers: { i1: 5, i2: -3 }, index: 1 });
  });

  it.each([...answerValues])("retoma a resposta %i da escala", (value) => {
    const s = store();
    saveDraft(s, who, { i1: value }, 0);
    expect(readDraft(s, who, ids)).toEqual({ answers: { i1: value }, index: 0 });
  });

  it("não vence por tempo (decisão 2.20b): rascunho antigo ainda é retomado", () => {
    const s = store({ "questionario:andamento": JSON.stringify({ ...who, answers: { i1: 3 }, index: 0 }) });
    expect(readDraft(s, who, ids)).toEqual({ answers: { i1: 3 }, index: 0 });
  });

  it.each([
    [{ ...who, owner: "outra" }],
    [{ ...who, version: "termo-2" }],
  ])("de outra conta ou de outra versão é apagado, não devolvido (%j)", (other) => {
    const s = store();
    saveDraft(s, who, { i1: 3 }, 0);
    expect(readDraft(s, other, ids)).toBeNull();
    expect(s.data.size).toBe(0);
  });

  it.each([
    ["não é json", "{"],
    ["pergunta inexistente", JSON.stringify({ ...who, answers: { x: 2 }, index: 0 })],
    ["valor fora da escala", JSON.stringify({ ...who, answers: { i1: 2 }, index: 0 })],
    ["índice fora", JSON.stringify({ ...who, answers: { i1: 3 }, index: 9 })],
    ["pula pergunta sem resposta", JSON.stringify({ ...who, answers: { i1: 3 }, index: 2 })],
  ])("entrada inválida (%s) é apagada", (_label, raw) => {
    const s = store();
    saveDraft(s, who, { i1: 3 }, 0);
    s.data.set([...s.data.keys()][0]!, raw);
    expect(readDraft(s, who, ids)).toBeNull();
    expect(s.data.size).toBe(0);
  });

  it("apaga; armazenamento bloqueado ou ausente não quebra a tela", () => {
    const s = store();
    saveDraft(s, who, { i1: 3 }, 0);
    clearDraft(s);
    expect(s.data.size).toBe(0);
    const broken = { getItem: () => { throw new Error("x"); }, setItem: () => { throw new Error("x"); }, removeItem: () => { throw new Error("x"); } };
    expect(() => { saveDraft(broken, who, { i1: 3 }, 0); clearDraft(broken); clearDraft(null); }).not.toThrow();
    expect(readDraft(broken, who, ids)).toBeNull();
    expect(readDraft(null, who, ids)).toBeNull();
  });
});
