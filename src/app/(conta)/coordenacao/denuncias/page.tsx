import type { Metadata } from "next";
import Link from "next/link";
import { instance } from "@config/instance";
import { lookupOwn } from "@/lib/lookup-own";
import { COORDINATION_PATH } from "@/modules/access";
import { messageTime } from "@/modules/messages/domain/format";
import { readReports } from "@/modules/messages/server/reports";
import { buttonClass, cardClass, noticeClass, PageShell, textLinkClass } from "@/modules/ui";
import { requireUserClient } from "@/server/auth/session";
import { reportsSession } from "./guard";

export const metadata: Metadata = { title: instance.messages.review.title };

// A fila das denúncias de mensagem que quem está logado pode abrir (ADR 0023 §9).
export default async function ReportsPage({ searchParams }: Readonly<{ searchParams: Promise<{ ok?: string; erro?: string }> }>) {
  const client = await reportsSession(await requireUserClient());
  const [query, reports] = await Promise.all([searchParams, readReports(client)]);
  const text = instance.messages;
  const t = text.review;
  const error = lookupOwn(t.errors, query.erro);
  const name = (person: { name: string | null } | null) => (person === null ? text.deletedAccount : (person.name ?? text.unnamed));
  return (
    <PageShell width="form">
      <h1 className="text-3xl font-bold sm:text-4xl">{t.title}</h1>
      <p className="max-w-prose text-lg text-ink-muted">{t.intro}</p>
      {query.ok === "resolved" && (
        <p role="status" className={noticeClass("success")}>
          {t.resolved}
        </p>
      )}
      {error && (
        <p role="alert" className={noticeClass("error")}>
          {error}
        </p>
      )}
      {reports === null ? (
        <p role="alert" className={noticeClass("error")}>
          {t.loadError}
        </p>
      ) : reports.length === 0 ? (
        <p className="text-lg">{t.empty}</p>
      ) : (
        <ul className="flex flex-col gap-3">
          {reports.map((report) => (
            <li key={report.id} className={cardClass()} data-testid="report">
              <p className="text-lg font-bold">{report.aboutMessage ? t.aboutMessage : t.aboutConversation}</p>
              <p className="text-base text-ink-muted">
                <time dateTime={report.at}>{messageTime(report.at)}</time>
                {report.reason && ` · ${text.reasons[report.reason]}`}
              </p>
              <p className="text-base break-words">
                {t.reporter}: {name(report.reporter)}
              </p>
              <p className="text-base break-words">
                {t.reported}: {name(report.reported)}
              </p>
              <Link href={`/coordenacao/denuncias/${report.id}`} className={`${buttonClass("secondary")} self-start`}>
                {t.review}
              </Link>
            </li>
          ))}
        </ul>
      )}
      <Link href={COORDINATION_PATH} className={`${textLinkClass()} self-center`}>
        {instance.coordination.backLink}
      </Link>
    </PageShell>
  );
}
