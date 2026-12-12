"use client";
// Botão de envio de formulário com server action (#607): enquanto o envio está em curso, fica desabilitado (nada de
// clique duplo) e diz que está salvando. Volta sozinho quando a página responde, inclusive se o banco recusar.
import { useFormStatus } from "react-dom";

/** `aria-label`: o nome do botão quando o texto visível se repete na lista (ex.: "Recusar: Fulana"). */
type Props = Readonly<{ className: string; pendingLabel: string; children: React.ReactNode; "aria-label"?: string }>;

export function SubmitButton({ className, pendingLabel, children, "aria-label": ariaLabel }: Props) {
  const { pending } = useFormStatus();
  return (
    <button type="submit" className={`${className} disabled:cursor-wait disabled:opacity-70`} disabled={pending} aria-busy={pending} aria-label={ariaLabel}>
      {pending ? pendingLabel : children}
    </button>
  );
}
