"use client";
// Escrever e enviar (ADR 0023). Na recusa, o rascunho continua no campo.
import { useActionState, useState } from "react";
import { buttonClass, fieldClass, noticeClass, SubmitButton } from "@/modules/ui";
import { maxMessageLength, type MessageError } from "../domain/message";

export type SendState = { error?: "empty" | "too_long" | MessageError["error"]; minutes?: number; draft: string };

export type ComposerText = {
  fieldLabel: string;
  fieldHint: string;
  fieldCount: string;
  send: string;
  sending: string;
  errors: Readonly<Record<string, string>>;
};

type Props = Readonly<{ to: string; conversation?: string; text: ComposerText; action: (state: SendState, form: FormData) => Promise<SendState> }>;

export function Composer({ to, conversation, text, action }: Props) {
  const [state, formAction] = useActionState(action, { draft: "" });
  const [value, setValue] = useState("");
  const [seen, setSeen] = useState(state);
  if (seen !== state) {
    setSeen(state);
    setValue(state.draft);
  }
  const length = [...value].length;
  const error = state.error === "rate_limited" && state.minutes ? text.errors.rate_limited_minutes?.replace("{minutes}", String(state.minutes)) : state.error && text.errors[state.error];
  return (
    <form action={formAction} className="flex flex-col gap-2" data-testid="composer">
      <input type="hidden" name="para" value={to} />
      {conversation && <input type="hidden" name="conversa" value={conversation} />}
      <label htmlFor="texto" className="text-lg font-semibold">
        {text.fieldLabel}
      </label>
      {/* Sem `maxLength` do HTML, que conta unidades UTF-16: o corte é em caracteres, como o servidor conta. */}
      <textarea
        id="texto"
        name="texto"
        rows={3}
        required
        value={value}
        onChange={(event) => {
          const typed = event.target.value;
          const characters = [...typed];
          setValue(characters.length > maxMessageLength ? characters.slice(0, maxMessageLength).join("") : typed);
        }}
        className={fieldClass()}
        aria-describedby="texto-dica"
      />
      <p id="texto-dica" className="sr-only">
        {text.fieldHint.replace("{max}", String(maxMessageLength))}
      </p>
      <p aria-hidden="true" className="self-end text-sm text-ink-muted" data-testid="composer-count">
        {text.fieldCount.replace("{count}", String(length)).replace("{max}", String(maxMessageLength))}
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
