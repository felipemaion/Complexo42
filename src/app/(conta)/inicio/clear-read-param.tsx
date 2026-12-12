"use client";
import { useEffect } from "react";
import { withoutReadParam } from "./read-param";

/** Tira `?lida=` do endereço depois que o aviso aparece, sem recarregar nem mexer no histórico (replaceState). */
export function ClearReadParam() {
  useEffect(() => {
    const next = withoutReadParam(window.location.href);
    if (next !== null) window.history.replaceState(window.history.state, "", next);
  }, []);
  return null;
}
