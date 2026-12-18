"use client";

import { useEffect } from "react";

/**
 * Abre os <details> em volta do elemento da âncora e devolve o elemento. Usa `getElementById`, sem seletor, e ignora
 * âncora vazia ou inválida.
 */
export function openAround(hash: string): HTMLElement | null {
  let id: string;
  try {
    id = decodeURIComponent(hash.replace(/^#/, ""));
  } catch {
    return null;
  }
  const target = id === "" ? null : document.getElementById(id);
  let details = target?.closest("details") ?? null;
  while (details) {
    details.open = true;
    details = details.parentElement?.closest("details") ?? null;
  }
  return target;
}

// O Safari não abre sozinho o <details> recolhido quando o link aponta para algo dentro dele (#730), como as tarefas
// recolhidas na tela da equipe, alvo dos links do cronograma e da lista. Abre no carregamento e quando a âncora muda, e
// leva a tela até o alvo, que antes estava escondido.
export function OpenHashTarget() {
  useEffect(() => {
    const open = () => openAround(window.location.hash)?.scrollIntoView();
    open();
    window.addEventListener("hashchange", open);
    return () => window.removeEventListener("hashchange", open);
  }, []);
  return null;
}
