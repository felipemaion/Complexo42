// Chave e limpeza do andamento do questionário (#797). SEM imports: as telas públicas (/entrar e /conta-excluida) carregam só
// este arquivo; o que vier por import (o zod, pelo índice do questionário) vai junto e a CSP o barra (e2e/csp.spec.ts).
export const DRAFT_KEY = "questionario:andamento";
export type DraftStore = Pick<Storage, "getItem" | "setItem" | "removeItem">;

/** O armazenamento da aba; nulo no servidor ou se o navegador o bloqueia. */
export function tabStore(): DraftStore | null {
  try {
    return typeof window === "undefined" ? null : window.sessionStorage;
  } catch {
    return null;
  }
}

export function clearDraft(store: DraftStore | null = tabStore()): void {
  try {
    store?.removeItem(DRAFT_KEY);
  } catch {
    // Sem armazenamento não há o que apagar.
  }
}
