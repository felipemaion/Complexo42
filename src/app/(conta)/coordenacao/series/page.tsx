import type { Metadata } from "next";
import Link from "next/link";
import { instance } from "@config/instance";
import { lookupOwn } from "@/lib/lookup-own";
import { COORDINATION_PATH } from "@/modules/access";
import { cardClass, noticeClass, PageShell, textLinkClass } from "@/modules/ui";
import { requireUserClient } from "@/server/auth/session";
import { SeriesForm } from "../casa/[house]/[id]/membros/series-form";
import { TrailSummary } from "../casa/[house]/[id]/membros/trail-summary";
import { setLeaderSeriesAction } from "./actions";
import { SERIES_PATH, seriesLeadersSession } from "./session";

const series = instance.series;
const text = series.leaders;
const unnamed = instance.coordination.houseMembers.unreadableName;

export const metadata: Metadata = { title: text.title };

// Líderes de casa que nenhum líder da mesma casa pode conferir (#823, ADR 0029 §2). Quem espera conferência vem primeiro.
export default async function SeriesLeadersPage({ searchParams }: Readonly<{ searchParams: Promise<{ serie?: string; erro_serie?: string }> }>) {
  const { leaders } = await seriesLeadersSession(await requireUserClient());
  const query = await searchParams;
  const error = query.erro_serie ? (lookupOwn(series.text.errors, query.erro_serie) ?? series.text.errors.failed) : undefined;
  return (
    <PageShell width="content">
      <h1 className="text-3xl font-bold sm:text-4xl">{text.title}</h1>
      <p className="max-w-prose text-lg text-ink-muted">{text.intro}</p>
      {query.serie === "1" && (
        <p role="status" className={noticeClass("success")} data-testid="series-changed">
          {series.text.changed}
        </p>
      )}
      {error && (
        <p role="alert" className={noticeClass("error")}>
          {error}
        </p>
      )}
      {leaders === null ? (
        <p role="alert" className={noticeClass("error")}>
          {text.failed}
        </p>
      ) : leaders.length === 0 ? (
        <p className={noticeClass("info")}>{text.empty}</p>
      ) : (
        <ul className={`${cardClass()} divide-y divide-line`} aria-label={text.title}>
          {leaders.map((leader) => {
            const name = leader.name ?? unnamed;
            return (
              <li key={leader.id} className="flex flex-col gap-1 py-3" data-testid="series-leader">
                <Link href={`/pessoas/${leader.id}`} className={`${textLinkClass()} self-start text-lg`}>
                  {name}
                </Link>
                <p className="text-base text-ink-muted">
                  {text.leads.replace("{house}", instance.houses.find((h) => h.id === leader.house)?.name ?? leader.house).replace("{unit}", leader.unit)}
                </p>
                {leader.pending && <TrailSummary href={`${SERIES_PATH}/${leader.id}`} name={name} data={leader.pending} />}
                <SeriesForm action={setLeaderSeriesAction} hidden={{ pessoa: leader.id }} name={name} current={leader.level} editable />
              </li>
            );
          })}
        </ul>
      )}
      <Link href={COORDINATION_PATH} className={`${textLinkClass()} self-center`}>
        {instance.coordination.backLink}
      </Link>
    </PageShell>
  );
}
