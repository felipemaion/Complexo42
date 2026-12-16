import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { instance } from "@config/instance";
import { sessionHouseClient } from "@/modules/houses";
import { readCoordinationScopes } from "@/modules/navigation/server";
import { missionsAcrossTeams, readMyTeams, readOpenWork } from "@/modules/team-work";
import { readManagedTeams } from "@/modules/teams";
import { cardClass, noticeClass, PageShell, textLinkClass } from "@/modules/ui";
import { teamWorkPath } from "@/server/auth/routes";
import { requireUserClient } from "@/server/auth/session";

const text = instance.coordination.missions;
/** Uma tela só, sem paginação: acima disso a primeira frase diz quantas ficaram de fora. */
const SHOWN = 100;
const PATH = "/coordenacao/missoes";

export const metadata: Metadata = { title: text.title };

// Missões abertas entre as equipes que a pessoa coordena (#678): líder, monitor ou coordenação da árvore. Quem não
// coordena equipe nenhuma recebe 404. Aprovar continua na tela da equipe.
export default async function OpenMissionsPage({ searchParams }: Readonly<{ searchParams: Promise<{ aprovar?: string }> }>) {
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
  const rows = onlyToApprove ? all.filter((row) => row.toApprove > 0) : all;
  const filters = [
    { href: PATH, label: text.all, current: !onlyToApprove },
    { href: `${PATH}?aprovar=1`, label: text.onlyToApprove, current: onlyToApprove },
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
      ) : rows.length === 0 ? (
        <p className="text-lg text-ink-muted">{onlyToApprove ? text.emptyFiltered : text.empty}</p>
      ) : (
        <>
          {rows.length > SHOWN && <p className={noticeClass("info")}>{text.showing.replace("{shown}", String(SHOWN)).replace("{total}", String(rows.length))}</p>}
          <ul className="flex flex-col gap-3">
            {rows.slice(0, SHOWN).map((row) => (
              <li key={row.id} className={`${cardClass()} min-w-0`} data-testid="open-mission">
                <h2 className="text-lg font-bold break-words">
                  <Link href={`${teamWorkPath(row.teamId)}#missao-${row.id}`} className={textLinkClass()}>
                    {row.title}
                  </Link>
                </h2>
                <p className="text-base break-words text-ink-muted">
                  {[row.teamName, row.parentName, text.due.replace("{date}", row.dueOn.split("-").toReversed().join("/"))].filter(Boolean).join(" · ")}
                </p>
                <p className="text-base text-ink-muted">{text.tasks.replace("{tasks}", String(row.tasks))}</p>
                {row.toApprove > 0 && <p className={noticeClass("info")}>{text.toApprove.replace("{count}", String(row.toApprove))}</p>}
              </li>
            ))}
          </ul>
        </>
      )}
    </PageShell>
  );
}
