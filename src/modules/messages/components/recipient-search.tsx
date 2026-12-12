"use client";
// "Para quem?" (ADR 0023 §2). O nome vai por POST: não fica em URL nem em log de acesso.
import Link from "next/link";
import { useActionState } from "react";
import { buttonClass, cardClass, fieldClass, noticeClass, SubmitButton } from "@/modules/ui";
import type { Recipients } from "../server/messages";

export type SearchState = { term: string; result: Recipients | { ok: false; error: "short" } | null };

export type SearchText = {
  searchLabel: string;
  searchHint: string;
  searchButton: string;
  searching: string;
  searchShort: string;
  searchEmpty: string;
  searchMore: string;
  errors: Readonly<Record<string, string>>;
};

type Props = Readonly<{ text: SearchText; houseNames: Readonly<Record<string, string>>; action: (state: SearchState, form: FormData) => Promise<SearchState> }>;

export function RecipientSearch({ text, houseNames, action }: Props) {
  const [{ term, result }, formAction] = useActionState(action, { term: "", result: null });
  const error = result && !result.ok
    ? result.error === "short"
      ? text.searchShort
      : result.error === "rate_limited" && result.minutes
        ? text.errors.rate_limited_minutes?.replace("{minutes}", String(result.minutes))
        : text.errors[result.error]
    : null;
  return (
    <>
      <form action={formAction} className="flex flex-col gap-2" role="search">
        <label htmlFor="nome" className="text-lg font-semibold">
          {text.searchLabel}
        </label>
        <input id="nome" name="nome" type="search" autoComplete="off" maxLength={80} defaultValue={term} className={fieldClass()} aria-describedby="nome-dica" />
        <p id="nome-dica" className="text-base text-ink-muted">
          {text.searchHint}
        </p>
        <SubmitButton className={`${buttonClass("primary", "md")} self-start`} pendingLabel={text.searching}>
          {text.searchButton}
        </SubmitButton>
      </form>
      {error && (
        <p role="alert" className={noticeClass("error")}>
          {error}
        </p>
      )}
      {result?.ok && (
        <div role="status" className="flex flex-col gap-3">
          {result.people.length === 0 && <p className="text-lg">{text.searchEmpty}</p>}
          <ul className="flex flex-col gap-2">
            {result.people.map((person) => (
              <li key={person.id}>
                <Link href={`/mensagens/nova?para=${person.id}`} className={`${cardClass()} no-underline`} data-testid="recipient">
                  <span className="text-lg font-semibold break-words">{person.name}</span>
                  <span className="text-base text-ink-muted">{houseNames[person.house]}</span>
                </Link>
              </li>
            ))}
          </ul>
          {result.truncated && <p className="text-base text-ink-muted">{text.searchMore}</p>}
        </div>
      )}
    </>
  );
}
