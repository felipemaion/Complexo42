// A trilha da série inicial em "Minha casa" (#762, ADR 0029 §6): prazo, o que falta e um formulário por item, num
// <details>, que funciona sem JavaScript.
import { instance } from "@config/instance";
import { eraseNotice, trailDeadline, type SeriesTrail } from "@/modules/houses";
import { lookupOwn } from "@/lib/lookup-own";
import { buttonClass, cardClass, fieldClass, noticeClass, SubmitButton, textLinkClass } from "@/modules/ui";
import { shortDate } from "../coordenacao/casas/format";
import { saveSeriesItemAction } from "./series-actions";

const trail = instance.series.trail;
const text = trail.text;
type Item = SeriesTrail["items"][number];

export function SeriesTrailSection({ data, ok, error }: Readonly<{ data: SeriesTrail; ok?: string; error?: string }>) {
  const deadline = text[trailDeadline(data.dueAt, data.finalAt)];
  const failure = error ? (lookupOwn(text.errors, error) ?? text.errors.failed) : undefined;
  const done = data.items.filter((i) => i.status === "approved").length;
  return (
    <section className={cardClass()} aria-labelledby="series-trail-title" data-testid="series-trail">
      <h2 id="series-trail-title" className="text-2xl font-bold">
        {text.title}
      </h2>
      {(ok === "sent" || ok === "saved") && (
        <p role="status" className={noticeClass("success")}>
          {ok === "sent" ? text.sent : text.saved}
        </p>
      )}
      {failure && (
        <p role="alert" className={noticeClass("error")}>
          {failure}
        </p>
      )}
      <p className="text-lg">{deadline.replace("{due}", shortDate(data.dueAt)).replace("{final}", shortDate(data.finalAt))}</p>
      <p className="text-base text-ink-muted">{text.progress.replace("{done}", String(done))}</p>
      <ul className="flex flex-col divide-y divide-line">
        {Object.entries(text.items).map(([key, label]) => {
          const item = data.items.find((i) => i.item === key);
          const locked = item?.status === "delivered" || item?.status === "approved";
          const eraseAt = eraseNotice(item?.keepUntil ?? null);
          return (
            <li key={key} className="flex flex-col gap-1 py-3" data-testid={`trail-item-${key}`}>
              <p className="text-lg font-semibold">{label}</p>
              <p className="text-base text-ink-muted">{statusOf(item)}</p>
              {eraseAt && <p className="text-base">{(locked ? text.eraseSoon : text.draftEraseSoon).replace("{date}", shortDate(eraseAt))}</p>}
              {!locked && (
                <details>
                  <summary className={`${textLinkClass()} inline-flex min-h-11 cursor-pointer items-center`}>
                    {text.open}
                    <span className="sr-only">: {label}</span>
                  </summary>
                  <form action={saveSeriesItemAction} className="flex flex-col gap-3 pt-2">
                    <input type="hidden" name="item" value={key} />
                    <Fields itemKey={key} item={item} data={data} />
                    <div className="flex flex-col gap-3 sm:flex-row">
                      <SubmitButton className={buttonClass("primary", "lg")} pendingLabel={text.sending}>
                        {text.send}
                      </SubmitButton>
                      <button type="submit" name="enviar" value="nao" formNoValidate className={buttonClass("secondary", "lg")}>
                        {text.save}
                      </button>
                    </div>
                  </form>
                </details>
              )}
            </li>
          );
        })}
      </ul>
    </section>
  );
}

function statusOf(item: Item | undefined): string {
  if (!item) return text.status.todo;
  const reason = item.returnReason ? (lookupOwn(trail.returnReasons, item.returnReason) ?? "") : "";
  return text.status[item.status].replace("{reason}", reason);
}

function Fields({ itemKey, item, data }: Readonly<{ itemKey: string; item: Item | undefined; data: SeriesTrail }>) {
  if (itemKey === "networks") {
    return (
      <>
        <p className="text-base text-ink-muted">{text.networksHint}</p>
        {instance.linkChecks.networks.map((network) => (
          <label key={network.key} className="flex flex-col gap-1 font-semibold">
            {network.label}
            <input
              type="url"
              name={`link_${network.key}`}
              maxLength={300}
              placeholder="https://"
              defaultValue={data.links.find((l) => l.network === network.key)?.url ?? ""}
              className={fieldClass()}
            />
          </label>
        ))}
      </>
    );
  }
  if (itemKey === "columns") {
    return (
      <fieldset className="flex flex-col gap-1">
        <legend className="font-semibold">{text.columnsHint}</legend>
        {Object.entries(trail.columns).map(([key, label]) => (
          <label key={key} className="flex min-h-11 items-center gap-3 text-lg">
            <input type="checkbox" name="coluna" value={key} defaultChecked={item?.columns.includes(key)} className="size-5" />
            {label}
          </label>
        ))}
      </fieldset>
    );
  }
  if (itemKey === "analysis") {
    return (
      <>
        {data.videoUrl ? (
          <a href={data.videoUrl} target="_blank" rel="noopener noreferrer" className={textLinkClass()}>
            {text.video}
          </a>
        ) : (
          <p className={noticeClass("info")}>{text.noVideo}</p>
        )}
        <label className="flex flex-col gap-1 font-semibold">
          {text.analysisLabel}
          <textarea name="valor" rows={10} required maxLength={trail.analysisMax} defaultValue={item?.analysis ?? ""} className={fieldClass()} />
        </label>
        <p className="text-base text-ink-muted">{text.keepCopy}</p>
      </>
    );
  }
  return (
    <label className="flex flex-col gap-1 font-semibold">
      {text.profileReasonLabel}
      <select name="valor" required defaultValue={item?.profileReason ?? ""} className={fieldClass()}>
        <option value="" disabled>
          {instance.series.text.choose}
        </option>
        {Object.entries(trail.profileReasons).map(([key, label]) => (
          <option key={key} value={key}>
            {label}
          </option>
        ))}
      </select>
    </label>
  );
}
