"use client";
// Botão "Reportar problema" (#604), no fim de toda tela logada. Só apresentação. O caminho da tela vai num campo
// escondido (sem query string); o servidor limpa de novo. Funciona sem JavaScript.
import { usePathname } from "next/navigation";
import { useActionState } from "react";
import { PROBLEM_REPORT_FIELDS, problemReportMaxLength, sanitizeRoute, type ProblemReportError, type ProblemReportState } from "../domain/problem-report";
import { buttonClass, fieldClass, noticeClass } from "@/modules/ui";

export type ReportProblemText = {
  button: string;
  label: string;
  hint: string;
  send: string;
  sending: string;
  done: string;
  errors: Record<ProblemReportError, string>;
};

type Props = { action: (state: ProblemReportState, formData: FormData) => Promise<ProblemReportState>; text: ReportProblemText };

function ReportForm({ action, text, route }: Props & { route: string }) {
  const [state, formAction, pending] = useActionState(action, { status: "idle" });
  return (
    <details className="group" open={state.status !== "idle" || undefined} data-testid="report-problem">
      <summary className={`${buttonClass("secondary")} cursor-pointer list-none`}>{text.button}</summary>
      <form action={formAction} className="mt-4 flex max-w-prose flex-col gap-3">
        {state.status === "done" && (
          <p role="status" className={noticeClass("success")}>
            {text.done}
          </p>
        )}
        {state.status === "error" && (
          <p role="alert" className={noticeClass("error")}>
            {text.errors[state.error]}
          </p>
        )}
        <input type="hidden" name={PROBLEM_REPORT_FIELDS.route} value={route} />
        <label className="flex flex-col gap-2 text-lg font-semibold">
          {text.label}
          <textarea
            name={PROBLEM_REPORT_FIELDS.message}
            required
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
  // Trocar de tela fecha o formulário e apaga a confirmação anterior.
  return <ReportForm key={pathname} route={sanitizeRoute(pathname) ?? "/"} {...props} />;
}
