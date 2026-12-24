"use client";

import { useEffect, useRef } from "react";

// Depois de "Ver mais", o foco vai para a primeira missão que chegou (#836): o link usado pode ter saído da tela, e o leitor
// de tela continua dali. Ao esconder, sem nada novo, vai para `fallbackId`, o link que mostra de novo. `ids` são os ids dos elementos da lista, em ordem. Sem JavaScript, a âncora do link faz esse papel.
export function FocusNew({ ids, fallbackId }: Readonly<{ ids: readonly string[]; fallbackId: string }>) {
  const known = useRef(ids);
  useEffect(() => {
    const before = new Set(known.current);
    known.current = ids;
    const added = ids.find((id) => !before.has(id));
    if (added) document.getElementById(added)?.querySelector("summary")?.focus();
    else if (ids.length < before.size && document.activeElement === document.body) document.getElementById(fallbackId)?.focus({ preventScroll: true });
  }, [ids, fallbackId]);
  return null;
}
