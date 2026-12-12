import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { instance } from "@config/instance";
import {
  canReadProblemReports,
  parseQueueQuery,
  problemReportPeriods,
  PROBLEM_REPORTS_PATH,
  queueHref,
  QUEUE_STATUS_WORDS,
  readProblemReportQueue,
  type FeedbackClient,
} from "@/modules/feedback";
import { requireUserClient } from "@/server/auth/session";
import { buttonClass, cardClass, fieldClass, noticeClass, PageShell, textLinkClass } from "@/modules/ui";
import { FilterForm } from "@/modules/feedback/components/filter-form";
import { setProblemReportStatusAction } from "./actions";

export const metadata: Metadata = { title: instance.problemReport.queue.title };

const dateTime = new Intl.DateTimeFormat("pt-BR", { dateStyle: "short", timeStyle: "short", timeZone: "America/Sao_Paulo" });

// Fila de triagem (#604): só o tech_admin. Quem não é vê "não encontrada"; a RLS é quem protege os dados.
export default async function ProblemReportsPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const { client } = await requireUserClient();
  const feedback = client as unknown as FeedbackClient;
  if (!(await canReadProblemReports(feedback))) notFound();
  const params = await searchParams;
  const query = parseQueueQuery(params);
  const { reports, next } = await readProblemReportQueue(feedback, query);
  const text = instance.problemReport.queue;
  const { feito } = params;
  const { status, days } = query.filters;
  const filtered = status !== null || days !== null;
  const back = queueHref(query).split("?")[1] ?? "";
  const selectClass = `${fieldClass()} w-full min-w-0 font-normal`;
  const notice = feito === "tratado" ? text.handledNotice : feito === "novo" ? text.reopenedNotice : null;
  return (
    <PageShell width="content">
      <h1 className="text-3xl font-bold sm:text-4xl">{text.title}</h1>
      <p className="max-w-prose text-lg text-ink-muted">{text.intro}</p>
      {notice && (
        <p role="status" className={noticeClass("success")}>
          {notice}
        </p>
      )}
      {feito === "erro" && (
        <p role="alert" className={noticeClass("error")}>
          {text.updateFailed}
        </p>
      )}
      {/* GET: o filtro vai no endereço, e a fila filtrada se compartilha. Filtrar volta à primeira página. */}
      <FilterForm hint={text.autoFilterHint} action={PROBLEM_REPORTS_PATH} role="search" className="flex flex-col gap-3 sm:flex-row sm:flex-wrap sm:items-end">
        <label className="flex min-w-0 flex-col gap-1 text-base font-semibold sm:flex-1">
          {text.statusLabel}
          <select name="estado" key={status ?? "all"} defaultValue={status ? QUEUE_STATUS_WORDS[status] : ""} className={selectClass}>
            <option value="">{text.all}</option>
            <option value={QUEUE_STATUS_WORDS.new}>{text.statusNew}</option>
            <option value={QUEUE_STATUS_WORDS.handled}>{text.statusHandled}</option>
          </select>
        </label>
        <label className="flex min-w-0 flex-col gap-1 text-base font-semibold sm:flex-1">
          {text.periodLabel}
          <select name="periodo" key={days ?? "all"} defaultValue={days ?? ""} className={selectClass}>
            <option value="">{text.all}</option>
            {problemReportPeriods.map((period) => (
              <option key={period} value={period}>
                {text.lastDays.replace("{dias}", String(period))}
              </option>
            ))}
          </select>
        </label>
        <button type="submit" className={buttonClass("secondary")}>
          {text.filterButton}
        </button>
      </FilterForm>
      {filtered && (
        <Link href={PROBLEM_REPORTS_PATH} className={`${textLinkClass()} self-start`}>
          {text.clearFilter}
        </Link>
      )}
      {/* Para quem chega por um link no meio da fila. */}
      {query.cursor && <p className="text-base text-ink-muted">{text.continuedFrom.replace("{data}", dateTime.format(new Date(query.cursor.createdAt)))}</p>}
      {reports.length === 0 ? (
        <p className="text-lg">{filtered ? text.emptyFiltered : text.empty}</p>
      ) : (
        <ul role="list" className="flex flex-col gap-4">
          {reports.map((report) => (
            <li key={report.id} className={cardClass()} data-testid="problem-report">
              <h2 className="text-xl font-bold">{report.author ?? text.noName}</h2>
              <p className="text-base text-ink-muted">
                {report.status === "new" ? text.statusNew : text.statusHandled} · {dateTime.format(new Date(report.createdAt))} · {text.screenLabel}:{" "}
                <span className="inline-block max-w-full break-all align-bottom">{report.route}</span>
              </p>
              <p className="whitespace-pre-wrap break-words text-lg">{report.message}</p>
              <form action={setProblemReportStatusAction}>
                <input type="hidden" name="id" value={report.id} />
                <input type="hidden" name="volta" value={back} />
                <input type="hidden" name="estado" value={report.status === "new" ? "handled" : "new"} />
                <button
                  type="submit"
                  className={buttonClass("secondary")}
                  aria-label={`${report.status === "new" ? text.markHandled : text.markNew}: ${report.author ?? text.noName}, ${dateTime.format(new Date(report.createdAt))}`}
                >
                  {report.status === "new" ? text.markHandled : text.markNew}
                </button>
              </form>
            </li>
          ))}
        </ul>
      )}
      {(query.cursor || next) && (
        <nav className="flex flex-wrap items-center justify-between gap-3">
          {query.cursor && (
            <Link href={queueHref({ filters: query.filters, cursor: null })} className={textLinkClass()}>
              {text.firstPage}
            </Link>
          )}
          {next && (
            <Link href={queueHref({ filters: query.filters, cursor: next })} className={`${buttonClass("secondary")} ml-auto`}>
              {text.nextPage}
            </Link>
          )}
        </nav>
      )}
    </PageShell>
  );
}
