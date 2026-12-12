"use client";
// Confirmação em dois passos (#607): o <summary> abre a explicação e some (não fica foco invisível no Tab). Ao abrir,
// o foco vai para a explicação (marcada com `data-focus-on-open`), que o leitor de tela lê; não vai para o botão de
// confirmar, para um segundo Enter não confirmar sem querer. O "Cancelar" (CloseDetailsButton) fecha e devolve o foco.
type Props = Readonly<{ summaryClassName: string; label: React.ReactNode; children: React.ReactNode }>;

export function ConfirmDetails({ summaryClassName, label, children }: Props) {
  return (
    <details
      className="group"
      onToggle={(event) => {
        const details = event.currentTarget;
        if (details.open) details.querySelector<HTMLElement>("[data-focus-on-open]")?.focus();
      }}
    >
      <summary className={`${summaryClassName} cursor-pointer list-none group-open:hidden [&::-webkit-details-marker]:hidden`}>{label}</summary>
      {children}
    </details>
  );
}
