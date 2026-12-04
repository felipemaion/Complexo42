import type { Metadata } from "next";
import Link from "next/link";
import { instance } from "@config/instance";
import { academyYears, approvedCount, cohortLabel, readOwnAcademy } from "@/modules/academy";
import { sessionHouseClient } from "@/modules/houses";
import { HOME_PATH } from "@/server/auth/routes";
import { requireUser } from "@/server/auth/session";
import { academyYearBlindIndex, decryptField, encryptField } from "@/server/crypto";
import { saveAcademyAction } from "./actions";
import { buttonClass, cardClass, noticeClass, PageShell, textLinkClass } from "@/modules/ui";

export const metadata: Metadata = { title: instance.academy.title };

const errorKeys = ["invalid", "forbidden", "failed"] as const;
type ErrorKey = (typeof errorKeys)[number];

// Coortes do programa (#397, #519): pergunta opcional, as coortes da configuração (uma por ano) e a situação da
// resposta (aguardando, confirmada ou não confirmada pela coordenação nacional). Fora do perfil público.
export default async function AcademyPage({ searchParams }: Readonly<{ searchParams: Promise<{ salvo?: string; erro?: string }> }>) {
  const user = await requireUser();
  const client = await sessionHouseClient();
  const query = await searchParams;
  const text = instance.academy;
  const read = client ? await readOwnAcademy(client, user.id, { encrypt: encryptField, decrypt: decryptField, yearBlindIndex: academyYearBlindIndex }) : { error: "failed" as const };
  const readFailed = "error" in read;
  const mine = "error" in read ? { entries: [], hmacs: [], unreadable: 0 } : read;
  const stateOf = new Map(mine.entries.map((entry) => [entry.year, entry.state]));
  const error = errorKeys.find((key): key is ErrorKey => key === query.erro);
  const answeredYes = mine.entries.length > 0;
  return (
    <PageShell width="form">
      <h1 className="text-3xl font-bold sm:text-4xl">{text.title}</h1>
      <p className="max-w-prose text-lg text-ink-muted">{text.intro}</p>
      {query.salvo === "1" && (
        <p role="status" className={noticeClass("success")}>
          {text.saved}
        </p>
      )}
      {error && (
        <p role="alert" className={noticeClass("error")}>
          {text.errors[error]}
        </p>
      )}
      {readFailed && (
        <p role="alert" className={noticeClass("error")}>
          {text.errors.failed}
        </p>
      )}
      {mine.unreadable > 0 && (
        <p role="alert" className={noticeClass("error")} data-testid="academy-unreadable">
          {text.unreadable}
        </p>
      )}
      {answeredYes && (
        <section className={cardClass()} aria-labelledby="academy-years-status">
          <h2 id="academy-years-status" className="text-xl font-bold">
            {text.yearsStatusTitle}
          </h2>
          <ul className="flex flex-col gap-2">
            {mine.entries.map((entry) => (
              <li key={entry.year} className="text-lg" data-testid="academy-year" data-year={entry.year} data-state={entry.state}>
                <strong>{cohortLabel(entry.year)}</strong>: {text.states[entry.state]}
              </li>
            ))}
          </ul>
          <p className="text-lg">
            {text.approvedCountLabel}: <strong data-testid="academy-approved-count">{approvedCount(mine.entries)}</strong>
          </p>
          <p className="text-base text-ink-muted">{text.approvedCountHint}</p>
        </section>
      )}
      <form action={saveAcademyAction} className={cardClass()}>
        <fieldset className="flex flex-col gap-3">
          <legend className="text-xl font-bold">{text.question}</legend>
          <label className="flex items-center gap-3 text-lg">
            <input type="radio" name="participou" value="sim" defaultChecked={answeredYes} className="size-6 accent-primary" />
            {text.yes}
          </label>
          <label className="flex items-center gap-3 text-lg">
            <input type="radio" name="participou" value="nao" defaultChecked={!answeredYes} className="size-6 accent-primary" />
            {text.no}
          </label>
        </fieldset>
        <fieldset className="flex flex-col gap-3">
          <legend className="text-xl font-bold">{text.yearsLegend}</legend>
          <p className="text-base text-ink-muted">{text.yearsHint}</p>
          <div className="grid grid-cols-2 gap-3 sm:grid-cols-3">
            {academyYears().map((year) => (
              <label key={year} className="flex items-center gap-3 text-lg">
                <input type="checkbox" name="anos" value={String(year)} defaultChecked={stateOf.has(year)} className="size-6 accent-primary" />
                {cohortLabel(year)}
              </label>
            ))}
          </div>
        </fieldset>
        <button type="submit" className={buttonClass("primary", "lg")}>
          {text.saveButton}
        </button>
      </form>
      <Link href={HOME_PATH} className={`${textLinkClass()} self-center`}>
        {text.backLink}
      </Link>
    </PageShell>
  );
}
