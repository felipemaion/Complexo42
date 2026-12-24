// O cronograma de todas as missões juntas (#719, ADR 0024 §5). Uma lista só: o texto diz tudo e serve ao celular e ao
// leitor de tela; as barras, decorativas, entram a partir de 768 px. Cabe na largura, sem rolar para o lado, sem JavaScript.
import Link from "next/link";
import { instance } from "@config/instance";
import { MISSIONS_PAGE, scheduleLine, spanOn, type MissionGroup, type MissionsSchedule as Schedule, type MissionsWindow, type ScheduleAxis, type ScheduledTask, type ScheduleTask, type Span } from "@/modules/team-work";
import { buttonClass, textLinkClass } from "@/modules/ui";
import { missionSchedulePath, tasksSchedulePath, teamTaskPath } from "@/server/auth/routes";
import { FocusNew } from "./focus-new";
import { dateBr } from "./forms";
import { DueDate, lineGridClass, LineThread, MissionDueDot, MomentDot, MomentLine, shortDate, weekday } from "./schedule-line-parts";
import { barTone, HATCH } from "./schedule-parts";

const text = instance.teamWork;
const words = text.missionsSchedule;
const line = text.line;

/** A coluna dos nomes e a das barras, iguais no cabeçalho, na missão e na tarefa: é o que alinha o eixo. */
const gridClass = "md:grid md:grid-cols-[22rem_minmax(0,1fr)]";

/** A barra que continua além da borda termina reta e sem contorno daquele lado. */
const cutClass = ({ isCutStart, isCutEnd }: Span) => `${isCutStart ? "rounded-l-none border-l-0" : ""} ${isCutEnd ? "rounded-r-none border-r-0" : ""}`;

const missionAnchor = (missionId: string) => `missao-${missionId}`;

type Shared = Readonly<{ axis: ScheduleAxis; today: string; people: ReadonlyMap<string, string | null> }>;

/** As linhas do eixo atrás de cada barra. */
function Lane({ axis, children }: Readonly<{ axis: ScheduleAxis; children?: React.ReactNode }>) {
  return (
    <div aria-hidden="true" className="relative hidden min-h-14 overflow-hidden border-l border-line md:block">
      {axis.ticks.map((tick) => (
        <span key={tick.date} className="absolute inset-y-0 border-l border-line" style={{ left: `${tick.left}%` }} />
      ))}
      <span className="absolute inset-y-0 border-l-2 border-ink" style={{ left: `${axis.today}%` }} />
      {children}
    </div>
  );
}

function AxisHeader({ axis, today }: Readonly<{ axis: ScheduleAxis; today: string }>) {
  return (
    <div aria-hidden="true" className={`hidden border-b border-line text-base text-ink-muted ${gridClass}`}>
      <p className="self-end px-4 py-1">{words.axis}</p>
      <div className="relative h-16 overflow-hidden border-l border-line">
        <span className={`absolute top-1 rounded-control bg-ink px-2 font-bold whitespace-nowrap text-canvas ${axis.today > 80 ? "-translate-x-full" : ""}`} style={{ left: `${axis.today}%` }} data-testid="axis-today">
          {line.today.replace("{date}", shortDate(today))}
        </span>
        {axis.ticks.map((tick) => (
          <span key={tick.date} className="absolute bottom-1 border-l border-line pl-1" style={{ left: `${tick.left}%` }}>
            {shortDate(tick.date)}
          </span>
        ))}
      </div>
    </div>
  );
}

function TaskRow({ entry, group, axis, today, people }: Shared & Readonly<{ entry: ScheduledTask<ScheduleTask>; group: MissionGroup }>) {
  const { task } = entry;
  const tasks = group.entries.map((other) => other.task);
  const span = spanOn(axis, entry.start, task.dueOn);
  return (
    <li className={gridClass} data-testid="plan-task">
      <div className={`${lineGridClass} px-4 py-3 md:block md:py-2 md:pl-10`}>
        <div className="md:hidden">
          <DueDate date={task.dueOn} />
        </div>
        <div className="md:hidden">
          <MomentDot entry={entry} today={today} />
        </div>
        <div className="flex min-w-0 flex-col gap-1">
          <h3 className="text-base leading-snug font-bold break-words">
            <Link href={teamTaskPath(group.mission.teamId, task.id)} className="underline decoration-line underline-offset-4">
              {task.title}
            </Link>
          </h3>
          <MomentLine entry={entry} tasks={tasks} today={today} who={task.assigneeId === null ? text.noOne : (people.get(task.assigneeId) ?? text.unnamed)}>
            <span className="hidden whitespace-nowrap text-ink-muted md:inline"> · {words.dueShort.replace("{date}", shortDate(task.dueOn))}</span>
          </MomentLine>
        </div>
      </div>
      <Lane axis={axis}>
        {span && (
          <span
            className={`absolute top-1/2 h-6 min-w-2 -translate-y-1/2 rounded-control ${barTone(task.status, entry.isOverdue, entry.waitingOn.length > 0)} ${cutClass(span)}`}
            style={{ left: `${span.left}%`, width: `${span.width}%`, backgroundImage: entry.isOverdue ? HATCH : undefined }}
            data-testid="plan-bar"
          />
        )}
      </Lane>
    </li>
  );
}

