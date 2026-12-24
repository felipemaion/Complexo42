"use client";

import { useEffect } from "react";

/** Até aqui o painel ocupa a tela toda (o `lg` do Tailwind começa em 1024 px). */
const FULL_SCREEN = "(max-width: 1023.98px)";
/** O `h1` da aba Tarefas: recebe o foco quando o cartão não está mais na lista. */
export const LIST_TITLE_ID = "tarefas-titulo";

const focusOn = (element: HTMLElement | null | undefined) => element?.focus({ preventScroll: true });
/** O elemento que tinha o foco saiu da tela. Se a pessoa já está em outro lugar, o foco é dela. */
const isFocusLost = () => document.activeElement === null || document.activeElement === document.body;

// O foco acompanha o painel, para o leitor de tela anunciar onde a pessoa está e o Tab seguir dali (revisão do #840):
// - ao abrir, vai para o título; no celular, em que o painel é a tela, começa do topo;
// - depois de uma ação que tira o botão da tela ("Iniciar"), volta ao título;
// - ao fechar, vai para o link de `returnTo` (o título do cartão ou "Nova tarefa") ou, sem o cartão, para o título da lista.
// Sem JavaScript, a página recarrega e já começa do topo.
export function PanelFocus({ titleId, returnTo }: Readonly<{ titleId: string; returnTo: string }>) {
  useEffect(() => {
    focusOn(document.getElementById(titleId));
    if (window.matchMedia(FULL_SCREEN).matches) window.scrollTo(0, 0);
    return () => {
      if (!isFocusLost()) return;
      const origin = document.getElementById(returnTo);
      focusOn(origin?.matches("a") ? origin : (origin?.querySelector<HTMLElement>("h3 a") ?? document.getElementById(LIST_TITLE_ID)));
    };
  }, [titleId, returnTo]);
  // Sem dependências de propósito: roda a cada resposta do servidor, que é quando o botão usado pode sumir.
  useEffect(() => {
    if (isFocusLost()) focusOn(document.getElementById(titleId));
  });
  return null;
}
