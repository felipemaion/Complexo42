// O cronograma no celular (ADR 0024 §5): uma linha do tempo por prazo, com a marca de hoje e uma frase por tarefa no
// lugar da barra. A cor do ponto só repete o que a frase diz. Sem JavaScript.
import Link from "next/link";
import { instance } from "@config/instance";
import { boardMoves, dueAfterMission, isPressing, itemsProgress, momentOf, riskCause, scheduleLine, type BoardMove, type Mission, type Moment, type PlannedTask, type ScheduledTask, type TeamTask, type TeamWork } from "@/modules/team-work";
import { teamTaskPath } from "@/server/auth/routes";
import { markClass, RiskMark } from "./dependency-parts";
import { ActionButton, dateBr } from "./forms";

const text = instance.teamWork;
const line = text.line;
const moveLabel: Record<BoardMove, string> = { start: text.start, deliver: text.deliver, approve: text.approve, return: text.giveBack };

const daysText = (days: number) => (days === 1 ? line.dayOne : line.dayMany.replace("{count}", String(days)));
export const weekday = (date: string) => new Intl.DateTimeFormat("pt-BR", { weekday: "short", timeZone: "UTC" }).format(new Date(`${date}T00:00:00Z`)).replace(".", "");
export const shortDate = (date: string) => dateBr(date).slice(0, 5);

/** Quem espera outra diz qual; assim a mesma coisa não aparece duas vezes. */
function momentText({ kind, days }: Moment, waiting: string): string {
  if (kind === "approved") return text.status.approved;
  if (kind === "waiting") return line.waitingOn.replace("{titles}", () => waiting);
  if (kind === "doing" && days === 0) return line.doingToday;
  return line[kind].replace("{days}", daysText(days));
}

/** O que segura a tarefa. A anterior que ameaça o prazo leva o motivo ao lado do nome, para não ser dita duas vezes. */
function waitingText({ waitingOn, threatenedBy }: ScheduledTask, tasks: readonly PlannedTask[], today: string): string {
  return waitingOn
    .flatMap((id) => {
      const before = tasks.find((task) => task.id === id);
      if (!before) return [];
      if (!threatenedBy.includes(id)) return [before.title];
      const reason = line.riskShort[riskCause(before, today)].replace("{date}", shortDate(before.dueOn));
      return [line.waitingRisk.replace("{reason}", reason).replace("{title}", () => before.title)];
    })
    .join(", ");
}

/** A frase da tarefa, com quem faz, e a marca de risco: a mesma no cronograma de uma missão e no de todas (#844). */
export function MomentLine({ entry, tasks, today, who, children }: Readonly<{ entry: ScheduledTask; tasks: readonly PlannedTask[]; today: string; who: string; children?: React.ReactNode }>) {
  const moment = momentOf(entry, today);
  const waiting = waitingText(entry, tasks, today);
  // Com todas as ameaças já ditas na espera, basta a palavra; senão, a marca traz o motivo.
  const isRiskSaid = waiting !== "" && entry.threatenedBy.every((id) => entry.waitingOn.includes(id));
  return (
    <>
      <p className="text-base break-words">
        <span className={entry.isOverdue ? "font-semibold text-danger" : undefined}>{momentText(moment, waiting)}</span>
        <span className="text-ink-muted"> · {who}</span>
        {children}
      </p>
      {waiting && moment.kind !== "waiting" && <p className="text-base break-words">{line.waitingOn.replace("{titles}", () => waiting)}</p>}
      {entry.isAtRisk && isRiskSaid ? (
        <span className={`${markClass} border-warning bg-warning-soft`} data-testid="at-risk">
          {text.atRisk}
        </span>
      ) : (
        <RiskMark entry={entry} tasks={tasks} />
      )}
    </>
  );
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

/** A data, o ponto e o texto. */
export const lineGridClass = "grid min-w-0 grid-cols-[3rem_1.25rem_minmax(0,1fr)] gap-x-3";
const rowClass = `relative ${lineGridClass} py-3`;

/** O ponto da tarefa no fio; a cor só repete a frase. */
export function MomentDot({ entry, today }: Readonly<{ entry: ScheduledTask; today: string }>) {
  return <span aria-hidden="true" className={`relative z-10 mt-0.5 block size-5 rounded-full border-[3px] ${dotTone[momentOf(entry, today).kind]}`} data-testid="moment-dot" />;
}
export function MissionDueDot() {
  return <span aria-hidden="true" className="relative z-10 block size-5 rounded-sm border-[3px] border-ink bg-ink" />;
}
/** O fio: passa pelo meio dos pontos (1rem da margem + 3rem da data + 0,75rem de vão + metade do ponto). */
export function LineThread({ className = "" }: Readonly<{ className?: string }>) {
  return <span aria-hidden="true" className={`absolute top-5 bottom-8 left-[5.375rem] w-0.5 -translate-x-1/2 bg-line ${className}`} />;
}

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
  const progress = itemsProgress(task.items);
  const moves = mission.status === "open" ? boardMoves(task, me, team.canRun).filter((move) => move !== "start" || entry.waitingOn.length === 0) : [];
  return (
    <li className={rowClass} data-testid="line-task">
      <DueDate date={task.dueOn} />
      <MomentDot entry={entry} today={today} />
      <div className="flex min-w-0 flex-col gap-1">
        <h2 className="text-lg leading-snug font-bold break-words">
          <Link href={teamTaskPath(team.id, task.id)} className="underline decoration-line underline-offset-4">
            {task.title}
          </Link>
        </h2>
        <MomentLine entry={entry} tasks={mission.tasks} today={today} who={nameOf(task.assigneeId)} />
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
        <LineThread />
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
                <MissionDueDot />
                <p className="text-lg font-bold">{text.ganttMissionDue}</p>
              </li>
            );
          })}
        </ol>
      </div>
    </div>
  );
}
