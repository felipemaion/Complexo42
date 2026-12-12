import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { instance } from "@config/instance";
import { ReportReview } from "@/modules/messages/components/report-review";
import { readReports } from "@/modules/messages/server/reports";
import { PageShell, textLinkClass } from "@/modules/ui";
import { openReportAction, resolveReportAction } from "../actions";
import { requireUserClient } from "@/server/auth/session";
import { reportsSession } from "../guard";

export const metadata: Metadata = { title: instance.messages.review.title };

// Uma denúncia: abrir pede o motivo e é registrado; o GET desta página não lê a conversa (ADR 0023 §9).
export default async function ReportPage({ params }: Readonly<{ params: Promise<{ id: string }> }>) {
  const client = await reportsSession(await requireUserClient());
  const { id } = await params;
  const report = (await readReports(client))?.find((row) => row.id === id);
  if (!report) notFound();
  const text = instance.messages;
  const t = text.review;
  const name = (person: { name: string | null } | null) => (person === null ? text.deletedAccount : (person.name ?? text.unnamed));
  const names = { reporter: name(report.reporter), reported: name(report.reported), gone: text.deletedAccount };
  return (
    <PageShell width="form">
      <h1 className="text-2xl font-bold sm:text-4xl">{report.aboutMessage ? t.aboutMessage : t.aboutConversation}</h1>
      <p className="text-base break-words">
        {t.reporter}: {report.reporter ? <Link href={`/pessoas/${report.reporter.id}`} className={textLinkClass()}>{names.reporter}</Link> : names.reporter}
        <br />
        {t.reported}: {report.reported ? <Link href={`/pessoas/${report.reported.id}`} className={textLinkClass()}>{names.reported}</Link> : names.reported}
        {report.reason && (
          <>
            <br />
            {text.reasons[report.reason]}
          </>
        )}
      </p>
      <ReportReview report={report.id} names={names} reasons={text.reasons} text={t} action={openReportAction} resolveAction={resolveReportAction} />
      <Link href="/coordenacao/denuncias" className={`${textLinkClass()} self-center`}>
        {instance.coordination.backLink}
      </Link>
    </PageShell>
  );
}
