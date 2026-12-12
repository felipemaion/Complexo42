import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { instance } from "@config/instance";
import { canReadProblemReports, readProblemReportQueue, type FeedbackClient } from "@/modules/feedback";
import { requireUserClient } from "@/server/auth/session";
import { buttonClass, cardClass, noticeClass, PageShell } from "@/modules/ui";
import { setProblemReportStatusAction } from "./actions";

export const metadata: Metadata = { title: instance.problemReport.queue.title };

const dateTime = new Intl.DateTimeFormat("pt-BR", { dateStyle: "short", timeStyle: "short", timeZone: "America/Sao_Paulo" });

// Fila de triagem (#604): só o tech_admin. Quem não é vê "não encontrada"; a RLS é quem protege os dados.
export default async function ProblemReportsPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const { client } = await requireUserClient();
  const feedback = client as unknown as FeedbackClient;
  if (!(await canReadProblemReports(feedback))) notFound();
  const reports = await readProblemReportQueue(feedback);
  const text = instance.problemReport.queue;
  const { feito } = await searchParams;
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
      {reports.length === 0 ? (
        <p className="text-lg">{text.empty}</p>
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
    </PageShell>
  );
}
