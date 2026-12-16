"use client";
// Envio recusado não apaga o que foi digitado (#671). Com JavaScript, o envio é interceptado e a recusa volta como código,
// sem recarregar; os campos ficam como estavam. Sem JavaScript, vale o `action` do formulário, que redireciona.
import { startTransition, useState } from "react";
import type { WorkError } from "@/modules/team-work";
import { noticeClass } from "@/modules/ui";
import { keptWorkAction, workAction } from "./actions";

type Props = Readonly<{ errors: Record<WorkError, string>; className: string; label?: string; children: React.ReactNode }>;

export function KeptForm({ errors, className, label, children }: Props) {
  const [error, setError] = useState<WorkError | null>(null);
  const submit = (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const data = new FormData(event.currentTarget);
    setError(null);
    startTransition(async () => {
      const refused = await keptWorkAction(data);
      if (refused) setError(refused.error);
    });
  };
  return (
    <form action={workAction} onSubmit={submit} aria-label={label} className={className}>
      {children}
      {error && (
        <p role="alert" className={noticeClass("error")}>
          {errors[error]}
        </p>
      )}
    </form>
  );
}
