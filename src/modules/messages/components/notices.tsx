// O resultado da última ação, vindo da URL: só códigos conhecidos viram texto.
import { instance } from "@config/instance";
import { lookupOwn } from "@/lib/lookup-own";
import { noticeClass } from "@/modules/ui";

export type OutcomeQuery = { ok?: string; erro?: string; min?: string };

export function Outcome({ query }: Readonly<{ query: OutcomeQuery }>) {
  const text = instance.messages;
  const done = lookupOwn(text.done, query.ok);
  const minutes = Number(query.min);
  const timed = query.erro === "rate_limited" ? text.errors.rate_limited_minutes : query.erro === "blockedNotReported" ? text.errors.blockedNotReportedMinutes : null;
  const error = timed && Number.isInteger(minutes) && minutes > 0 ? timed.replace("{minutes}", String(minutes)) : lookupOwn(text.errors, query.erro);
  return (
    <>
      {done && (
        <p role="status" className={noticeClass("success")} data-testid="message-done">
          {done}
        </p>
      )}
      {error && (
        <p role="alert" className={noticeClass("error")}>
          {error}
        </p>
      )}
    </>
  );
}
