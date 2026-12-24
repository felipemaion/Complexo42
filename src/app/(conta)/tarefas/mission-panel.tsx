// As missões ao lado da agenda (#719): andamento, filtro por missão e o caminho curto para o cronograma. Os filtros são
// links: funcionam sem JavaScript e pelo teclado.
import Link from "next/link";
import { instance } from "@config/instance";
import type { MissionCard, MissionSummary } from "@/modules/team-work";
import { buttonClass, textLinkClass } from "@/modules/ui";
import { missionSchedulePath, TASKS_PATH, tasksOfMissionPath } from "@/server/auth/routes";
import { dateBr } from "./forms";
import { MissionSummaryLine } from "./schedule-parts";

const text = instance.teamWork;
const panel = text.missionPanel;

/** O andamento em uma linha, para o celular; no computador, vale o `MissionSummaryLine` inteiro. */
function ShortProgress({ summary }: Readonly<{ summary: MissionSummary }>) {
  if (summary.total === 0) return <p className="text-base text-ink-muted">{text.summaryEmpty}</p>;
  return (
    <>
      <p className="text-base break-words">
        {panel.progressShort.replace("{approved}", String(summary.approved)).replace("{total}", String(summary.total))}
        {summary.overdue > 0 && ` · ${text.summaryOverdue.replace("{count}", String(summary.overdue))}`}
      </p>
      <span aria-hidden="true" className="block h-2 overflow-hidden rounded-control bg-soft">
        <span className="block h-full bg-success" style={{ width: `${Math.round((summary.approved / summary.total) * 100)}%` }} />
      </span>
    </>
  );
}

/**
 * No celular, uma fila baixa que rola para o lado, para a primeira tarefa aparecer sem rolar a página (#846): nome e
 * andamento. O prazo e "Ver no cronograma" ficam na escolhida, e a aba "Cronograma" tem todas. No computador, uma coluna.
 */
export function MissionPanel({ missions, selected }: Readonly<{ missions: readonly MissionCard[]; selected?: string }>) {
  // Com uma equipe só, o nome dela em cada cartão não diz nada de novo.
  const hasManyTeams = new Set(missions.map((mission) => mission.teamId)).size > 1;
  // A escolhida vem primeiro: no celular, a fila recomeça do início a cada página e a esconderia.
  const ordered = missions.toSorted((a, b) => Number(b.id === selected) - Number(a.id === selected));
  return (
    <nav aria-label={panel.title} className="flex min-w-0 flex-col gap-3" data-testid="mission-panel">
      <h2 className="sr-only text-xl font-bold lg:not-sr-only">{panel.title}</h2>
      <ul className="flex min-w-0 snap-x gap-3 overflow-x-auto pb-2 lg:flex-col lg:overflow-visible lg:pb-0">
        {ordered.map((mission) => {
          const isSelected = mission.id === selected;
          const wideOnly = isSelected ? "" : "max-lg:hidden";
          return (
            <li
              key={mission.id}
              className={`flex min-w-0 shrink-0 snap-start flex-col gap-1 rounded-card border bg-surface px-4 py-2 lg:w-auto lg:gap-2 lg:py-4 ${missions.length > 1 ? "w-[85%] max-w-[18rem] lg:max-w-none" : "w-full"} ${isSelected ? "border-primary ring-1 ring-primary ring-inset" : "border-line"}`}
              data-testid="mission-card"
            >
              <h3 className="text-lg leading-snug font-bold break-words">
                <Link href={isSelected ? TASKS_PATH : tasksOfMissionPath(mission.id)} aria-current={isSelected ? "true" : undefined} className="flex min-h-target items-center underline decoration-line underline-offset-4">
                  {mission.title}
                </Link>
              </h3>
              <p className={`text-base break-words text-ink-muted ${hasManyTeams ? "" : wideOnly}`}>
                {hasManyTeams && mission.teamName}
                {hasManyTeams && <span className={wideOnly}> · </span>}
                <span className={`whitespace-nowrap ${wideOnly}`}>{text.dueOn.replace("{date}", dateBr(mission.dueOn))}</span>
              </p>
              {mission.summary ? (
                <>
                  <div className="flex min-w-0 flex-col gap-1 pb-1 lg:hidden">
                    <ShortProgress summary={mission.summary} />
                  </div>
                  <div className="max-lg:hidden">
                    <MissionSummaryLine summary={mission.summary} />
                  </div>
                </>
              ) : (
                <p className="text-base text-ink-muted">{panel.noProgress}</p>
              )}
              <Link href={missionSchedulePath(mission.teamId, mission.id)} aria-label={`${panel.schedule}: ${mission.title}`} className={`${buttonClass("secondary", "md")} mt-auto w-fit ${wideOnly}`}>
                {panel.schedule}
              </Link>
            </li>
          );
        })}
      </ul>
    </nav>
  );
}

/** Diz o que está filtrado e como voltar a ver tudo. */
export function MissionFilterNote({ title }: Readonly<{ title: string }>) {
  return (
    <p className="flex min-w-0 flex-wrap items-baseline gap-x-3 text-base" data-testid="mission-filter">
      <span className="min-w-0 break-words">{panel.filtered.replace("{title}", () => title)}</span>
      <Link href={TASKS_PATH} className={textLinkClass()}>
        {panel.all}
      </Link>
    </p>
  );
}
