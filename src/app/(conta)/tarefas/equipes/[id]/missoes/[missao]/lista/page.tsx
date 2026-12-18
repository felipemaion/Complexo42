import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { instance } from "@config/instance";
import { sessionHouseClient } from "@/modules/houses";
import { filterEntries, missionSummary, parseMissionFilter, readTeamWork, scheduleTasks, todayBr } from "@/modules/team-work";
import { readManagedTeams } from "@/modules/teams";
import { missionListPath, taskAnchor, teamWorkPath } from "@/server/auth/routes";
import { requireUserClient } from "@/server/auth/session";
import { decryptField } from "@/server/crypto";
import { noticeClass, PageShell, textLinkClass } from "@/modules/ui";
import { dateBr } from "../../../../../forms";
import { ItemsBadge } from "../../../../../item-parts";
import { MissionFilters } from "../../../../../mission-filters";
import { AgendaCard, MissionSummaryLine, MissionTabs, statusWords, titlesOf } from "../../../../../schedule-parts";

export const metadata: Metadata = { title: instance.teamWork.listTitle };

const text = instance.teamWork;
const cell = "border-t border-line px-3 py-2 text-left align-top text-base";

type Props = Readonly<{ params: Promise<{ id: string; missao: string }>; searchParams: Promise<{ pessoa?: string; situacao?: string }> }>;

// A lista de uma missão (ADR 0024 §5): tabela densa a partir de 768 px, cartões no celular, na ordem do cronograma (a
// anterior antes da seguinte). Só leitura, com os mesmos filtros do quadro; quem não é membro nem coordena recebe 404.
export default async function MissionListPage({ params, searchParams }: Props) {
  const { user } = await requireUserClient();
  const client = await sessionHouseClient();
  if (!client) notFound();
  const [{ id, missao }, query] = await Promise.all([params, searchParams]);
  const managed = await readManagedTeams(client, user.id);
  const team = await readTeamWork(client, id, user.id, managed.teams.some((t) => t.id === id), decryptField);
  const mission = team?.missions.find((m) => m.id === missao);
  if (!team || !mission) notFound();
  const filter = parseMissionFilter(query);
  const entries = scheduleTasks(mission.tasks, todayBr());
  const shown = filterEntries(entries, filter, user.id);
  const nameOf = (personId: string | null) => (personId === null ? text.noOne : (team.people.find((p) => p.id === personId)?.name ?? text.unnamed));
  return (
    <PageShell width="wide">
      <h1 className="text-3xl font-bold break-words sm:text-4xl">{mission.title}</h1>
      <p className="text-base break-words text-ink-muted">
        {team.name} · {text.missionStatus[mission.status]} · {text.dueOn.replace("{date}", dateBr(mission.dueOn))}
      </p>
      <MissionTabs teamId={team.id} missionId={mission.id} current="list" />
      {entries.length === 0 ? (
        <p className="text-base text-ink-muted">{text.missionEmpty}</p>
      ) : (
        <>
          <MissionSummaryLine summary={missionSummary(entries)} />
          <MissionFilters path={missionListPath(team.id, mission.id)} filter={filter} team={team} me={user.id} />
          {shown.length === 0 ? (
            <p className={noticeClass("info")} role="status">
              {text.filterEmpty}
            </p>
          ) : (
            <>
              <div className="hidden min-w-0 overflow-x-auto md:block" data-testid="task-table">
                <table className="w-full min-w-[48rem] border-collapse">
                  <caption className="sr-only">{text.listCaption}</caption>
                  <thead>
                    <tr>
                      {Object.values(text.listColumns).map((label) => (
                        <th key={label} scope="col" className="px-3 py-2 text-left text-base font-bold">
                          {label}
                        </th>
                      ))}
                    </tr>
                  </thead>
                  <tbody>
                    {shown.map((entry) => (
                      <tr key={entry.task.id} data-testid="task-row">
                        <th scope="row" className={`${cell} font-semibold`}>
                          <Link href={`${teamWorkPath(team.id)}#${taskAnchor(entry.task.id)}`} className={textLinkClass()}>
                            {entry.task.title}
                          </Link>
                          <span className="block font-normal">
                            <ItemsBadge items={entry.task.items} />
                          </span>
                        </th>
                        <td className={cell}>{nameOf(entry.task.assigneeId)}</td>
                        {/* O início calculado (ninguém escolheu a data) leva "(previsto)", como pediu a revisão do #729. */}
                        <td className={cell}>
                          {dateBr(entry.start)}
                          {entry.task.startsOn === null && <span className="text-ink-muted"> {text.startPlanned}</span>}
                        </td>
                        <td className={cell}>{dateBr(entry.task.dueOn)}</td>
                        <td className={cell}>{statusWords(entry)}</td>
                        <td className={cell}>
                          {titlesOf(entry.waitingOn, mission.tasks) || (
                            <>
                              <span aria-hidden="true">—</span>
                              <span className="sr-only">{text.listNone}</span>
                            </>
                          )}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
              <ul className="flex min-w-0 flex-col gap-3 md:hidden" data-testid="task-cards">
                {shown.map((entry) => (
                  <AgendaCard key={entry.task.id} entry={entry} tasks={mission.tasks} nameOf={nameOf} />
                ))}
              </ul>
            </>
          )}
        </>
      )}
      <Link href={teamWorkPath(team.id)} className={`${textLinkClass()} self-center`}>
        {text.backToTeam}
      </Link>
    </PageShell>
  );
}
