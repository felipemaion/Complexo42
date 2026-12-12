"use client";
// Marca como lida só com a conversa aberta na tela (ADR 0023 §4): a renderização no servidor também acontece na
// pré-carga dos links.
import { useEffect } from "react";

export function MarkRead({ conversation, until, action }: Readonly<{ conversation: string; until: string; action: (conversation: string, until: string) => Promise<void> }>) {
  useEffect(() => {
    void action(conversation, until);
  }, [conversation, until, action]);
  return null;
}

/** Leva a tela à última mensagem, sem mexer no foco. */
export function ScrollToNewest() {
  useEffect(() => {
    document.querySelector('[data-testid="message"]:last-of-type')?.scrollIntoView({ block: "center" });
  }, []);
  return null;
}