/** As tarefas por prazo. No celular, com a marca de hoje e o prazo da missão no lugar deles; no computador, isso está no eixo. */
function MissionTasks({ group, ...shared }: Shared & Readonly<{ group: MissionGroup }>) {
  if (group.entries.length === 0) return <p className="px-4 pb-2 text-base text-ink-muted md:pl-10">{text.scheduleEmpty}</p>;
  return (
    <div className="relative min-w-0">
      <LineThread className="md:hidden" />
      <ol className="min-w-0">
        {scheduleLine(group.entries, { today: shared.today, missionDue: group.mission.dueOn }).map((row) => {
          if (row.kind === "task") return <TaskRow key={row.entry.task.id} entry={row.entry} group={group} {...shared} />;
          if (row.kind === "approvedBefore") {
            return (
              <li key="approvedBefore" className="relative z-10 bg-surface">
                <details className="min-w-0">
                  <summary className="min-h-target cursor-pointer px-4 py-2 text-base font-semibold md:pl-10">{(row.entries.length === 1 ? line.approvedOne : line.approvedMany).replace("{count}", String(row.entries.length))}</summary>
                  <ol className="min-w-0">
                    {row.entries.map((entry) => (
                      <TaskRow key={entry.task.id} entry={entry} group={group} {...shared} />
                    ))}
                  </ol>
                </details>
              </li>
            );
          }
          if (row.kind === "today") {
            return (
              <li key="today" className="relative z-10 mx-4 my-2 rounded-control bg-ink px-3 py-1 text-base font-bold text-canvas md:hidden" data-testid="plan-today">
                {line.today.replace("{date}", `${weekday(shared.today)} ${shortDate(shared.today)}`)}
              </li>
            );
          }
          return (
            <li key="missionDue" className={`${lineGridClass} items-center px-4 py-3 md:hidden`}>
              <DueDate date={group.mission.dueOn} />
              <MissionDueDot />
              <p className="text-base font-bold">{text.ganttMissionDue}</p>
            </li>
          );
        })}
      </ol>
    </div>
  );
}

function MissionRow({ group, teamName, isOpen, ...shared }: Shared & Readonly<{ group: MissionGroup; teamName: string | undefined; isOpen: boolean }>) {
  const { mission, summary } = group;
  const span = spanOn(shared.axis, group.start, mission.dueOn);
  const percent = summary.total === 0 ? 0 : Math.round((summary.approved / summary.total) * 100);
  const progress = summary.total === 0 ? text.summaryEmpty : (summary.total === 1 ? text.summaryApprovedOne : text.summaryApproved).replace("{approved}", String(summary.approved)).replace("{total}", String(summary.total));
  return (
    <li id={missionAnchor(mission.id)} className="min-w-0 border-b border-line last:border-b-0" data-testid="plan-mission">
      <details open={isOpen} className="group/missao min-w-0">
        <summary className={`cursor-pointer list-none hover:bg-soft focus-visible:-outline-offset-4 [&::-webkit-details-marker]:hidden ${gridClass}`}>
          <div className="flex min-w-0 items-start gap-2 px-4 py-3">
            <svg aria-hidden="true" viewBox="0 0 16 16" className="mt-1.5 size-4 shrink-0 group-open/missao:rotate-90">
              <path d="M5 2l6 6-6 6" fill="none" stroke="currentColor" strokeWidth="2.5" />
            </svg>
            <div className="flex min-w-0 grow flex-col gap-1">
              <h2 className="text-lg leading-snug font-bold break-words">{mission.title}</h2>
              <p className="text-base break-words text-ink-muted">
                {teamName} · <span className="whitespace-nowrap">{text.dueOn.replace("{date}", dateBr(mission.dueOn))}</span>
              </p>
              <p className="text-base break-words">
                {progress}
                {summary.overdue > 0 && <span className="font-semibold text-danger"> · {text.summaryOverdue.replace("{count}", String(summary.overdue))}</span>}
              </p>
              {/* No computador, o andamento está na barra da missão; o texto acima diz o mesmo. */}
              {summary.total > 0 && (
                <span aria-hidden="true" className="mt-1 block h-2 overflow-hidden rounded-control bg-soft md:hidden" data-testid="plan-progress">
                  <span className="block h-full bg-success" style={{ width: `${percent}%` }} />
                </span>
              )}
            </div>
          </div>
          <Lane axis={shared.axis}>
            {span && (
              <span className={`absolute top-1/2 h-4 min-w-2 -translate-y-1/2 overflow-hidden rounded-control border-2 border-ink bg-surface ${cutClass(span)}`} style={{ left: `${span.left}%`, width: `${span.width}%` }} data-testid="plan-mission-bar">
                <span className="block h-full bg-success" style={{ width: `${percent}%` }} />
              </span>
            )}
          </Lane>
        </summary>
        <MissionTasks group={group} {...shared} />
        <div className="px-4 pt-1 pb-4 md:pl-10">
          <Link href={missionSchedulePath(mission.teamId, mission.id)} aria-label={`${words.open}: ${mission.title}`} className={buttonClass("secondary", "md")}>
            {words.open}
          </Link>
        </div>
      </details>
    </li>
  );
}

