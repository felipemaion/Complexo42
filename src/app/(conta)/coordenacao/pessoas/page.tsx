import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { instance } from "@config/instance";
import { academyYears, cohortLabel } from "@/modules/academy";
import { COORDINATION_PATH, readCoordinationMenu } from "@/modules/access";
import { sessionHouseClient } from "@/modules/houses";
import { parseSearchParams, searchQueryString } from "@/modules/skills";
import { requireUserClient } from "@/server/auth/session";
import { PageShell, textLinkClass } from "@/modules/ui";
import { loadSearch } from "./search-data";
import { PeopleSearch } from "./search-screen";

export const metadata: Metadata = { title: instance.skills.search.title };

// Busca de pessoas (#23, #420): o gestor, principalmente o nacional, acha quem tem as habilidades (todas ou qualquer
// uma), por nome ou e-mail, por UF, equipe e coorte, só dentro do escopo dele (o banco decide). Os filtros podem ficar na URL; o
// nome ou e-mail, nunca (vai por POST). Quem não é gestor recebe 404.
export default async function PeopleSearchPage({ searchParams }: Readonly<{ searchParams: Promise<Record<string, string | string[] | undefined>> }>) {
  const { user, client: authClient } = await requireUserClient();
  const menu = await readCoordinationMenu(authClient, user.id);
  if (!menu.waitlist) notFound();
  const client = await sessionHouseClient();
  if (!client) notFound();
  const text = instance.skills.search;
  const raw = await searchParams;
  const { after, ...filters } = parseSearchParams(raw);
  const current = [searchQueryString(filters, after), raw.v === "1" ? "v=1" : ""].filter(Boolean).join("&");
  return (
    <PageShell width="wide">
      <h1 className="text-3xl font-bold sm:text-4xl">{text.title}</h1>
      <p className="max-w-prose text-lg text-ink-muted">{text.intro}</p>
      <PeopleSearch key={current} initial={await loadSearch({ client, userId: user.id, filters, ...(after && { after }), current })} text={text} teamsText={instance.teams} historyLabel={instance.personHistory.linkLabel} cohorts={academyYears().map((year) => ({ year, label: cohortLabel(year) }))} />
      <Link href={COORDINATION_PATH} className={`${textLinkClass()} self-center`}>
        {text.backLink}
      </Link>
    </PageShell>
  );
}
