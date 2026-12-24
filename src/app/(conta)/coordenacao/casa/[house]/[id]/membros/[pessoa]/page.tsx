// A trilha de um membro, para quem a confirma (#762, ADR 0029 §6). Abrir a página lê os links e a análise, e o banco
// registra a leitura: por isso é uma página própria, e não um quadro na lista.
import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { instance } from "@config/instance";
import { coordinationViewDeps, readHouseMembers, readHouseSeries, readSeriesTrail, sessionHouseClient } from "@/modules/houses";
import { screenAt } from "@/modules/navigation";
import { readCoordinationScopes } from "@/modules/navigation/server";
import { PageShell, textLinkClass } from "@/modules/ui";
import { requireUserClient } from "@/server/auth/session";
import { reviewSeriesItemAction, setSeriesAction, setSeriesVideoAction } from "../actions";
import { TrailReview } from "../trail-review";

export const metadata: Metadata = { title: instance.series.trail.text.title };

export default async function MemberTrailPage({
  params,
  searchParams,
}: Readonly<{ params: Promise<{ house: string; id: string; pessoa: string }>; searchParams: Promise<{ ok?: string; erro?: string }> }>) {
  const { house, id, pessoa } = await params;
  const query = await searchParams;
  const { user, client: authClient } = await requireUserClient();
  const scope = screenAt(await readCoordinationScopes(authClient, user.id), `/coordenacao/casa/${house}/${id}`);
  if (scope?.kind !== "house" || scope.houseKey === null) notFound();
  const client = await sessionHouseClient();
  if (!client) notFound();
  const members = await readHouseMembers(client, scope.houseKey, scope.unitId, coordinationViewDeps().crypto);
  const member = members?.find((m) => m.id === pessoa);
  if (!member) notFound();
  const series = (await readHouseSeries(client, scope.houseKey, scope.unitId)).get(member.id);
  if (!series?.canChange) notFound();
  const data = await readSeriesTrail(client, member.id);
  return (
    <PageShell width="content">
      <TrailReview
        name={member.name ?? instance.coordination.houseMembers.unreadableName}
        level={series.level}
        data={data}
        query={query}
        hidden={{ casa: scope.houseKey, unidade: scope.unitId, pessoa: member.id }}
        actions={{ setSeries: setSeriesAction, setVideo: setSeriesVideoAction, review: reviewSeriesItemAction }}
      />
      <Link href={`/coordenacao/casa/${house}/${id}/membros`} className={`${textLinkClass()} self-center`}>
        {instance.coordination.houseMembers.title}
      </Link>
    </PageShell>
  );
}
