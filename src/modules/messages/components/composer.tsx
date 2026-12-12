"use client";
// Escrever e enviar (ADR 0023). Na recusa, o rascunho continua no campo.
import { useActionState } from "react";
import { buttonClass, fieldClass, noticeClass, SubmitButton } from "@/modules/ui";
import { maxMessageLength, type MessageError } from "../domain/message";

export type SendState = { error?: "empty" | "too_long" | MessageError["error"]; minutes?: number; draft: string };

export type ComposerText = {
  fieldLabel: string;
  fieldHint: string;
  send: string;
  sending: string;
  errors: Readonly<Record<string, string>>;
};

type Props = Readonly<{ to: string; text: ComposerText; action: (state: SendState, form: FormData) => Promise<SendState> }>;

export function Composer({ to, text, action }: Props) {
  const [state, formAction] = useActionState(action, { draft: "" });
  const error = state.error === "rate_limited" && state.minutes ? text.errors.rate_limited_minutes?.replace("{minutes}", String(state.minutes)) : state.error && text.errors[state.error];
  return (
    <form action={formAction} className="flex flex-col gap-2" data-testid="composer">
      <input type="hidden" name="para" value={to} />
      <label htmlFor="texto" className="text-lg font-semibold">
        {text.fieldLabel}
      </label>
      <textarea id="texto" name="texto" rows={3} required maxLength={maxMessageLength} defaultValue={state.draft} className={fieldClass()} aria-describedby="texto-dica" />
      <p id="texto-dica" className="text-base text-ink-muted">
        {text.fieldHint.replace("{max}", String(maxMessageLength))}
      </p>
      {error && (
        <p role="alert" className={noticeClass("error")}>
          {error}
        </p>
      )}
      <SubmitButton className={`${buttonClass("primary", "lg")} self-start`} pendingLabel={text.sending}>
        {text.send}
      </SubmitButton>
    </form>
  );
}
