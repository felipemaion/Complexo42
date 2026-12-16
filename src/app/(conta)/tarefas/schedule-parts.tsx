// Vistas da missão (ADR 0024 §5): as abas e o cronograma. Gantt em HTML e SVG a partir de 768 px, agenda por semana no
// celular. No desktop, as barras são links com o nome completo, para o leitor de tela e o teclado. Sem biblioteca, sem animação, sem JavaScript.
import Link from "next/link";
import { instance } from "@config/instance";
import { agendaGroups, ganttLayout, itemsProgress, type AgendaGroup, type GanttScale, type MissionSummary, type ScheduledTask, type TeamTask } from "@/modules/team-work";
import { missionBoardPath, missionListPath, missionSchedulePath, taskAnchor, teamWorkPath } from "@/server/auth/routes";
import { DependencyMarks } from "./dependency-parts";
import { dateBr, OverdueMark } from "./forms";
import { ItemsBadge } from "./item-parts";

const text = instance.teamWork;
type Entry = ScheduledTask<TeamTask>;

/** Quadro | Lista | Cronograma: links comuns, com a aba atual marcada para o leitor de tela. */
export function MissionTabs({ teamId, missionId, current }: Readonly<{ teamId: string; missionId: string; current: "board" | "list" | "schedule" }>) {
  const tabs = [
    { key: "board", href: missionBoardPath(teamId, missionId), label: text.viewBoard },
    { key: "list", href: missionListPath(teamId, missionId), label: text.viewList },
    { key: "schedule", href: missionSchedulePath(teamId, missionId), label: text.viewSchedule },
  ] as const;
  return (
    <nav aria-label={text.missionViews} className="flex min-w-0 flex-wrap gap-2">
      {tabs.map((tab) => (
        <Link
          key={tab.key}
          href={tab.href}
          aria-current={tab.key === current ? "page" : undefined}
          className="rounded-control border-2 border-line px-4 py-2 text-base font-semibold aria-[current=page]:border-primary aria-[current=page]:bg-soft"
        >
          {tab.label}
        </Link>
      ))}
    </nav>
  );
}

export const titlesOf = (ids: readonly string[], tasks: readonly TeamTask[]) => ids.map((id) => tasks.find((t) => t.id === id)?.title ?? "").filter(Boolean).join(", ");

/** As palavras que a cor não diz sozinha: situação, atrasada, esperando e em risco. */
export function statusWords(entry: Entry): string {
  return [text.status[entry.task.status as keyof typeof text.status], entry.isOverdue && text.overdue, entry.waitingOn.length > 0 && text.waitingShort, entry.isAtRisk && text.atRisk]
    .filter(Boolean)
    .join(" · ");
}

/** " · 2/5" dentro da barra (o nome acessível da barra já traz a frase inteira). */
function itemsShort(items: TeamTask["items"]): string {
  const progress = itemsProgress(items);
  return progress ? ` · ${text.itemsShort.replace("{done}", String(progress.done)).replace("{total}", String(progress.total))}` : "";
}

function barName(entry: Entry, tasks: readonly TeamTask[]): string {
  const base = text.barLabel
    .replace("{title}", () => entry.task.title)
    .replace("{status}", () => statusWords(entry).toLowerCase())
    .replace("{start}", dateBr(entry.start))
    .replace("{due}", dateBr(entry.task.dueOn));
  const waiting = titlesOf(entry.waitingOn, tasks);
  // Subitens (ADR 0025): o nome da barra diz "2 de 5 subitens feitos".
  const progress = itemsProgress(entry.task.items);
  const items = progress ? `. ${text.itemsProgress.replace("{done}", String(progress.done)).replace("{total}", String(progress.total))}` : "";
  return (waiting ? `${base}. ${text.waitingOn.replace("{titles}", () => waiting)}` : base) + items;
}

/**
 * Fundo e borda da barra num lugar só (a ordem das classes no CSS gerado decidiria um conflito). A atrasada leva a borda
 * e a listra de perigo; a que espera, o contorno tracejado. A palavra está no nome do link e na coluna de nomes.
 */
function barTone(status: string, isOverdue: boolean, isWaiting: boolean): string {
  let fill = "bg-surface";
  let border = "border-ink-muted";
  if (status === "doing") [fill, border] = ["bg-primary", "border-primary"];
  if (status === "delivered") [fill, border] = ["bg-soft", "border-primary"];
  if (status === "approved") [fill, border] = ["bg-success", "border-success"];
  if (isOverdue) border = "border-danger text-danger";
  return `${fill} border-2 ${border} ${isWaiting ? "border-dashed" : "border-solid"}`;
}
/** Atrasada: listras na cor do texto da barra (`text-danger`), que não tem texto. */
const HATCH = "repeating-linear-gradient(135deg, currentColor 0 4px, transparent 4px 9px)";
const SCALE: GanttScale = { dayWidthPx: 28, rowHeightPx: 56, barHeightPx: 24, headerHeightPx: 32, arrowGapPx: 8, minBarWidthPx: 56 };
/** A faixa abaixo das barras com os nomes das linhas: "Hoje" numa altura, "Prazo da missão" na outra, sem se sobrepor. */
const FOOTER_PX = 56;

