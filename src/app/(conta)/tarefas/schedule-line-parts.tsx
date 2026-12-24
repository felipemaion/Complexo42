// O cronograma no celular (ADR 0024 §5): uma linha do tempo por prazo, com a marca de hoje e uma frase por tarefa no
// lugar da barra. A cor do ponto só repete o que a frase diz. Sem JavaScript.
import Link from "next/link";
import { instance } from "@config/instance";
import { boardMoves, dueAfterMission, isPressing, itemsProgress, momentOf, scheduleLine, type BoardMove, type Mission, type Moment, type ScheduledTask, type TeamTask, type TeamWork } from "@/modules/team-work";
import { teamTaskPath } from "@/server/auth/routes";
import { RiskMark } from "./dependency-parts";
import { ActionButton, dateBr } from "./forms";
import { titlesOf } from "./schedule-parts";

const text = instance.teamWork;
const line = text.line;
const moveLabel: Record<BoardMove, string> = { start: text.start, deliver: text.deliver, approve: text.approve, return: text.giveBack };

const daysText = (days: number) => (days === 1 ? line.dayOne : line.dayMany.replace("{count}", String(days)));
export const weekday = (date: string) => new Intl.DateTimeFormat("pt-BR", { weekday: "short", timeZone: "UTC" }).format(new Date(`${date}T00:00:00Z`)).replace(".", "");
export const shortDate = (date: string) => dateBr(date).slice(0, 5);

/** Quem espera outra diz qual; assim a mesma coisa não aparece duas vezes. */
export function momentText({ kind, days }: Moment, waiting: string): string {
  if (kind === "approved") return text.status.approved;
  if (kind === "waiting") return line.waitingOn.replace("{titles}", () => waiting);
  if (kind === "doing" && days === 0) return line.doingToday;
  return line[kind].replace("{days}", daysText(days));
}

const dotTone: Record<Moment["kind"], string> = {
  approved: "border-success bg-success",
  delivered: "border-primary bg-surface",
  overdueDoing: "border-danger bg-danger",
  overdueTodo: "border-danger bg-danger",
  waiting: "border-field bg-surface",
  doing: "border-primary bg-primary",
  starts: "border-field bg-surface",
  ready: "border-field bg-surface",
};

const rowClass = "relative grid min-w-0 grid-cols-[3rem_1.25rem_minmax(0,1fr)] gap-x-3 py-3";

export function DueDate({ date }: Readonly<{ date: string }>) {
  return (
    <p className="text-base leading-tight">
      <span className="block font-semibold">{shortDate(date)}</span>
      <span className="text-ink-muted">{weekday(date)}</span>
    </p>
  );
}

type Shared = Readonly<{ mission: Mission; team: TeamWork; me: string; today: string; nameOf: (id: string | null) => string }>;

function TaskRow({ entry, mission, team, me, today, nameOf }: Shared & Readonly<{ entry: ScheduledTask<TeamTask> }>) {
  const { task } = entry;
  const moment = momentOf(entry, today);
  const waiting = titlesOf(entry.waitingOn, mission.tasks);
  const isLate = moment.kind === "overdueDoing" || moment.kind === "overdueTodo";
  const progress = itemsProgress(task.items);
  const moves = mission.status === "open" ? boardMoves(task, me, team.canRun).filter((move) => move !== "start" || entry.waitingOn.length === 0) : [];
  return (
    <li className={rowClass} data-testid="line-task">
      <DueDate date={task.dueOn} />
      <span aria-hidden="true" className={`z-10 mt-0.5 size-5 rounded-full border-[3px] ${dotTone[moment.kind]}`} />
      <div className="flex min-w-0 flex-col gap-1">
        <h2 className="text-lg leading-snug font-bold break-words">
          <Link href={teamTaskPath(team.id, task.id)} className="underline decoration-line underline-offset-4">
            {task.title}
          </Link>
        </h2>
        <p className="text-base break-words">
          <span className={isLate ? "font-semibold text-danger" : undefined}>{momentText(moment, waiting)}</span>
          <span className="text-ink-muted"> · {nameOf(task.assigneeId)}</span>
        </p>
        {waiting && moment.kind !== "waiting" && <p className="text-base break-words">{line.waitingOn.replace("{titles}", () => waiting)}</p>}
        <RiskMark entry={entry} tasks={mission.tasks} />
        {dueAfterMission(task.dueOn, mission.dueOn) && <p className="text-base break-words">{text.lateForMission}</p>}
        {progress && <p className="text-base text-ink-muted">{text.itemsProgress.replace("{done}", String(progress.done)).replace("{total}", String(progress.total))}</p>}
        {moves.length > 0 && (
          <div className="flex min-w-0 flex-wrap gap-3 pt-1">
            {moves.map((move) => (
              <ActionButton key={move} action={move} target={task.id} back={team.id} label={moveLabel[move]} about={task.title} variant={move !== "return" && isPressing(entry, today) ? "primary" : "secondary"}>
                <input type="hidden" name="quadro" value={mission.id} />
                <input type="hidden" name="vista" value="cronograma" />
              </ActionButton>
            ))}
          </div>
        )}
      </div>
    </li>
  );
}

export function MissionLine({ entries, ...shared }: Shared & Readonly<{ entries: readonly ScheduledTask<TeamTask>[] }>) {
  const { today, mission } = shared;
  return (
    <div className="flex min-w-0 flex-col gap-3 md:hidden" data-testid="schedule-line">
      <p className="text-base text-ink-muted">{line.hint}</p>
      <div className="relative min-w-0 rounded-card border border-line bg-surface px-4 py-2">
        {/* O fio: passa pelo meio dos pontos (3rem da data + 0,75rem de vão + metade do ponto, mais a margem do cartão). */}
        <span aria-hidden="true" className="absolute top-5 bottom-8 left-[5.375rem] w-0.5 -translate-x-1/2 bg-line" />
        <ol className="min-w-0">
          {scheduleLine(entries, { today, missionDue: mission.dueOn }).map((row) => {
            if (row.kind === "task") return <TaskRow key={row.entry.task.id} entry={row.entry} {...shared} />;
            if (row.kind === "approvedBefore") {
              return (
                <li key="approvedBefore" className="relative z-10 border-b border-line bg-surface" data-testid="line-approved">
                  <details className="min-w-0">
                    <summary className="min-h-target cursor-pointer py-2 text-base font-semibold">{(row.entries.length === 1 ? line.approvedOne : line.approvedMany).replace("{count}", String(row.entries.length))}</summary>
                    <ol className="min-w-0">
                      {row.entries.map((entry) => (
                        <TaskRow key={entry.task.id} entry={entry} {...shared} />
                      ))}
                    </ol>
                  </details>
                </li>
              );
            }
            if (row.kind === "today") {
              return (
                <li key="today" className="relative z-10 my-2 rounded-control bg-ink px-3 py-1 text-base font-bold text-canvas" data-testid="line-today">
                  {line.today.replace("{date}", `${weekday(today)} ${shortDate(today)}`)}
                </li>
              );
            }
            return (
              <li key="missionDue" className={`${rowClass} items-center`} data-testid="line-mission-due">
                <DueDate date={mission.dueOn} />
                <span aria-hidden="true" className="z-10 size-5 rounded-sm border-[3px] border-ink bg-ink" />
                <p className="text-lg font-bold">{text.ganttMissionDue}</p>
              </li>
            );
          })}
        </ol>
      </div>
    </div>
  );
}
