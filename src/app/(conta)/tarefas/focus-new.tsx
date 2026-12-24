"use client";

import { useEffect, useRef } from "react";

// Depois de "Ver mais", o foco vai para a primeira missão ou tarefa que chegou (#836, #847): o link usado pode ter saído da tela, e o leitor
// de tela continua dali. Ao esconder, sem nada novo, vai para `fallbackId`, o link que mostra de novo. `ids` são os ids dos elementos da lista, em ordem. Sem JavaScript, a âncora do link faz esse papel.
// `size`: quantas a pessoa pediu. Com ele, o foco só anda quando esse número cresce: a lista também muda ao aprovar, criar ou filtrar.
export function FocusNew({ ids, fallbackId, size }: Readonly<{ ids: readonly string[]; fallbackId?: string; size?: number }>) {
  const known = useRef(ids);
  const knownSize = useRef(size);
  useEffect(() => {
    const before = new Set(known.current);
    known.current = ids;
    const grew = size === undefined || size > (knownSize.current ?? 0);
    knownSize.current = size;
    if (!grew) return;
    const added = ids.find((id) => !before.has(id));
    if (added) document.getElementById(added)?.querySelector<HTMLElement>("summary, a")?.focus();
    else if (fallbackId && ids.length < before.size && document.activeElement === document.body) document.getElementById(fallbackId)?.focus({ preventScroll: true });
  }, [ids, fallbackId, size]);
  return null;
}
