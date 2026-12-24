"use client";

import { useEffect } from "react";

/** Até aqui o painel ocupa a tela toda (o `lg` do Tailwind começa em 1024 px). */
const FULL_SCREEN = "(max-width: 1023.98px)";

// Ao abrir uma tarefa (ou trocar de tarefa), o foco vai para o título do painel: o leitor de tela o anuncia e o Tab segue
// dali. No computador a lista não sai do lugar; no celular, em que o painel é a tela, começa do topo. Sem JavaScript, a
// página recarrega e já começa do topo.
export function PanelFocus({ titleId, task }: Readonly<{ titleId: string; task: string }>) {
  useEffect(() => {
    document.getElementById(titleId)?.focus({ preventScroll: true });
    if (window.matchMedia(FULL_SCREEN).matches) window.scrollTo(0, 0);
  }, [titleId, task]);
  return null;
}
