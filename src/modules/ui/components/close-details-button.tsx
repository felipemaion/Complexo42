"use client";
// "Cancelar" de uma confirmação em <details> (#607): fecha o <details> em volta e devolve o foco ao botão que o abriu,
// para o teclado e o leitor de tela continuarem no mesmo lugar.
type Props = Readonly<{ className: string; children: React.ReactNode }>;

export function CloseDetailsButton({ className, children }: Props) {
  return (
    <button
      type="button"
      className={className}
      onClick={(event) => {
        const details = event.currentTarget.closest("details");
        if (!details) return;
        details.open = false;
        details.querySelector("summary")?.focus();
      }}
    >
      {children}
    </button>
  );
}
