"use client";
// Envio recusado não apaga o que foi digitado (#671). Com JavaScript, o envio é interceptado e a recusa volta como código,
// sem recarregar; os campos ficam como estavam. Sem JavaScript, vale o `action` do formulário, que redireciona.
import { unstable_rethrow } from "next/navigation";
import { createContext, useContext, useRef, useState, useTransition } from "react";
import type { WorkError } from "@/modules/team-work";
import { noticeClass } from "@/modules/ui";
import { keptWorkAction, workAction } from "./actions";

const Pending = createContext(false);

type Props = Readonly<{
  errors: Record<WorkError, string>; className: string; label?: string; children: React.ReactNode;
  /** As actions do formulário; por padrão, as das missões. Os modelos (ADR 0025) passam as suas. */
  action?: (data: FormData) => Promise<void>; keptAction?: (data: FormData) => Promise<{ error: WorkError } | undefined>;
}>;

export function KeptForm({ errors, className, label, children, action = workAction, keptAction = keptWorkAction }: Props) {
  const [error, setError] = useState<WorkError | null>(null);
  const [pending, startTransition] = useTransition();
  // Segura o segundo toque que chegue antes de o botão travar na tela (#684).
  const sending = useRef(false);
  const submit = (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (sending.current) return;
    sending.current = true;
    const data = new FormData(event.currentTarget);
    setError(null);
    startTransition(async () => {
      try {
        const refused = await keptAction(data);
        if (refused) setError(refused.error);
      } catch (thrown) {
        // O redirecionamento do sucesso segue para o Next; o resto é falha de rede ou do servidor.
        unstable_rethrow(thrown);
        setError("failed");
      } finally {
        sending.current = false;
      }
    });
  };
  return (
    <form action={action} onSubmit={submit} aria-label={label} className={className}>
      <Pending.Provider value={pending}>{children}</Pending.Provider>
      {error && (
        <p role="alert" className={noticeClass("error")}>
          {errors[error]}
        </p>
      )}
    </form>
  );
}

/** O salvar de um `KeptForm`: trava e avisa enquanto envia (o `useFormStatus` não vê o envio pelo `onSubmit`). */
export function KeptSubmit({ className, pendingLabel, children }: Readonly<{ className: string; pendingLabel: string; children: React.ReactNode }>) {
  const pending = useContext(Pending);
  return (
    <button type="submit" className={`${className} disabled:cursor-wait disabled:opacity-70`} disabled={pending} aria-busy={pending}>
      {pending ? pendingLabel : children}
    </button>
  );
}
