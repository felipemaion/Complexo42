"use client";
// Marca como lida só com a conversa aberta na tela (ADR 0023 §4): a renderização no servidor também acontece na
// pré-carga dos links.
import { useEffect, useState } from "react";

export function MarkRead({ conversation, until, action }: Readonly<{ conversation: string; until: string; action: (conversation: string, until: string) => Promise<void> }>) {
  useEffect(() => {
    void action(conversation, until);
  }, [conversation, until, action]);
  return null;
}

/** Leva a tela à última mensagem, sem mexer no foco. */
export function ScrollToNewest({ when }: Readonly<{ when: boolean }>) {
  // Decidido na abertura: a mensagem que chega depois não leva a tela embora de onde a pessoa está.
  const [onOpen] = useState(when);
  useEffect(() => {
    if (onOpen) document.querySelector('[data-testid="message"]:last-of-type')?.scrollIntoView({ block: "center" });
  }, [onOpen]);
  return null;
}
