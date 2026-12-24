// Conferir a trilha de uma pessoa (#762, ADR 0029 §6): o próximo passo, o vídeo e cada etapa. Serve à tela do líder e à da
// Nacional (#823); cada uma decide quem entra, passa as suas ações e os campos que elas leem.
import type { ReactNode } from "react";
import { instance } from "@config/instance";
import { eraseNotice, trailComplete, type SeriesTrail } from "@/modules/houses";
import { lookupOwn } from "@/lib/lookup-own";
import { buttonClass, cardClass, fieldClass, noticeClass, SubmitButton, textLinkClass } from "@/modules/ui";
import { shortDate } from "../../../../casas/format";
import { HiddenFields, type FormAction } from "./hidden-fields";

const trail = instance.series.trail;
const text = trail.text;

export type TrailActions = { readonly setSeries: FormAction; readonly setVideo: FormAction; readonly review: FormAction };

export function TrailReview({
  name,
  level,
  data,
  query,
  hidden,
  actions,
}: Readonly<{ name: string; level: string; data: SeriesTrail | null; query: { ok?: string; erro?: string }; hidden: Readonly<Record<string, string>>; actions: TrailActions }>) {
  const [first, next] = instance.series.levels;
  const inTrail = level === first?.key;
  // Depois da primeira série não há o que conferir: ficam as etapas confirmadas, com os links guardados.
  const items = data?.items.filter((item) => inTrail || item.status === "approved") ?? [];
  const failure = query.erro ? (lookupOwn(text.errors, query.erro) ?? text.errors.failed) : undefined;
  return (
    <>
      <h1 className="text-3xl font-bold sm:text-4xl">{text.leaderTitle.replace("{name}", name)}</h1>
      {(query.ok === "1" || query.ok === "video") && (
        <p role="status" className={noticeClass("success")}>
          {query.ok === "video" ? text.videoSaved : text.reviewed}
        </p>
      )}
      {failure && (
        <p role="alert" className={noticeClass("error")}>
          {failure}
        </p>
      )}
      {/* O próximo passo, sem voltar à lista. Quem decide se pode é o banco. */}
      {data && inTrail && next && trailComplete(data.items) && (
        <section className={cardClass()} aria-labelledby="trail-complete" data-testid="trail-complete">
          <h2 id="trail-complete" className="text-2xl font-bold">
            {text.complete}
          </h2>
          <p className="text-lg">{text.completeHint.replace("{name}", name)}</p>
          <form action={actions.setSeries}>
            <HiddenFields fields={hidden} />
            <input type="hidden" name="mudanca" value={`${next.key}|trail_done`} />
            <SubmitButton className={buttonClass("primary", "lg")} pendingLabel={text.sending}>
              {text.promote.replace("{series}", next.name)}
            </SubmitButton>
          </form>
        </section>
      )}
      {data && inTrail && (
        <form action={actions.setVideo} className={cardClass()}>
          <HiddenFields fields={hidden} />
          <label className="flex flex-col gap-1 font-semibold">
            {text.videoField}
            <input type="url" name="video" maxLength={300} placeholder="https://" defaultValue={data.videoUrl ?? ""} className={fieldClass()} />
          </label>
          <SubmitButton className={`${buttonClass("secondary", "lg")} self-start`} pendingLabel={text.sending}>
            {text.videoSave}
          </SubmitButton>
        </form>
      )}
      {data === null || items.length === 0 ? (
        <p className={noticeClass("info")}>{data === null ? text.unavailable : text.nothing}</p>
      ) : (
        items.map((item) => (
          <section key={item.item} className={cardClass()} data-testid={`review-${item.item}`}>
            <h2 className="text-2xl font-bold">{lookupOwn(text.items, item.item)}</h2>
            <p className="text-base text-ink-muted">
              {item.status === "delivered" ? text.toConfirm : text.status[item.status].replace("{reason}", item.returnReason ? (lookupOwn(trail.returnReasons, item.returnReason) ?? "") : "")}
            </p>
            {item.status === "delivered" && eraseNotice(item.keepUntil) && <p className="text-base font-semibold">{text.reviewBy.replace("{date}", shortDate(item.keepUntil!))}</p>}
            {item.item === "networks" && item.status === "approved" && data.links.length > 0 && <p className="text-base text-ink-muted">{text.linksKept}</p>}
            {item.item === "networks" && (
              <ul className="flex flex-col gap-1">
                {data.links.map((link) => (
                  <li key={link.network}>
                    {instance.linkChecks.networks.find((n) => n.key === link.network)?.label}:{" "}
                    {link.url ? (
                      <a href={link.url} target="_blank" rel="noopener noreferrer" className={`${textLinkClass()} break-all`}>
                        {link.url}
                      </a>
                    ) : (
                      text.unreadable
                    )}
                  </li>
                ))}
              </ul>
            )}
            {item.columns.length > 0 && <p className="text-lg">{item.columns.map((c) => lookupOwn(trail.columns, c)).join(", ")}</p>}
            {item.analysis && <p className="max-w-prose text-lg whitespace-pre-wrap">{item.analysis}</p>}
            {item.profileReason && <p className="text-lg">{lookupOwn(trail.profileReasons, item.profileReason)}</p>}
            {item.status === "delivered" && (
              <div className="flex flex-col gap-3 sm:flex-row sm:items-end sm:justify-between">
                <ReviewForm action={actions.review} hidden={{ ...hidden, item: item.item }}>
                  <SubmitButton className={buttonClass("primary", "lg")} pendingLabel={text.sending}>
                    {text.confirm}
                  </SubmitButton>
                </ReviewForm>
                <ReviewForm action={actions.review} hidden={{ ...hidden, item: item.item }}>
                  <label className="flex flex-col gap-1 font-semibold">
                    {text.returnLabel}
                    <select name="motivo" required defaultValue="" className={fieldClass()}>
                      <option value="" disabled>
                        {instance.series.text.choose}
                      </option>
                      {Object.entries(trail.returnReasons).map(([key, label]) => (
                        <option key={key} value={key}>
                          {label}
                        </option>
                      ))}
                    </select>
                  </label>
                  <SubmitButton className={buttonClass("secondary", "lg")} pendingLabel={text.sending}>
                    {text.returnButton}
                  </SubmitButton>
                </ReviewForm>
              </div>
            )}
          </section>
        ))
      )}
    </>
  );
}

function ReviewForm({ action, hidden, children }: Readonly<{ action: FormAction; hidden: Readonly<Record<string, string>>; children: ReactNode }>) {
  return (
    <form action={action} className="flex flex-col gap-2">
      <HiddenFields fields={hidden} />
      {children}
    </form>
  );
}
