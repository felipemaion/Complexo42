"use client";
// Botão de envio de formulário com server action (#607): enquanto o envio está em curso, fica desabilitado (nada de
// clique duplo) e diz que está salvando. Volta sozinho quando a página responde, inclusive se o banco recusar.
import { useFormStatus } from "react-dom";

type Props = Readonly<{ className: string; pendingLabel: string; children: React.ReactNode }>;

export function SubmitButton({ className, pendingLabel, children }: Props) {
  const { pending } = useFormStatus();
  return (
    <button type="submit" className={`${className} disabled:cursor-wait disabled:opacity-70`} disabled={pending} aria-busy={pending}>
      {pending ? pendingLabel : children}
    </button>
  );
}
