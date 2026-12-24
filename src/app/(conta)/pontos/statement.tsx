// O extrato dos pontos (#32, ADR 0006): a soma por casa e os lançamentos, para a própria pessoa e para quem a acompanha.
// Sem total em destaque nem posição entre pessoas.
import Link from "next/link";
import { instance } from "@config/instance";
import type { HouseClient } from "@/modules/houses";
import { adjustReasons, canCorrect, pointsText, readPersonPoints, readPointsByHouse, type PointEntry } from "@/modules/points";
import { buttonClass, cardClass, noticeClass, SubmitButton, textLinkClass } from "@/modules/ui";
import { adjustPointsAction } from "./actions";
import { Field, inputClass } from "../tarefas/forms";

const text = instance.points;
const date = new Intl.DateTimeFormat("pt-BR", { dateStyle: "short", timeZone: "America/Sao_Paulo" });
const houseName = (key: string | null): string => (key === null ? text.statement.noHouse : (instance.houses.find((house) => house.id === key)?.name ?? key));

/** O motivo vem em minúscula, para o meio da frase ("Correção: lançado por engano"); na lista, começa com maiúscula. */
const capitalized = (value: string): string => value.charAt(0).toUpperCase() + value.slice(1);

function Entry({ entry, person }: Readonly<{ entry: PointEntry; person: string }>) {
  const title = entry.title ?? text.statement.goneTitle;
  const kind =
    entry.reason === "adjustment" && entry.adjustmentReason
      ? text.statement.adjustment.replace("{reason}", text.reasons[entry.adjustmentReason])
      : entry.reason === "course"
        ? entry.elective
          ? text.statement.elective
          : text.statement.course
        : entry.reason === "team_task"
          ? text.statement.teamTask
          : text.statement.activity;
  const about = `${title}, ${date.format(new Date(entry.createdAt))}`;
  return (
    <li className={`${cardClass()} min-w-0`} data-testid="point-entry">
      <div className="flex min-w-0 flex-wrap items-baseline justify-between gap-x-4 gap-y-1">
        <h3 className="min-w-0 text-lg font-bold break-words">{title}</h3>
        <p className="text-lg font-semibold">{pointsText(entry.points, text.unit)}</p>
      </div>
      <p className="text-base break-words text-ink-muted">
        {kind}
        {/* A tarefa de equipe não credita casa: a origem já diz tudo. */}
        {entry.reason !== "team_task" && ` · ${houseName(entry.house)}`} · {date.format(new Date(entry.createdAt))}
      </p>
      {entry.remaining !== null && entry.remaining !== entry.points && (
        <p className="text-base">{text.statement.remaining.replace("{points}", pointsText(entry.remaining, text.unit))}</p>
      )}
      {canCorrect(entry) && (
        <details className="min-w-0">
          <summary className={`${textLinkClass()} inline-flex min-h-11 cursor-pointer items-center`}>
            {text.adjust.open}
            <span className="sr-only">: {about}</span>
          </summary>
          <form action={adjustPointsAction} className="flex min-w-0 flex-col gap-3 pt-2">
            <input type="hidden" name="pessoa" value={person} />
            <input type="hidden" name="lancamento" value={entry.id} />
            <Field label={text.adjust.pointsLabel.replace("{max}", String(entry.remaining))}>
              <input type="number" name="pontos" inputMode="numeric" required min={1} max={entry.remaining ?? 1} step={1} className={inputClass} />
            </Field>
            <Field label={text.adjust.reasonLabel}>
              <select name="motivo" required defaultValue="" className={inputClass}>
                <option value="" disabled>
                  {instance.teamWork.choose}
                </option>
                {adjustReasons.map((reason) => (
                  <option key={reason} value={reason}>
                    {capitalized(text.reasons[reason])}
                  </option>
                ))}
              </select>
            </Field>
            <p className="text-base text-ink-muted">{text.adjust.hint}</p>
            <SubmitButton className={`${buttonClass("danger", "md")} self-start`} pendingLabel={instance.activities.saving} name={`${text.adjust.submit}: ${about}`}>
              {text.adjust.submit}
            </SubmitButton>
          </form>
        </details>
      )}
    </li>
  );
}

export async function PointsStatement({ client, person, before, path, empty }: Readonly<{
  client: HouseClient; person: string; before: number | null; path: string; empty: string;
}>) {
  const [houses, page] = await Promise.all([readPointsByHouse(client, person), readPersonPoints(client, person, before)]);
  if (houses === null || page === null) {
    return (
      <p role="alert" className={noticeClass("error")}>
        {text.statement.failed}
      </p>
    );
  }
  if (houses.length === 0 && page.entries.length === 0) return <p className="text-lg text-ink-muted">{empty}</p>;
  return (
    <>
      <section aria-labelledby="pontos-casas" className={`${cardClass()} min-w-0`}>
        <h2 id="pontos-casas" className="text-xl font-bold">
          {text.statement.housesTitle}
        </h2>
        <ul className="flex flex-col gap-2" data-testid="points-by-house">
          {houses.map((row) => (
            <li key={row.house ?? ""} className="text-lg break-words">
              {houseName(row.house)}: {pointsText(row.points, text.unit)}
              {row.elective !== 0 && (
                <span className="block text-base text-ink-muted">{text.statement.electivePart.replace("{points}", pointsText(row.elective, text.unit))}</span>
              )}
            </li>
          ))}
        </ul>
        <p className="text-base text-ink-muted">{text.statement.housesHint}</p>
      </section>
      <section aria-labelledby="pontos-extrato" className="flex min-w-0 flex-col gap-3">
        <h2 id="pontos-extrato" className="text-xl font-bold">
          {text.statement.entriesTitle}
        </h2>
        <ol className="flex flex-col gap-3">
          {page.entries.map((entry) => (
            <Entry key={entry.id} entry={entry} person={person} />
          ))}
        </ol>
        <div className="flex flex-wrap gap-3">
          {before !== null && (
            <Link href={path} className={buttonClass("secondary", "md")}>
              {text.statement.newest}
            </Link>
          )}
          {page.older !== null && (
            <Link href={`${path}?antes=${page.older}`} className={buttonClass("secondary", "md")}>
              {text.statement.older}
            </Link>
          )}
        </div>
      </section>
    </>
  );
}
