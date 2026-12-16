import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { instance } from "@config/instance";
import { sessionHouseClient } from "@/modules/houses";
import { boardColumns, boardMoves, dueAfterMission, readTeamWork, scheduleTasks, todayBr, type BoardMove } from "@/modules/team-work";
import { readManagedTeams } from "@/modules/teams";
import { missionBoardPath, teamTimelinePath, teamWorkPath } from "@/server/auth/routes";
import { requireUserClient } from "@/server/auth/session";
import { decryptField } from "@/server/crypto";
import { buttonClass, cardClass, noticeClass, PageShell, textLinkClass } from "@/modules/ui";
import { DependencyMarks } from "../../../../dependency-parts";
import { MissionTabs } from "../../../../schedule-parts";
import { ActionButton, dateBr, Outcome, OverdueMark } from "../../../../forms";

export const metadata: Metadata = { title: instance.teamWork.boardTitle };

const text = instance.teamWork;
const moveLabel: Record<BoardMove, string> = { start: text.start, deliver: text.deliver, approve: text.approve, return: text.giveBack };

type Props = Readonly<{ params: Promise<{ id: string; missao: string }>; searchParams: Promise<{ erro?: string; ok?: string; minhas?: string }> }>;

// O quadro de uma missão (#432, ADR 0019 §3): as colunas são o `status`. Move por botão (teclado e toque); cada função do
// banco confere quem chama (R15). Sem contagem por pessoa. Quem não é membro nem coordena recebe 404.
export default async function MissionBoardPage({ params, searchParams }: Props) {
  const { user } = await requireUserClient();
  const client = await sessionHouseClient();
  if (!client) notFound();
  const [{ id, missao }, query] = await Promise.all([params, searchParams]);
  const managed = await readManagedTeams(client, user.id);
  const team = await readTeamWork(client, id, user.id, managed.teams.some((t) => t.id === id), decryptField);
  const mission = team?.missions.find((m) => m.id === missao);
  if (!team || !mission) notFound();
  const onlyMine = query.minhas === "1";
  const path = missionBoardPath(team.id, mission.id);
  // ADR 0024: quem a tarefa espera e o risco. Enquanto espera, "Iniciar" não aparece (P2); o banco recusa de todo jeito.
  const schedule = new Map(scheduleTasks(mission.tasks, todayBr()).map((entry) => [entry.task.id, entry]));
  const nameOf = (personId: string) => team.people.find((p) => p.id === personId)?.name ?? text.unnamed;
  return (
    <PageShell width="content">
      <h1 className="text-3xl font-bold break-words sm:text-4xl">{mission.title}</h1>
      <p className="text-base break-words text-ink-muted">
        {team.name} · {text.missionStatus[mission.status]} · {text.dueOn.replace("{date}", dateBr(mission.dueOn))}
      </p>
      <MissionTabs teamId={team.id} missionId={mission.id} current="board" />
      <Outcome ok={query.ok} error={query.erro} />
      <Link href={onlyMine ? path : `${path}?minhas=1`} className={`${buttonClass("secondary", "md")} self-start`}>
        {onlyMine ? text.showAll : text.onlyMine}
      </Link>
      <Link href={teamTimelinePath(team.id, mission.id)} className={`${textLinkClass()} self-start`}>
        {text.timelineLink}
      </Link>
      <div className="grid min-w-0 gap-4 md:grid-cols-2 xl:grid-cols-4">
        {boardColumns(mission.tasks, user.id, onlyMine).map((column) => (
          <section key={column.status} aria-labelledby={`column-${column.status}`} className={`${cardClass()} min-w-0 content-start`} data-testid={`column-${column.status}`}>
            <h2 id={`column-${column.status}`} className="text-xl font-bold">
              {text.status[column.status]}
            </h2>
            {column.tasks.length === 0 ? (
              <p className="text-base text-ink-muted">{text.columnEmpty}</p>
            ) : (
              <ul className="flex min-w-0 flex-col gap-3">
                {column.tasks.map((task) => (
                  <li key={task.id} className="flex min-w-0 flex-col gap-2 border-t border-line pt-3" data-testid="board-task">
                    <h3 className="text-lg font-bold break-words">{task.title}</h3>
                    <OverdueMark dueOn={task.dueOn} status={task.status} />
                    <DependencyMarks task={task} entry={schedule.get(task.id)} tasks={mission.tasks} />
                    <p className="text-base break-words text-ink-muted">
                      {task.assigneeId === null ? text.noOne : nameOf(task.assigneeId)} · {text.dueOn.replace("{date}", dateBr(task.dueOn))}
                    </p>
                    {dueAfterMission(task.dueOn, mission.dueOn) && <p className={noticeClass("info")}>{text.lateForMission}</p>}
                    <div className="flex min-w-0 flex-wrap gap-3">
                      {mission.status === "open" &&
                        boardMoves(task, user.id, team.canRun)
                          .filter((move) => move !== "start" || (schedule.get(task.id)?.waitingOn.length ?? 0) === 0)
                          .map((move) => (
                          <ActionButton key={move} action={move} target={task.id} back={team.id} label={moveLabel[move]} about={task.title}>
                            <input type="hidden" name="quadro" value={mission.id} />
                            {onlyMine && <input type="hidden" name="minhas" value="1" />}
                          </ActionButton>
                        ))}
                    </div>
                  </li>
                ))}
              </ul>
            )}
          </section>
        ))}
      </div>
      <Link href={teamWorkPath(team.id)} className={`${textLinkClass()} self-center`}>
        {text.backToTeam}
      </Link>
    </PageShell>
  );
}
