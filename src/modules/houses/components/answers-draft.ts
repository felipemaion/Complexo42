// Andamento do questionário na aba (#797, ADR 0008 §2.1): sobrevive ao recarregar e ao descarte da aba pelo celular.
// Só em sessionStorage (some ao fechar a aba), preso à conta e à versão do termo; apagado ao aceitar a casa, ao recusar o
// termo e na tela de entrar (onde o "Sair" cai). Único arquivo com armazenamento no fluxo (tests/house-privacy.test.ts).
import type { Answer, Answers } from "@/modules/questionnaire";

const KEY = "questionario:andamento";
type Store = Pick<Storage, "getItem" | "setItem" | "removeItem">;
type Who = { owner: string; version: string };

/** O armazenamento da aba; nulo no servidor ou se o navegador o bloqueia. */
export function tabStore(): Store | null {
  try {
    return typeof window === "undefined" ? null : window.sessionStorage;
  } catch {
    return null;
  }
}

export function clearDraft(store: Store | null = tabStore()): void {
  try {
    store?.removeItem(KEY);
  } catch {
    // Sem armazenamento não há o que apagar.
  }
}

export function saveDraft(store: Store | null, who: Who, answers: Answers, index: number): void {
  try {
    store?.setItem(KEY, JSON.stringify({ ...who, answers, index }));
  } catch {
    // Cota cheia ou bloqueio: segue só na memória, como antes.
  }
}

/** O que foi guardado, se for desta conta e desta versão e fizer sentido; senão apaga. */
export function readDraft(store: Store | null, who: Who, questionIds: readonly string[]): { answers: Answers; index: number } | null {
  try {
    const raw = store?.getItem(KEY);
    if (!raw) return null;
    const saved = JSON.parse(raw) as { owner?: unknown; version?: unknown; answers?: Record<string, unknown>; index?: unknown };
    const entries = Object.entries(saved.answers ?? {});
    const index = saved.index;
    const valid =
      saved.owner === who.owner &&
      saved.version === who.version &&
      entries.every(([id, value]) => questionIds.includes(id) && Number.isInteger(value) && value !== 0 && Math.abs(value as number) <= 3) &&
      typeof index === "number" &&
      Number.isInteger(index) &&
      index >= 0 &&
      index < questionIds.length &&
      questionIds.slice(0, index).every((id) => saved.answers?.[id] !== undefined);
    if (valid) return { answers: Object.fromEntries(entries) as Record<string, Answer>, index };
  } catch {
    // Conteúdo ilegível: apaga abaixo.
  }
  clearDraft(store);
  return null;
}
