import type { Metadata } from "next";
import Link from "next/link";
import { instance } from "@config/instance";
import { cohortLabel, listAcademyPending } from "@/modules/academy";
import { COORDINATION_PATH } from "@/modules/access";
import { requireCoordinationScreen } from "@/modules/houses";
import { academyYearBlindIndex, decryptField, encryptField } from "@/server/crypto";
import { decideAcademyAction } from "./actions";
import { buttonClass, cardClass, noticeClass, PageShell, textLinkClass } from "@/modules/ui";

export const metadata: Metadata = { title: instance.academy.queue.title };

const errorKeys = ["invalid", "forbidden", "not_pending", "failed"] as const;
type ErrorKey = (typeof errorKeys)[number];

function day(iso: string | null): string {
  return iso === null ? "" : new Date(iso).toLocaleDateString("pt-BR", { timeZone: "America/Sao_Paulo" });
}

// Fila nacional da participação anterior no programa (#397): só a coordenação nacional (os outros recebem 404). O nome e os anos
// chegam cifrados e o servidor decifra; a decisão é auditada no banco, sem os anos.
export default async function AcademyQueuePage({ searchParams }: Readonly<{ searchParams: Promise<{ ok?: string; erro?: string }> }>) {
  const { client } = await requireCoordinationScreen("academy");
  const query = await searchParams;
  const text = instance.academy.queue;
  const queue = await listAcademyPending(client, { encrypt: encryptField, decrypt: decryptField, yearBlindIndex: academyYearBlindIndex });
  const error = errorKeys.find((key): key is ErrorKey => key === query.erro) ?? (queue.ok ? undefined : "failed");
  return (
    <PageShell width="form">
      <h1 className="text-3xl font-bold sm:text-4xl">{text.title}</h1>
      <p className="max-w-prose text-lg text-ink-muted">{text.intro}</p>
      {error && (
        <p role="alert" className={noticeClass("error")}>
          {text.errors[error]}
        </p>
      )}
      {query.ok === "aprovada" && (
        <p role="status" className={noticeClass("success")}>
          {text.approved}
        </p>
      )}
      {query.ok === "recusada" && (
        <p role="status" className={noticeClass("success")}>
          {text.refused}
        </p>
      )}
      {queue.ok && queue.items.length === 0 && <p className="text-lg text-ink-muted">{text.empty}</p>}
      {queue.ok && queue.items.length > 0 && (
        <ul className="flex flex-col gap-3">
          {queue.items.map((item) => (
            <li key={item.profileId} className={cardClass()} data-testid="academy-item" data-profile-id={item.profileId}>
              <p className="text-lg font-bold">{item.name ?? text.unknownName}</p>
              {item.declaredAt && <p className="text-base text-ink-muted">{day(item.declaredAt)}</p>}
              <ul className="flex flex-col gap-3">
                {item.entries
                  .filter((entry) => entry.state === "pending")
                  .map((entry) => (
                    <li key={entry.year} className="flex flex-wrap items-center gap-3" data-testid="academy-queue-year" data-year={entry.year}>
                      <span className="text-lg font-bold">
                        {text.yearsLabel}: {cohortLabel(entry.year)}
                      </span>
                      <form action={decideAcademyAction} className="flex flex-wrap gap-3">
                        <input type="hidden" name="perfil" value={item.profileId} />
                        <input type="hidden" name="ano" value={entry.year} />
                        <button type="submit" name="decisao" value="aprovar" className={buttonClass("primary", "md")} aria-label={`${text.approveButton} ${cohortLabel(entry.year)}`}>
                          {text.approveButton}
                        </button>
                        <button type="submit" name="decisao" value="recusar" className={buttonClass("secondary", "md")} aria-label={`${text.refuseButton} ${cohortLabel(entry.year)}`}>
                          {text.refuseButton}
                        </button>
                      </form>
                    </li>
                  ))}
              </ul>
            </li>
          ))}
        </ul>
      )}
      <Link href={COORDINATION_PATH} className={`${textLinkClass()} self-center`}>
        {text.backLink}
      </Link>
    </PageShell>
  );
}
