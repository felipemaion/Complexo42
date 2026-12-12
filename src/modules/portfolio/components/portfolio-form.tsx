"use client";
// Adicionar um item ao portfólio (#70). Só apresentação; o servidor valida. Funciona sem JavaScript.
import { useActionState } from "react";
import { PORTFOLIO_FIELDS, portfolioKinds, portfolioTitleMaxLength, type PortfolioError, type PortfolioKind } from "../domain/portfolio";
import type { PortfolioState } from "../index";
import { buttonClass, cardClass, fieldClass, noticeClass } from "@/modules/ui";

export type PortfolioFormText = {
  titleLabel: string;
  linkLabel: string;
  linkHint: string;
  kindLabel: string;
  kinds: Record<PortfolioKind, string>;
  add: string;
  adding: string;
  added: string;
  newTitle: string;
  full: string;
  errors: Record<PortfolioError, string>;
};

type Props = { action: (state: PortfolioState, formData: FormData) => Promise<PortfolioState>; text: PortfolioFormText; full: boolean };

// Fica montado mesmo com os 3 itens: senão o aviso do 3º sumiria junto com o formulário.
export function PortfolioForm({ action, text, full }: Props) {
  const [state, formAction, pending] = useActionState(action, { status: "idle" });
  const draft = state.status === "error" ? state.draft : { title: "", url: "", kind: "video" };
  const field = fieldClass();
  const label = "flex flex-col gap-2 text-lg font-semibold";
  const done = state.status === "done" && (
    <p role="status" className={noticeClass("success")}>
      {text.added}
    </p>
  );
  if (full) {
    return (
      <div className="flex flex-col gap-4">
        {done}
        <p className="text-lg">{text.full}</p>
      </div>
    );
  }
  return (
    <section className={cardClass()} aria-labelledby="portfolio-novo">
      <h2 id="portfolio-novo" className="text-2xl font-bold">
        {text.newTitle}
      </h2>
      <form action={formAction} className="flex flex-col gap-4" data-testid="portfolio-form">
        {done}
        {state.status === "error" && (
          <p role="alert" className={noticeClass("error")}>
            {text.errors[state.error]}
          </p>
        )}
        <label className={label}>
          {text.titleLabel}
          <input name={PORTFOLIO_FIELDS.title} required maxLength={portfolioTitleMaxLength} defaultValue={draft.title} autoComplete="off" className={field} />
        </label>
        <label className={label}>
          {text.linkLabel}
          <input name={PORTFOLIO_FIELDS.url} required type="text" inputMode="url" autoCapitalize="none" spellCheck={false} maxLength={500} defaultValue={draft.url} autoComplete="off" aria-describedby="portfolio-link-hint" className={field} />
        </label>
        <p id="portfolio-link-hint" className="text-base text-ink-muted">
          {text.linkHint}
        </p>
        <label className={label}>
          {text.kindLabel}
          <select name={PORTFOLIO_FIELDS.kind} defaultValue={draft.kind} className={field}>
            {portfolioKinds.map((kind) => (
              <option key={kind} value={kind}>
                {text.kinds[kind]}
              </option>
            ))}
          </select>
        </label>
        <button type="submit" disabled={pending} className={buttonClass("primary", "lg")}>
          {pending ? text.adding : text.add}
        </button>
      </form>
    </section>
  );
}
