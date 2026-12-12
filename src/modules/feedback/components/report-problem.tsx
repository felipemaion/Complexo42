"use client";
// Botão "Reportar problema" (#604), no fim de toda tela logada. Só apresentação. O caminho da tela vai num campo
// escondido (sem query string); o servidor limpa de novo. Funciona sem JavaScript.
import { usePathname } from "next/navigation";
import { useActionState, useState } from "react";
import { PROBLEM_REPORT_FIELDS, problemReportMaxLength, sanitizeRoute, type ProblemReportError, type ProblemReportState } from "../domain/problem-report";
import { buttonClass, fieldClass, noticeClass } from "@/modules/ui";

export type ReportProblemText = {
  button: string;
  label: string;
  hint: string;
  send: string;
  sending: string;
  done: string;
  again: string;
  /** Com `{min}`: o limite, quando se sabe quanto falta. */
  rateLimitedIn: string;
  errors: Record<ProblemReportError, string>;
};

type Props = { action: (state: ProblemReportState, formData: FormData) => Promise<ProblemReportState>; text: ReportProblemText };

function ReportForm({ action, text, route, isAgain, onAgain }: Props & { route: string; isAgain: boolean; onAgain: () => void }) {
  const [state, formAction, pending] = useActionState(action, { status: "idle" });
  // Enviado: o formulário some; fica a confirmação e o caminho para relatar outro.
  if (state.status === "done") {
    return (
      <div className="flex max-w-prose flex-col items-start gap-3" data-testid="report-problem">
        <p role="status" className={noticeClass("success")}>
          {text.done}
        </p>
        {/* O formulário some: o foco vai para cá, e não para o começo da página. */}
        <button type="button" autoFocus onClick={onAgain} className={buttonClass("secondary")}>
          {text.again}
        </button>
      </div>
    );
  }
  return (
    <details className="group" open={isAgain || state.status === "error" || undefined} data-testid="report-problem">
      <summary className={`${buttonClass("secondary")} cursor-pointer list-none`}>{text.button}</summary>
      <form action={formAction} className="mt-4 flex max-w-prose flex-col gap-3">
        {state.status === "error" && (
          <p role="alert" className={noticeClass("error")}>
            {state.retryInMinutes ? text.rateLimitedIn.replace("{min}", String(state.retryInMinutes)) : text.errors[state.error]}
          </p>
        )}
        <input type="hidden" name={PROBLEM_REPORT_FIELDS.route} value={route} />
        <label className="flex flex-col gap-2 text-lg font-semibold">
          {text.label}
          <textarea
            name={PROBLEM_REPORT_FIELDS.message}
            required
            autoFocus={isAgain}
            rows={4}
            maxLength={problemReportMaxLength}
            aria-describedby="report-problem-hint"
            defaultValue={state.status === "error" ? state.draft : ""}
            className={fieldClass()}
          />
        </label>
        <p id="report-problem-hint" className="text-base text-ink-muted">
          {text.hint}
        </p>
        <button type="submit" disabled={pending} className={buttonClass("primary")}>
          {pending ? text.sending : text.send}
        </button>
      </form>
    </details>
  );
}

export function ReportProblem(props: Props) {
  const pathname = usePathname();
  // "Relatar outro" recomeça o formulário, já aberto; trocar de tela fecha e apaga a confirmação.
  const [again, setAgain] = useState<{ path: string; round: number }>({ path: pathname, round: 0 });
  const round = again.path === pathname ? again.round : 0;
  return (
    <ReportForm key={`${pathname}#${round}`} route={sanitizeRoute(pathname) ?? "/"} isAgain={round > 0} onAgain={() => setAgain({ path: pathname, round: round + 1 })} {...props} />
  );
}
