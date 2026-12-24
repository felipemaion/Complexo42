import type { Metadata } from "next";
import Link from "next/link";
import { instance } from "@config/instance";
import { lookupOwn } from "@/lib/lookup-own";
import { hasAllWords } from "@/lib/text-search";
import { COORDINATION_PATH, ROLE_GRANTS_PATH } from "@/modules/access";
import { readOwnSeriesUnreviewable, type NationalSeriesPerson } from "@/modules/houses";
import { pageOf } from "@/modules/teams";
import { cardClass, noticeClass, PageShell, textLinkClass } from "@/modules/ui";
import { requireUserClient } from "@/server/auth/session";
import { ListPager, ListSearch } from "../list-parts";
import { SeriesForm } from "../casa/[house]/[id]/membros/series-form";
import { TrailSummary } from "../casa/[house]/[id]/membros/trail-summary";
import { setLeaderSeriesAction } from "./actions";
import { SERIES_PATH, nationalSeriesSession } from "./session";

const series = instance.series;
const text = series.national;
const unnamed = instance.coordination.houseMembers.unreadableName;

const PAGE_SIZE = 20;

/** O que a pessoa é na casa e onde. */
function placeOf(person: NationalSeriesPerson): string {
  const house = instance.houses.find((h) => h.id === person.house)?.name ?? person.house;
  return (person.leads ? text.leads : text.member).replace("{house}", house).replace("{unit}", person.unit);
}

export const metadata: Metadata = { title: text.title };

// Líderes e membros que nenhum líder da casa pode conferir (#823, #828, ADR 0029 §2). Busca e páginas valem sobre a lista já
// ordenada: quem espera conferência vem primeiro.
export default async function SeriesLeadersPage({ searchParams }: Readonly<{ searchParams: Promise<{ serie?: string; erro_serie?: string; q?: string | string[]; pagina?: string | string[] }> }>) {
  const { client, people } = await nationalSeriesSession(await requireUserClient());
  const [query, alone] = await Promise.all([searchParams, readOwnSeriesUnreviewable(client)]);
  const search = typeof query.q === "string" ? query.q.trim().slice(0, 80) : "";
  const found = (people ?? []).filter((person) => hasAllWords(`${person.name ?? unnamed} ${placeOf(person)}`, search));
  const { items: rows, page, pages } = pageOf(found, query.pagina, PAGE_SIZE);
  const pageHref = (to: number) => {
    const params = new URLSearchParams({ ...(search && { q: search }), ...(to > 1 && { pagina: String(to) }) }).toString();
    return params ? `${SERIES_PATH}?${params}` : SERIES_PATH;
  };
  const error = query.erro_serie ? (lookupOwn(series.text.errors, query.erro_serie) ?? series.text.errors.failed) : undefined;
  return (
    <PageShell width="content">
      <h1 className="text-3xl font-bold sm:text-4xl">{text.title}</h1>
      <p className="max-w-prose text-lg text-ink-muted">{text.intro}</p>
      {alone && (
        <p className={noticeClass("warning")} data-testid="series-alone">
          {text.alone}{" "}
          <Link href={ROLE_GRANTS_PATH} className={textLinkClass()}>
            {instance.coordination.roles.title}
          </Link>
        </p>
      )}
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
      {people === null ? (
        <p role="alert" className={noticeClass("error")}>
          {text.failed}
        </p>
      ) : people.length === 0 ? (
        <p className={noticeClass("info")}>{text.empty}</p>
      ) : (
        <>
          <ListSearch
            id="series-search"
            path={SERIES_PATH}
            label={text.searchLabel}
            query={search}
            result={found.length === 0 ? text.searchEmpty : text.searchCount.replace("{count}", String(found.length))}
            clearHref={SERIES_PATH}
          />
          <ListPager label={text.pagerTopLabel} page={page} pages={pages} href={pageHref} />
          {rows.length > 0 && (
            <ul className={`${cardClass()} divide-y divide-line`} aria-label={text.title}>
              {rows.map((person) => {
                const name = person.name ?? unnamed;
                return (
                  <li key={person.id} className="flex flex-col gap-1 py-3" data-testid="series-person">
                    <Link href={`/pessoas/${person.id}`} className={`${textLinkClass()} self-start text-lg`}>
                      {name}
                    </Link>
                    <p className="text-base text-ink-muted">{placeOf(person)}</p>
                    <SeriesForm action={setLeaderSeriesAction} hidden={{ pessoa: person.id }} name={name} current={person.level} editable />
                    <TrailSummary href={`${SERIES_PATH}/${person.id}`} name={name} data={person.pending} />
                  </li>
                );
              })}
            </ul>
          )}
          <ListPager label={text.pagerBottomLabel} page={page} pages={pages} href={pageHref} />
        </>
      )}
      <Link href={COORDINATION_PATH} className={`${textLinkClass()} self-center`}>
        {instance.coordination.backLink}
      </Link>
    </PageShell>
  );
}
