// Andamento do questionário na aba (#797, ADR 0008 §2.1): sobrevive ao recarregar e ao descarte da aba pelo celular.
// Só em sessionStorage, preso à conta e à versão do termo, com prazo. Apagado ao aceitar a casa, ao recusar o termo, se o
// servidor recusar o termo, com a casa já definida e nas telas de entrar (onde o "Sair" cai) e de conta excluída. Fechar a
// aba nem sempre apaga: o navegador pode devolver o sessionStorage ao reabrir a aba ou recuperar a sessão, e o copia ao duplicar. Com clear-draft.ts, os únicos com armazenamento no fluxo (tests/house-privacy.test.ts).
import type { Answer, Answers } from "@/modules/questionnaire";
// Direto do arquivo: pelo índice viria o zod para o navegador, e a CSP o barra (e2e/csp.spec.ts).
import { answerValues } from "@/modules/questionnaire/domain/score";
import { clearDraft, DRAFT_KEY, type DraftStore } from "./clear-draft";

export { clearDraft, tabStore } from "./clear-draft";

/** Provisório, decisão do Felipe: depois disto o andamento é descartado em vez de retomado. */
export const DRAFT_TTL_MS = 2 * 60 * 60 * 1000;
type Who = { owner: string; version: string };

export function saveDraft(store: DraftStore | null, who: Who, answers: Answers, index: number, now = Date.now()): void {
  try {
    store?.setItem(DRAFT_KEY, JSON.stringify({ ...who, answers, index, at: now }));
  } catch {
    // Cota cheia ou bloqueio: segue só na memória, como antes.
  }
}

/** O que foi guardado, se for desta conta e desta versão e fizer sentido; senão apaga. */
export function readDraft(store: DraftStore | null, who: Who, questionIds: readonly string[], now = Date.now()): { answers: Answers; index: number } | null {
  try {
    const raw = store?.getItem(DRAFT_KEY);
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
