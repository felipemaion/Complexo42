"use client";
// Botão de envio de formulário com server action (#607): enquanto o envio está em curso, fica desabilitado (nada de
// clique duplo) e diz que está salvando. Volta sozinho quando a página responde, inclusive se o banco recusar.
import { useFormStatus } from "react-dom";

/** `aria-label` ou `name` (o mesmo): o nome para o leitor de tela quando o texto visível não diz sobre o que o botão age. Durante o envio vale o texto. */
type Props = Readonly<{ className: string; pendingLabel: string; name?: string; "aria-label"?: string; children: React.ReactNode }>;

export function SubmitButton({ className, pendingLabel, name, "aria-label": ariaLabel, children }: Props) {
  const { pending } = useFormStatus();
  return (
    <button type="submit" className={`${className} disabled:cursor-wait disabled:opacity-70`} disabled={pending} aria-busy={pending} aria-label={pending ? undefined : (ariaLabel ?? name)}>
      {pending ? pendingLabel : children}
    </button>
  );
}
