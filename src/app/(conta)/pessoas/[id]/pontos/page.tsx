import type { Metadata } from "next";
import Link from "next/link";
import { notFound, redirect } from "next/navigation";
import { instance } from "@config/instance";
import { lookupOwn } from "@/lib/lookup-own";
import { sessionHouseClient } from "@/modules/houses";
import { parseCursor, readPointsAccess } from "@/modules/points";
import { readPublicProfile } from "@/modules/public-profile";
import { isUuid } from "@/modules/teams";
import { decryptField } from "@/server/crypto";
import { requireUserClient } from "@/server/auth/session";
import { noticeClass, PageShell, textLinkClass } from "@/modules/ui";
import { PointsStatement } from "../../../pontos/statement";

export const metadata: Metadata = { title: instance.points.personTitle, robots: { index: false, follow: false } };

const text = instance.points;

// Os pontos de outra pessoa (#32): o monitor ou gestor acima dela vê o extrato inteiro; o líder da casa, só os da casa dele.
// Quem não alcança nada recebe 404, sem saber se a pessoa existe. Conforto, não segurança (R15): cada leitura confere no banco.
export default async function PersonPointsPage({ params, searchParams }: Readonly<{
  params: Promise<{ id: string }>; searchParams: Promise<{ antes?: string; ok?: string; erro?: string }>;
}>) {
  await requireUserClient();
  const [{ id: raw }, query, client] = await Promise.all([params, searchParams, sessionHouseClient()]);
  if (!client || !isUuid(raw)) notFound();
  const id = raw.toLowerCase();
  const access = await readPointsAccess(client, id);
  if (access === "none") notFound();
  if (access === "own") redirect("/pontos");
  const name = (await readPublicProfile(client, id, decryptField, { withPhoto: false }))?.name ?? instance.publicProfile.unreadableName;
  const error = lookupOwn(text.adjust.errors, query.erro);
  const path = `/pessoas/${id}/pontos`;
  return (
    <PageShell width="form">
      <h1 className="text-3xl font-bold break-words sm:text-4xl">{text.personTitle}</h1>
      <p className="text-xl font-semibold break-words">{name}</p>
      {error && (
        <p role="alert" className={noticeClass("error")}>
          {error}
        </p>
      )}
      {query.ok === "1" && (
        <p role="status" className={noticeClass("success")}>
          {text.adjust.done}
        </p>
      )}
      {access === "failed" ? (
        <p role="alert" className={noticeClass("error")}>
          {text.statement.failed}
        </p>
      ) : (
        <>
          {access === "partial" && <p className={noticeClass("info")}>{text.partialHint}</p>}
          <PointsStatement client={client} person={id} before={parseCursor(query.antes)} path={path} empty={text.personEmpty} />
        </>
      )}
      <Link href={`/pessoas/${id}`} className={`${textLinkClass()} self-center`}>
        {text.backProfile}
      </Link>
    </PageShell>
  );
}
