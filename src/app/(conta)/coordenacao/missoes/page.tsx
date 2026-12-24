import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { instance } from "@config/instance";
import { sessionHouseClient } from "@/modules/houses";
import { readCoordinationScopes } from "@/modules/navigation/server";
import { filterMissions, missionsAcrossTeams, readMyTeams, readOpenWork, type MissionRow } from "@/modules/team-work";
import { pageOf, readManagedTeams } from "@/modules/teams";
import { noticeClass, PageShell, textLinkClass } from "@/modules/ui";
import { teamWorkPath } from "@/server/auth/routes";
import { requireUserClient } from "@/server/auth/session";
import { ListPager, ListSearch } from "../list-parts";

const text = instance.coordination.missions;
const PAGE_SIZE = 20;
const PATH = "/coordenacao/missoes";

/** O endereço com o filtro, a busca e a página; o que está no padrão fica de fora. */
function missionsHref({ toApprove, search, page = 1 }: Readonly<{ toApprove: boolean; search: string; page?: number }>): string {
  const query = new URLSearchParams({ ...(toApprove && { aprovar: "1" }), ...(search && { q: search }), ...(page > 1 && { pagina: String(page) }) }).toString();
  return query ? `${PATH}?${query}` : PATH;
}

/** Equipe, unidade e prazo; as tarefas não aprovadas, só quando há. */
function missionFacts(row: MissionRow): string {
  const due = text.due.replace("{date}", row.dueOn.split("-").toReversed().join("/"));
  return [row.teamName, row.parentName, due, row.tasks > 0 && text.tasks.replace("{tasks}", String(row.tasks))].filter(Boolean).join(" · ");
}

export const metadata: Metadata = { title: text.title };

// Missões abertas entre as equipes que a pessoa coordena (#678): líder, monitor ou coordenação da árvore. Quem não
// coordena equipe nenhuma recebe 404. Aprovar continua na tela da equipe. Busca e páginas (#812) valem sobre a lista já
// ordenada inteira: a que tem entrega para aprovar está sempre na primeira página.
export default async function OpenMissionsPage({ searchParams }: Readonly<{ searchParams: Promise<{ aprovar?: string; q?: string | string[]; pagina?: string | string[] }> }>) {
  const { user, client: authClient } = await requireUserClient();
  const client = await sessionHouseClient();
  if (!client) notFound();
  const [managed, mine, query] = await Promise.all([readManagedTeams(client, user.id), readMyTeams(client, user.id), searchParams]);
  const led = (mine ?? []).filter((team) => team.isLead).map((team) => ({ id: team.id, name: team.name, parentName: null }));
  // A da coordenação vem depois e vence a repetida: ela traz o nome da unidade de cima.
  const teams = [...led, ...managed.teams];
  // Coordenação sem equipe no alcance vê a tela vazia; quem não coordena nada, 404.
  if (teams.length === 0 && !(await readCoordinationScopes(authClient, user.id))?.some((scope) => scope.kind !== "house")) notFound();
  const work = await readOpenWork(client, teams.map((team) => team.id));
  const onlyToApprove = query.aprovar === "1";
  const all = work ? missionsAcrossTeams(teams, work.missions, work.tasks, user.id) : [];
  const listed = onlyToApprove ? all.filter((row) => row.toApprove > 0) : all;
  const search = typeof query.q === "string" ? query.q.trim().slice(0, 80) : "";
  const found = filterMissions(listed, search);
  const { items: rows, page, pages } = pageOf(found, query.pagina, PAGE_SIZE);
  const pageHref = (to: number) => missionsHref({ toApprove: onlyToApprove, search, page: to });
  const none = onlyToApprove ? text.searchEmptyFiltered : text.searchEmpty;
  const filters = [
    { href: missionsHref({ toApprove: false, search }), label: text.all, current: !onlyToApprove },
    { href: missionsHref({ toApprove: true, search }), label: text.onlyToApprove, current: onlyToApprove },
  ];
  return (
    <PageShell width="content">
      <h1 className="text-3xl font-bold sm:text-4xl">{text.title}</h1>
      <p className="max-w-prose text-lg text-ink-muted">{text.intro}</p>
      <ul className="flex flex-wrap gap-x-4">
        {filters.map((filter) => (
          <li key={filter.href}>
            <Link href={filter.href} aria-current={filter.current ? "page" : undefined} className={filter.current ? "flex min-h-11 items-center border-b-2 border-primary px-1 font-bold text-ink no-underline" : textLinkClass()}>
              {filter.label}
            </Link>
          </li>
        ))}
      </ul>
      {work === null ? (
        <p role="alert" className={noticeClass("error")}>
          {instance.teamWork.errors.failed}
        </p>
      ) : listed.length === 0 ? (
        <p className="text-lg text-ink-muted">{onlyToApprove ? text.emptyFiltered : text.empty}</p>
      ) : (
        <>
          <ListSearch
            id="mission-search"
            path={PATH}
            label={text.searchLabel}
            query={search}
            result={found.length === 0 ? none : text.searchCount.replace("{count}", String(found.length))}
            clearHref={missionsHref({ toApprove: onlyToApprove, search: "" })}
            keep={onlyToApprove ? { aprovar: "1" } : {}}
          />
          <ListPager label={text.pagerTopLabel} page={page} pages={pages} href={pageHref} />
          {rows.length > 0 && (
            <ul className="rounded-card border border-line bg-surface px-4 shadow-card">
              {rows.map((row) => (
                // Uma linha por missão (#815): no celular, o título e, embaixo, os dados; no computador, lado a lado.
                <li key={row.id} className="border-b border-line pb-2 last:border-b-0 md:grid md:grid-cols-2 md:items-center md:gap-4 md:py-1" data-testid="open-mission">
                  <div className="flex min-w-0 flex-wrap items-center gap-x-3">
                    <h2 className="min-w-0 text-lg font-bold">
                      <Link href={`${teamWorkPath(row.teamId)}#missao-${row.id}`} className="inline-flex min-h-target max-w-full items-center text-link underline">
                        <span className="min-w-0 break-words">{row.title}</span>
                      </Link>
                    </h2>
                    {row.toApprove > 0 && <span className="rounded-full bg-primary px-3 text-base font-semibold text-on-primary">{text.toApprove.replace("{count}", String(row.toApprove))}</span>}
                  </div>
                  <p className="min-w-0 text-base leading-snug break-words text-ink-muted">{missionFacts(row)}</p>
                </li>
              ))}
            </ul>
          )}
          <ListPager label={text.pagerLabel} page={page} pages={pages} href={pageHref} />
        </>
      )}
    </PageShell>
  );
}
