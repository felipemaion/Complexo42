"use client";

import { useState } from "react";

/**
 * "Usar os do meu perfil" (#742, ADR 0027 §2): copia, só no navegador, os links do próprio perfil para os campos das
 * redes pedidas. Nada é enviado sem a pessoa apertar o botão de envio.
 */
export function UseProfileLinks({ formId, links, label, done, className }: Readonly<{
  formId: string; links: Readonly<Record<string, string>>; label: string; done: string; className: string;
}>) {
  const [filled, setFilled] = useState(false);
  return (
    <div className="flex flex-col gap-2">
      <button
        type="button"
        className={`${className} self-start`}
        onClick={() => {
          for (const [network, url] of Object.entries(links)) {
            const field = document.getElementById(`${formId}-${network}`);
            if (field instanceof HTMLInputElement) field.value = url;
          }
          setFilled(true);
        }}
      >
        {label}
      </button>
      <p role="status" className="text-base text-ink-muted">
        {filled ? done : ""}
      </p>
    </div>
  );
}