/** O Gantt: a coluna de nomes fica fixa; só a área das barras rola para o lado. */
export function MissionGantt({ entries, tasks, teamId, today, missionDue }: Readonly<{ entries: readonly Entry[]; tasks: readonly TeamTask[]; teamId: string; today: string; missionDue: string }>) {
  const layout = ganttLayout(entries, { today, missionDue }, SCALE);
  const byId = new Map(entries.map((e) => [e.task.id, e]));
  return (
    <div className="hidden min-w-0 flex-col gap-3 md:flex" data-testid="gantt">
      <p className="text-base">{text.scheduleIntro}</p>
      <div className="grid min-w-0 grid-cols-[20rem_minmax(0,1fr)] rounded-card border border-line">
        <ol className="min-w-0 border-r border-line" style={{ paddingTop: SCALE.headerHeightPx }} aria-hidden="true">
          {entries.map((entry) => (
            <li key={entry.task.id} className="flex min-w-0 flex-col justify-center px-3" style={{ height: SCALE.rowHeightPx }}>
              <span className="truncate text-base font-semibold">
                {entry.task.title}
                {itemsShort(entry.task.items)}
              </span>
              <span className="truncate text-base text-ink-muted">{statusWords(entry)}</span>
            </li>
          ))}
        </ol>
        <div className="min-w-0 overflow-x-auto" role="region" aria-label={text.ganttRegion} tabIndex={0}>
          <div className="relative" style={{ width: layout.width, height: layout.height + FOOTER_PX }}>
            {layout.weeks.map((week) => (
              <div key={week.date} aria-hidden="true" className="absolute top-0 bottom-0 border-l border-line" style={{ left: week.x }}>
                <span className="block px-1 text-base text-ink-muted">{dateBr(week.date).slice(0, 5)}</span>
              </div>
            ))}
            <div aria-hidden="true" className="absolute top-0 border-l-2 border-ink" style={{ left: layout.todayX, height: layout.height + FOOTER_PX / 2 }} data-testid="gantt-today">
              <span className="absolute bottom-0 left-1 whitespace-nowrap text-base font-semibold">{text.ganttToday}</span>
            </div>
            <div aria-hidden="true" className="absolute top-0 bottom-0 border-l-2 border-dashed border-danger" style={{ left: layout.missionDueX }}>
              {/* À esquerda da linha: o prazo da missão costuma ser o fim do eixo, e o nome não cabe à direita. */}
              <span className="absolute right-1 bottom-0 whitespace-nowrap text-base font-semibold">{text.ganttMissionDue}</span>
            </div>
            <svg aria-hidden="true" className="pointer-events-none absolute inset-0" width={layout.width} height={layout.height}>
              <defs>
                <marker id="seta" viewBox="0 0 8 8" refX="7" refY="4" markerWidth="8" markerHeight="8" orient="auto">
                  <path d="M0,0 L8,4 L0,8 z" className="fill-ink-muted" />
                </marker>
                <marker id="seta-conflito" viewBox="0 0 8 8" refX="7" refY="4" markerWidth="8" markerHeight="8" orient="auto">
                  <path d="M0,0 L8,4 L0,8 z" className="fill-danger" />
                </marker>
              </defs>
              {layout.arrows.map((arrow) => (
                <polyline
                  key={`${arrow.from}-${arrow.to}`}
                  points={arrow.points.map(([x, y]) => `${x},${y}`).join(" ")}
                  fill="none"
                  className={arrow.isConflict ? "stroke-danger" : "stroke-ink-muted"}
                  strokeWidth={2}
                  strokeDasharray={arrow.isConflict ? "5 4" : undefined}
                  markerEnd={`url(#${arrow.isConflict ? "seta-conflito" : "seta"})`}
                />
              ))}
            </svg>
            {layout.bars.map((bar) => {
              const entry = byId.get(bar.id);
              if (!entry) return null;
              return (
                <Link
                  key={bar.id}
                  href={`${teamWorkPath(teamId)}#${taskAnchor(bar.id)}`}
                  aria-label={barName(entry, tasks)}
                  data-testid="gantt-bar"
                  className={`absolute rounded-control focus-visible:outline-4 focus-visible:outline-offset-2 focus-visible:outline-focus ${barTone(entry.task.status, entry.isOverdue, entry.waitingOn.length > 0)}`}
                  style={{ left: bar.x, top: bar.y, width: bar.width, height: bar.height, backgroundImage: entry.isOverdue ? HATCH : undefined }}
                />
              );
            })}
          </div>
        </div>
      </div>
      <details className="min-w-0">
        <summary className="cursor-pointer py-2 text-base font-semibold">{text.legendTitle}</summary>
        <ul className="flex flex-col gap-1 pt-1 text-base">
          <li>{text.legendOverdue}</li>
          <li>{text.legendWaiting}</li>
          <li>{text.legendConflict}</li>
          <li>{text.legendLines}</li>
        </ul>
      </details>
    </div>
  );
}