const SHOW_LATE_ID = "mostrar-de-antes";
const fill = (template: string, part: MissionsWindow["late"]) => template.replace("{shown}", String(part.shown)).replace("{total}", String(part.total));

/** As de prazo antes desta semana que seguem abertas (#836): quantas são e o toque que as mostra. Nada quando cabe tudo. */
function LateMissions({ late, upcoming }: Pick<MissionsWindow, "late" | "upcoming">) {
  // Sem nenhuma desta semana em diante, as de antes são a própria lista: não há o que esconder.
  const canHide = late.shown > 0 && upcoming.total > 0 && late.total + upcoming.total > MISSIONS_PAGE;
  if (late.nextId === null && !canHide) return null;
  const hidden = late.total === 1 ? words.lateHiddenOne : words.lateHidden;
  return (
    <div className="flex min-w-0 flex-wrap items-center gap-x-4 gap-y-2" data-testid="late-missions">
      <p className="text-base">{fill(late.shown === 0 ? hidden : words.lateShown, late)}</p>
      {late.nextId && (
        <Link href={`${tasksSchedulePath({ upcoming: upcoming.shown, late: late.shown + MISSIONS_PAGE })}#${missionAnchor(late.nextId)}`} id={SHOW_LATE_ID} scroll={false} className={buttonClass("secondary", "md")}>
          {late.shown === 0 ? words.showLate : words.moreLate}
        </Link>
      )}
      {canHide && (
        <Link href={tasksSchedulePath({ upcoming: upcoming.shown })} scroll={false} className={textLinkClass()}>
          {words.hideLate}
        </Link>
      )}
    </div>
  );
}

/** `view`: o que o corte mostra e o que falta. A missão `openId` já vem aberta. */
export function MissionsSchedule({ schedule, view, teamNames, people, today }: Readonly<{ schedule: Schedule; view: MissionsWindow; teamNames: ReadonlyMap<string, string>; people: ReadonlyMap<string, string | null>; today: string }>) {
  const { groups, axis } = schedule;
  const { upcoming, late } = view;
  return (
    <div className="flex min-w-0 flex-col gap-3" data-testid="missions-schedule">
      <FocusNew ids={groups.map((group) => missionAnchor(group.mission.id))} fallbackId={SHOW_LATE_ID} />
      <p className="text-base text-ink-muted">{words.hint}</p>
      <LateMissions late={late} upcoming={upcoming} />
      <div className="min-w-0 overflow-hidden rounded-card border border-line bg-surface">
        <AxisHeader axis={axis} today={today} />
        <ol className="min-w-0">
          {groups.map((group) => (
            <MissionRow key={group.mission.id} group={group} teamName={teamNames.get(group.mission.teamId)} isOpen={group.mission.id === view.openId} axis={axis} today={today} people={people} />
          ))}
        </ol>
      </div>
      {upcoming.nextId && (
        <div className="flex min-w-0 flex-wrap items-center gap-x-4 gap-y-2" data-testid="more-missions">
          <p className="text-base">{fill(words.upcoming, upcoming)}</p>
          <Link href={`${tasksSchedulePath({ upcoming: upcoming.shown + MISSIONS_PAGE, late: late.shown })}#${missionAnchor(upcoming.nextId)}`} scroll={false} className={buttonClass("secondary", "md")}>
            {words.more}
          </Link>
        </div>
      )}
      <p className="hidden text-base text-ink-muted md:block">{words.legend}</p>
    </div>
  );
}
