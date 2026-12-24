// A trilha de um líder sem líder acima, para a Nacional (#823). Abrir a página lê os links e a análise, e o banco registra a
// leitura: por isso só abre para quem está na lista e na trilha.
import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { instance } from "@config/instance";
import { readSeriesTrail } from "@/modules/houses";
import { PageShell, textLinkClass } from "@/modules/ui";
import { requireUserClient } from "@/server/auth/session";
import { TrailReview } from "../../casa/[house]/[id]/membros/trail-review";
import { reviewLeaderItemAction, setLeaderSeriesAction, setLeaderVideoAction } from "../actions";
import { SERIES_PATH, seriesLeadersSession } from "../session";

export const metadata: Metadata = { title: instance.series.trail.text.title };

export default async function LeaderTrailPage({
  params,
  searchParams,
}: Readonly<{ params: Promise<{ pessoa: string }>; searchParams: Promise<{ ok?: string; erro?: string }> }>) {
  const { client, leaders } = await seriesLeadersSession(await requireUserClient());
  const { pessoa } = await params;
  const leader = leaders?.find((l) => l.id === pessoa);
  if (!leader?.pending) notFound();
  return (
    <PageShell width="content">
      <TrailReview
        name={leader.name ?? instance.coordination.houseMembers.unreadableName}
        level={leader.level}
        data={await readSeriesTrail(client, leader.id)}
        query={await searchParams}
        hidden={{ pessoa: leader.id }}
        actions={{ setSeries: setLeaderSeriesAction, setVideo: setLeaderVideoAction, review: reviewLeaderItemAction }}
      />
      <Link href={SERIES_PATH} className={`${textLinkClass()} self-center`}>
        {instance.series.leaders.title}
      </Link>
    </PageShell>
  );
}
