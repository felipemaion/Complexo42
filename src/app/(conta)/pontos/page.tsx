import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { instance } from "@config/instance";
import { sessionHouseClient } from "@/modules/houses";
import { parseCursor } from "@/modules/points";
import { HOME_PATH } from "@/server/auth/routes";
import { requireUserClient } from "@/server/auth/session";
import { PageShell, textLinkClass } from "@/modules/ui";
import { PointsStatement } from "./statement";

export const metadata: Metadata = { title: instance.points.title };

const text = instance.points;

// Meus pontos (#32): o extrato da própria pessoa.
export default async function MyPointsPage({ searchParams }: Readonly<{ searchParams: Promise<{ antes?: string }> }>) {
  const { user } = await requireUserClient();
  const client = await sessionHouseClient();
  if (!client) notFound();
  return (
    <PageShell width="form">
      <h1 className="text-3xl font-bold sm:text-4xl">{text.title}</h1>
      <p className="max-w-prose text-lg text-ink-muted">{text.intro}</p>
      <PointsStatement client={client} person={user.id} before={parseCursor((await searchParams).antes)} path="/pontos" empty={text.empty} />
      <Link href={HOME_PATH} className={`${textLinkClass()} self-center`}>
        {text.backHome}
      </Link>
    </PageShell>
  );
}
