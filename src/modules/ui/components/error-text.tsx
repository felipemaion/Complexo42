"use client";
// Os textos da página de erro, passados pelo layout raiz (R17): a fronteira de erro roda no navegador e não precisa
// levar a configuração inteira para lá.
import { createContext, useContext } from "react";
import type { ErrorText } from "./error-screen";

const Context = createContext<ErrorText | null>(null);

export function ErrorTextProvider({ text, children }: Readonly<{ text: ErrorText; children: React.ReactNode }>) {
  return <Context.Provider value={text}>{children}</Context.Provider>;
}

export function useErrorText(): ErrorText | null {
  return useContext(Context);
}
