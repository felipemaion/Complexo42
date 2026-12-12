// O resultado da última ação, vindo da URL: só códigos conhecidos viram texto.
import { instance } from "@config/instance";
import { lookupOwn } from "@/lib/lookup-own";
import { noticeClass } from "@/modules/ui";

export type OutcomeQuery = { ok?: string; erro?: string; min?: string };

export function Outcome({ query }: Readonly<{ query: OutcomeQuery }>) {
  const text = instance.messages;
  const done = lookupOwn(text.done, query.ok);
  const minutes = Number(query.min);
  const error =
    query.erro === "rate_limited" && Number.isInteger(minutes) && minutes > 0
      ? text.errors.rate_limited_minutes.replace("{minutes}", String(minutes))
      : lookupOwn(text.errors, query.erro);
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
