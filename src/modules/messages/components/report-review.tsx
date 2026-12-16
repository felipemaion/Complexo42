"use client";
// A conversa denunciada, depois de aberta com motivo (ADR 0023 §9). O texto só existe neste estado: sair da tela o
// descarta, e abrir de novo registra outra abertura.
import { useActionState } from "react";
import { buttonClass, fieldClass, noticeClass, SubmitButton } from "@/modules/ui";
import { reportReasons, type ReportReason } from "../domain/message";
import { messageTime } from "../domain/format";
import type { Opened } from "../server/reports";

type State = { status: "idle" } | Opened | { status: "error"; error: "reason" };
export type ReportReviewText = {
  openReasonLabel: string;
  openReasonChoose: string;
  openHint: string;
  open: string;
  opening: string;
  reportedMessage: string;
  noText: string;
  resolveTitle: string;
  resolveHint: string;
  outcomes: { action_taken: string; dismissed: string };
  errors: { reason: string; unavailable: string; failed: string };
};

export function ReportReview({
  report,
  names,
  reasons,
  text,
  action,
  resolveAction,
}: Readonly<{
  report: string;
  names: { reporter: string; reported: string; gone: string };
  reasons: Record<ReportReason, string>;
  text: ReportReviewText;
  action: (state: State, form: FormData) => Promise<State>;
  resolveAction: (form: FormData) => Promise<void>;
}>) {
  const [state, formAction] = useActionState(action, { status: "idle" } as State);
  if (state.status === "open") {
    return (
      <>
      <ol className="flex flex-col gap-3" data-testid="reported-conversation">
        {state.messages.map((message) => (
          <li key={message.id} className={`border-l-4 py-1 pl-3 ${message.reported ? "border-danger" : "border-line"}`} data-testid="reported-message">
            <p className="text-sm font-semibold break-words">
              {names[message.author]} · <time dateTime={message.at}>{messageTime(message.at)}</time>
            </p>
            {message.reported && <p className="text-sm font-bold">{text.reportedMessage}</p>}
            <p className={`text-base break-words whitespace-pre-wrap ${message.text === null ? "text-ink-muted italic" : ""}`}>{message.text ?? text.noText}</p>
          </li>
        ))}
      </ol>
      {/* Encerrar só depois de ler. */}
      <form action={resolveAction} className="flex flex-col gap-2 border-t border-line pt-4">
        <input type="hidden" name="denuncia" value={report} />
        <h2 className="text-xl font-bold">{text.resolveTitle}</h2>
        <p className="text-base">{text.resolveHint}</p>
        <div className="flex flex-wrap gap-3">
          {(["action_taken", "dismissed"] as const).map((outcome) => (
            <button key={outcome} type="submit" name="desfecho" value={outcome} className={buttonClass("secondary")}>
              {text.outcomes[outcome]}
            </button>
          ))}
        </div>
      </form>
      </>
    );
  }
  return (
    <form action={formAction} className="flex flex-col gap-3">
      <input type="hidden" name="denuncia" value={report} />
      <label htmlFor="motivo-abrir" className="text-base font-semibold">
        {text.openReasonLabel}
      </label>
      <select id="motivo-abrir" name="motivo" required defaultValue="" className={fieldClass()} aria-describedby="abrir-dica">
        <option value="" disabled>
          {text.openReasonChoose}
        </option>
        {reportReasons.map((reason) => (
          <option key={reason} value={reason}>
            {reasons[reason]}
          </option>
        ))}
      </select>
      <p id="abrir-dica" className="text-base">
        {text.openHint}
      </p>
      {state.status === "error" && (
        <p role="alert" className={noticeClass("error")}>
          {text.errors[state.error]}
        </p>
      )}
      <SubmitButton className={`${buttonClass("primary")} self-start`} pendingLabel={text.opening}>
        {text.open}
      </SubmitButton>
    </form>
  );
}
