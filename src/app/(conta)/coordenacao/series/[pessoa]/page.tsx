// A trilha de quem não tem líder da casa acima, para a Nacional (#823, #828). Abrir a página lê os links e a análise, e o banco registra a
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
import { SERIES_PATH, nationalSeriesSession } from "../session";

export const metadata: Metadata = { title: instance.series.trail.text.title };

export default async function LeaderTrailPage({
  params,
  searchParams,
}: Readonly<{ params: Promise<{ pessoa: string }>; searchParams: Promise<{ ok?: string; erro?: string }> }>) {
  const { client, people } = await nationalSeriesSession(await requireUserClient());
  const { pessoa } = await params;
  const person = people?.find((p) => p.id === pessoa);
  if (!person) notFound();
  return (
    <PageShell width="content">
      <TrailReview
        name={person.name ?? instance.coordination.houseMembers.unreadableName}
        level={person.level}
        data={await readSeriesTrail(client, person.id)}
        query={await searchParams}
        hidden={{ pessoa: person.id }}
        actions={{ setSeries: setLeaderSeriesAction, setVideo: setLeaderVideoAction, review: reviewLeaderItemAction }}
      />
      <Link href={SERIES_PATH} className={`${textLinkClass()} self-center`}>
        {instance.series.national.title}
      </Link>
    </PageShell>
  );
}