function groupTitle(group: AgendaGroup<TeamTask>): string {
  if (group.kind === "overdue") return text.agendaOverdue;
  if (group.kind === "done") return text.agendaDone.replace("{count}", String(group.items.length));
  return (group.isCurrent ? text.agendaThisWeek : text.agendaWeek).replace("{from}", dateBr(group.from)).replace("{to}", dateBr(group.to));
}

export function AgendaCard({ entry, tasks, nameOf }: Readonly<{ entry: Entry; tasks: readonly TeamTask[]; nameOf: (id: string | null) => string }>) {
  const { task } = entry;
  const unlocks = titlesOf(entry.unlocks, tasks);
  return (
    <li className="flex min-w-0 flex-col gap-2 border-t border-line pt-3" data-testid="agenda-task">
      <h3 className="text-lg font-bold break-words">{task.title}</h3>
      <OverdueMark dueOn={task.dueOn} status={task.status} />
      <DependencyMarks task={task} entry={entry} tasks={tasks} />
      <ItemsBadge items={task.items} />
      <p className="text-base break-words text-ink-muted">
        {text.status[task.status as keyof typeof text.status]} · {nameOf(task.assigneeId)} · {text.dueOn.replace("{date}", dateBr(task.dueOn))}
      </p>
      {task.startsOn && <p className="text-base text-ink-muted">{text.startsOn.replace("{date}", dateBr(task.startsOn))}</p>}
      {unlocks && <p className="text-base break-words">{text.unlocks.replace("{titles}", () => unlocks)}</p>}
    </li>
  );
}

/**
 * A agenda: atrasadas, semanas pelo prazo e as aprovadas, recolhidas. Só abaixo de 768 px: no desktop, cada barra do
 * Gantt é um link cujo nome diz a situação, as datas e o que espera (sem foco escondido em conteúdo `sr-only`).
 */
export function MissionAgenda({ entries, tasks, today, nameOf }: Readonly<{ entries: readonly Entry[]; tasks: readonly TeamTask[]; today: string; nameOf: (id: string | null) => string }>) {
  return (
    <div className="flex min-w-0 flex-col gap-4 md:hidden" data-testid="agenda">
      {agendaGroups(entries, today).map((group) => {
        const key = group.kind === "week" ? group.from : group.kind;
        const list = (
          <ul className="flex min-w-0 flex-col gap-3">
            {group.items.map((entry) => (
              <AgendaCard key={entry.task.id} entry={entry} tasks={tasks} nameOf={nameOf} />
            ))}
          </ul>
        );
        if (group.kind === "done") {
          return (
            <details key={key} className="min-w-0 rounded-card border border-line p-4" data-testid="agenda-done">
              <summary className="cursor-pointer text-xl font-bold">{groupTitle(group)}</summary>
              {list}
            </details>
          );
        }
        return (
          <section key={key} aria-labelledby={`agenda-${key}`} className="flex min-w-0 flex-col gap-2 rounded-card border border-line p-4" data-testid={`agenda-${group.kind}`}>
            <h2 id={`agenda-${key}`} className="text-xl font-bold">
              {groupTitle(group)}
            </h2>
            {list}
          </section>
        );
      })}
    </div>
  );
}

/** "N de M aprovadas" com a barra de progresso (decorativa: o número está no texto) e as contagens que pedem atenção. */
export function MissionSummaryLine({ summary }: Readonly<{ summary: MissionSummary }>) {
  const percent = summary.total === 0 ? 0 : Math.round((summary.approved / summary.total) * 100);
  const alerts = [
    summary.overdue > 0 && text.summaryOverdue.replace("{count}", String(summary.overdue)),
    summary.waiting > 0 && text.summaryWaiting.replace("{count}", String(summary.waiting)),
    summary.unassigned > 0 && text.summaryUnassigned.replace("{count}", String(summary.unassigned)),
  ].filter(Boolean);
  return (
    <div className="flex min-w-0 flex-col gap-2" data-testid="mission-summary">
      <p className="text-base font-semibold">
        {text.summaryApproved.replace("{approved}", String(summary.approved)).replace("{total}", String(summary.total))}
      </p>
      <div aria-hidden="true" className="h-2 w-full max-w-md overflow-hidden rounded-control bg-soft">
        <div className="h-full bg-success" style={{ width: `${percent}%` }} />
      </div>
      {alerts.length > 0 && <p className="text-base break-words">{alerts.join(" · ")}</p>}
    </div>
  );
}
