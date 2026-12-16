"use client";
// Atualiza a conversa aberta e a caixa de entrada (ADR 0023). `router.refresh` refaz só o que veio do servidor: o
// rascunho, os painéis abertos e a rolagem ficam. Só pede quando a consulta leve diz que mudou.
import { useRouter } from "next/navigation";
import { useRef, useState } from "react";
import { readPoll, useVisiblePolling } from "@/modules/ui";
import { hasNewIncoming, type Pulse } from "../domain/pulse";

type Props = Readonly<{
  /** O pulso do que está na tela. */
  shown: Pulse;
  /** De onde vem o pulso de agora. */
  url: string;
  /** O que o leitor de tela ouve quando chega mensagem aqui; a caixa de entrada deixa isso com o menu. */
  announce?: string;
}>;

export function LiveRefresh({ shown, url, announce }: Props) {
  const router = useRouter();
  const [said, setSaid] = useState("");
  const asked = useRef<{ shown: string; got: string } | null>(null);
  useVisiblePolling(async () => {
    const pulse = ((await readPoll(url)) as { pulse: Pulse | null } | null)?.pulse;
    // A aba pode ter sido escondida no meio do caminho: aí nada se marca como lido sem ninguém ver.
    if (!pulse || document.visibilityState !== "visible") return;
    setSaid(announce && hasNewIncoming(shown, pulse) ? announce : "");
    if (pulse.version === shown.version) return;
    // Se a tela refeita continuar diferente da consulta, não pede de novo a mesma coisa a cada volta.
    if (asked.current?.shown === shown.version && asked.current.got === pulse.version) return;
    asked.current = { shown: shown.version, got: pulse.version };
    router.refresh();
  });
  return announce ? (
    <p aria-live="polite" className="sr-only" data-testid="new-message-notice">
      {said}
    </p>
  ) : null;
}
