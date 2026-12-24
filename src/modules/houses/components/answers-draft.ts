// Andamento do questionário na aba (#797, ADR 0008 §2.1): sobrevive ao recarregar e ao descarte da aba pelo celular.
// Só em sessionStorage, preso à conta e à versão do termo, com prazo. Apagado ao aceitar a casa, ao recusar o termo, se o
// servidor recusar o termo, com a casa já definida e nas telas de entrar (onde o "Sair" cai) e de conta excluída. Fechar a
// aba nem sempre apaga: o navegador pode devolver o sessionStorage ao reabrir a aba ou recuperar a sessão, e o copia ao duplicar. Único arquivo com armazenamento no fluxo (tests/house-privacy.test.ts).
import { answerValues, type Answer, type Answers } from "@/modules/questionnaire";

const KEY = "questionario:andamento";
/** Provisório, decisão do Felipe: depois disto o andamento é descartado em vez de retomado. */
export const DRAFT_TTL_MS = 2 * 60 * 60 * 1000;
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

export function saveDraft(store: Store | null, who: Who, answers: Answers, index: number, now = Date.now()): void {
  try {
    store?.setItem(KEY, JSON.stringify({ ...who, answers, index, at: now }));
  } catch {
    // Cota cheia ou bloqueio: segue só na memória, como antes.
  }
}

/** O que foi guardado, se for desta conta e desta versão e fizer sentido; senão apaga. */
export function readDraft(store: Store | null, who: Who, questionIds: readonly string[], now = Date.now()): { answers: Answers; index: number } | null {
  try {
    const raw = store?.getItem(KEY);
    if (!raw) return null;
    const saved = JSON.parse(raw) as { owner?: unknown; version?: unknown; answers?: Record<string, unknown>; index?: unknown; at?: unknown };
    const entries = Object.entries(saved.answers ?? {});
    const index = saved.index;
    const valid =
      saved.owner === who.owner &&
      saved.version === who.version &&
      typeof saved.at === "number" &&
      now - saved.at <= DRAFT_TTL_MS &&
      entries.every(([id, value]) => questionIds.includes(id) && (answerValues as readonly unknown[]).includes(value)) &&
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
