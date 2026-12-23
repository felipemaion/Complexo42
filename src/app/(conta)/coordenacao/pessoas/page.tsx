import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { instance } from "@config/instance";
import { academyYears, cohortLabel } from "@/modules/academy";
import { COORDINATION_PATH, readCoordinationMenu } from "@/modules/access";
import { sessionHouseClient } from "@/modules/houses";
import { RELOCATION_REQUESTS_PATH } from "@/modules/regions";
import { parseSearchParams, searchQueryString } from "@/modules/skills";
import { SCOPE_PARAM, ScopeAllLink, scopeForPath, scopeParam } from "@/modules/navigation";
import { readCoordinationScopes } from "@/modules/navigation/server";
import { requireUserClient } from "@/server/auth/session";
import { PageShell, textLinkClass } from "@/modules/ui";
import { loadSearch } from "./search-data";
import { searchAccess } from "./search-access";
import { PeopleSearch } from "./search-screen";

export const metadata: Metadata = { title: instance.skills.search.title };

// Busca de pessoas (#23, #420): o gestor, principalmente o nacional, acha quem tem as habilidades (todas ou qualquer
// uma), por nome ou e-mail, por UF, equipe e coorte, só dentro do escopo dele (o banco decide). Os filtros podem ficar na URL; o
// nome ou e-mail, nunca (vai por POST). O coordenador de casa (#540, PR 7b) busca por habilidade e coorte, sem nome. Os outros recebem 404.
export default async function PeopleSearchPage({ searchParams }: Readonly<{ searchParams: Promise<Record<string, string | string[] | undefined>> }>) {
  const { user, client: authClient } = await requireUserClient();
  const scopes = await readCoordinationScopes(authClient, user.id);
  const access = searchAccess((await readCoordinationMenu(authClient, user.id)).waitlist, scopes);
  if (!access.allowed) notFound();
  const client = await sessionHouseClient();
  if (!client) notFound();
  const text = instance.skills.search;
  const raw = await searchParams;
  const { after, ...filters } = parseSearchParams(raw);
  const found = scopeForPath(scopes, "/coordenacao/pessoas", raw[SCOPE_PARAM]);
  const scope = found && { unitId: found.unitId, houseKey: found.houseKey, param: scopeParam(found.href) };
  const current = [searchQueryString(filters, after), raw.v === "1" ? "v=1" : ""].filter(Boolean).join("&");
  return (
    <PageShell width="wide">
      <h1 className="text-3xl font-bold sm:text-4xl">{text.title}</h1>
      {scope && <ScopeAllLink href="/coordenacao/pessoas" />}
      <p className="max-w-prose text-lg text-ink-muted">{access.byName ? text.intro : text.introHouse}</p>
      <PeopleSearch key={`${scope?.param ?? ""}|${current}`} initial={await loadSearch({ client, scope, userId: user.id, access, filters, ...(after && { after }), current })} text={text} teamsText={instance.teams} historyLabel={instance.personHistory.linkLabel} relocateLabel={instance.relocation.linkLabel} requestLabel={instance.relocationRequest.linkLabel} cohorts={academyYears().map((year) => ({ year, label: cohortLabel(year) }))} />
      {access.byName && (
        <Link href={RELOCATION_REQUESTS_PATH} className={`${textLinkClass()} self-center`}>
          {instance.relocationRequest.listLink}
        </Link>
      )}
      <Link href={COORDINATION_PATH} className={`${textLinkClass()} self-center`}>
        {text.backLink}
      </Link>
    </PageShell>
  );
}
