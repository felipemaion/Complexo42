"use client";

import { useSyncExternalStore, type ComponentProps } from "react";

const noSubscription = () => () => {};

/**
 * Formulário GET que filtra assim que a escolha muda (#627). Sem JavaScript, vale o botão de enviar, e o aviso de que a
 * escolha já filtra (WCAG 3.2.2) não aparece.
 */
export function FilterForm({ children, hint, ...props }: Readonly<ComponentProps<"form"> & { hint: string }>) {
  const hydrated = useSyncExternalStore(noSubscription, () => true, () => false);
  return (
    <form {...props} method="get" onChange={(event) => event.currentTarget.requestSubmit()}>
      {hydrated && <p className="w-full text-base text-ink-muted">{hint}</p>}
      {children}
    </form>
  );
}
