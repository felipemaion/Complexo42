import type { ReactNode } from "react";
import { buttonClass } from "../domain/styles";

/**
 * "+ Criar" (B4): o formulário de criar fica recolhido, para a lista aparecer primeiro. Sem JavaScript; um envio
 * recusado volta aberto. Quem usa passa uma `key` que muda ao criar, para o formulário voltar recolhido.
 */
export function CreateDetails({ label, closeLabel, open = false, children }: Readonly<{ label: string; closeLabel: string; open?: boolean; children: ReactNode }>) {
  return (
    <details className="group min-w-0" open={open} data-testid="create">
      <summary className={`${buttonClass("secondary", "md")} w-fit cursor-pointer list-none [&::-webkit-details-marker]:hidden`}>
        <span className="group-open:hidden">
          <span aria-hidden="true">+ </span>
          {label}
        </span>
        <span className="hidden group-open:inline">
          <span aria-hidden="true">× </span>
          {closeLabel}
          <span className="sr-only">{` ${label}`}</span>
        </span>
      </summary>
      <div className="mt-3">{children}</div>
    </details>
  );
}
