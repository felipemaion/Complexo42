import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { instance } from "@config/instance";
import { coordinationViewDeps, readHouseMembers, sessionHouseClient } from "@/modules/houses";
import { screenAt } from "@/modules/navigation";
import { readCoordinationScopes } from "@/modules/navigation/server";
import { cardClass, noticeClass, PageShell, textLinkClass } from "@/modules/ui";
import { requireUserClient } from "@/server/auth/session";
import { shortDate } from "../../../../casas/format";

const text = instance.coordination.houseMembers;

export const metadata: Metadata = { title: text.title };

// Membros da casa (#540, PR 7b): só leitura, para quem coordena essa casa nesse território; os outros recebem 404.
// O banco recorta a lista pelo papel da tela (`house_members_in`); o contato fica no perfil de cada um (ADR 0010).
export default async function HouseMembersPage({ params }: Readonly<{ params: Promise<{ house: string; id: string }> }>) {
  const { house, id } = await params;
  const { user, client: authClient } = await requireUserClient();
  const screenHref = `/coordenacao/casa/${house}/${id}`;
  const scope = screenAt(await readCoordinationScopes(authClient, user.id), screenHref);
  if (scope?.kind !== "house" || scope.houseKey === null) notFound();
  const client = await sessionHouseClient();
  if (!client) notFound();
  const members = await readHouseMembers(client, scope.houseKey, scope.unitId, coordinationViewDeps().crypto);
  return (
    <PageShell width="content">
      <h1 className="text-3xl font-bold sm:text-4xl">{text.title}</h1>
      <p className="text-xl font-semibold">{scope.title}</p>
      <p className="max-w-prose text-lg text-ink-muted">{text.intro}</p>
      {members === null ? (
        <p role="alert" className={noticeClass("error")}>
          {text.failed}
        </p>
      ) : members.length === 0 ? (
        <p className={noticeClass("info")}>{text.empty}</p>
      ) : (
        <section className={cardClass()} aria-labelledby="house-members-count">
          <p id="house-members-count" className="text-lg font-semibold">
            {members.length === 1 ? text.countOne : text.count.replace("{count}", String(members.length))}
          </p>
          <ul className="flex flex-col divide-y divide-line">
            {members.map((member) => (
              <li key={member.id} className="flex flex-col gap-1 py-3">
                <Link href={`/pessoas/${member.id}`} className={`${textLinkClass()} self-start text-lg`}>
                  {member.name ?? text.unreadableName}
                  {member.id === user.id && ` ${text.you}`}
                </Link>
                <p className="text-base text-ink-muted">
                  {text.unitLabel}: {member.unit} · {text.sinceLabel} {shortDate(member.since)}
                </p>
              </li>
            ))}
          </ul>
        </section>
      )}
      <Link href={screenHref} className={`${textLinkClass()} self-center`}>
        {text.backLink}
      </Link>
    </PageShell>
  );
}
