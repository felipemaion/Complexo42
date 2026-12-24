// A trilha da série inicial em "Minha casa" (#762, ADR 0029 §6): prazo, o que falta e um formulário por item, num
// <details>, que funciona sem JavaScript.
import { instance } from "@config/instance";
import { confirmedSteps, eraseNotice, trailDeadline, type SeriesTrail } from "@/modules/houses";
import { lookupOwn } from "@/lib/lookup-own";
import { cardClass, noticeClass } from "@/modules/ui";
import { shortDate } from "../coordenacao/casas/format";
import { saveSeriesItemAction } from "./series-actions";
import { SeriesTrailForm, type TrailValues } from "./series-trail-form";

const trail = instance.series.trail;
const text = trail.text;
type Item = SeriesTrail["items"][number];

const choices = (labels: Readonly<Record<string, string>>) => Object.entries(labels).map(([key, label]) => ({ key, label }));
const networks = instance.linkChecks.networks.map(({ key, label }) => ({ key, label }));
const { send, save, sending, networksHint, columnsHint, video, noVideo, analysisLabel, keepCopy, profileReasonLabel } = text;
const formText = { send, save, sending, networksHint, columnsHint, video, noVideo, analysisLabel, keepCopy, profileReasonLabel };

function savedValues(item: Item | undefined, data: SeriesTrail): TrailValues {
  return {
    links: Object.fromEntries(data.links.map((l) => [l.network, l.url ?? ""])),
    columns: item?.columns ?? [],
    text: item?.analysis ?? item?.profileReason ?? "",
  };
}

export function SeriesTrailSection({ data, ok, step }: Readonly<{ data: SeriesTrail; ok?: string; step?: string }>) {
  const deadline = text[trailDeadline(data.dueAt, data.finalAt)];
  return (
    <section className={cardClass()} aria-labelledby="series-trail-title" data-testid="series-trail">
      <h2 id="series-trail-title" className="text-2xl font-bold">
        {text.title}
      </h2>
      <p className="text-lg">{deadline.replace("{due}", shortDate(data.dueAt)).replace("{final}", shortDate(data.finalAt))}</p>
      <p className="text-base text-ink-muted">{text.progress.replace("{done}", String(confirmedSteps(data.items)))}</p>
      <ul className="flex flex-col divide-y divide-line">
        {Object.entries(text.items).map(([key, label]) => {
          const item = data.items.find((i) => i.item === key);
          const locked = item?.status === "delivered" || item?.status === "approved";
          const eraseAt = eraseNotice(item?.keepUntil ?? null);
          const saved = savedValues(item, data);
          // O aviso fica na etapa que a pessoa acabou de salvar ou enviar.
          const done = step === key && (ok === "sent" || ok === "saved") ? text[ok] : null;
          return (
            <li key={key} className="flex flex-col gap-1 py-3" data-testid={`trail-item-${key}`}>
              <p className="text-lg font-semibold">{label}</p>
              {item?.status === "returned" ? (
                <p className={noticeClass("warning")} data-testid="trail-returned">
                  <strong>{statusOf(item)}</strong> {text.fixHint}
                </p>
              ) : (
                <p className="text-base text-ink-muted">{statusOf(item)}</p>
              )}
              {locked && done && (
                <p role="status" className={noticeClass("success")}>
                  {done}
                </p>
              )}
              {eraseAt && <p className="text-base">{(locked ? text.eraseSoon : text.draftEraseSoon).replace("{date}", shortDate(eraseAt))}</p>}
              {!locked && (
                // A chave refaz o formulário quando o que está salvo muda: some o erro da tentativa anterior.
                <SeriesTrailForm
                  key={JSON.stringify([item?.status, saved])}
                  itemKey={key}
                  label={label}
                  open={item?.status === "returned" ? text.fix : text.open}
                  done={done}
                  saved={saved}
                  videoUrl={data.videoUrl}
                  networks={networks}
                  columns={choices(trail.columns)}
                  reasons={choices(trail.profileReasons)}
                  analysisMax={trail.analysisMax}
                  choose={instance.series.text.choose}
                  text={formText}
                  action={saveSeriesItemAction}
                />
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
