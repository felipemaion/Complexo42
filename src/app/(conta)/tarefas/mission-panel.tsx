// As missões ao lado da agenda (#719): andamento, filtro por missão e o caminho curto para o cronograma. Os filtros são
// links: funcionam sem JavaScript e pelo teclado.
import Link from "next/link";
import { instance } from "@config/instance";
import type { MissionCard } from "@/modules/team-work";
import { buttonClass, textLinkClass } from "@/modules/ui";
import { missionSchedulePath, TASKS_PATH, tasksOfMissionPath } from "@/server/auth/routes";
import { dateBr } from "./forms";
import { MissionSummaryLine } from "./schedule-parts";

const text = instance.teamWork;
const panel = text.missionPanel;

/** No celular, uma fila que rola para o lado, para a agenda continuar perto do topo; no computador, uma coluna. */
export function MissionPanel({ missions, selected }: Readonly<{ missions: readonly MissionCard[]; selected?: string }>) {
  // Com uma equipe só, o nome dela em cada cartão não diz nada de novo.
  const hasManyTeams = new Set(missions.map((mission) => mission.teamId)).size > 1;
  // A escolhida vem primeiro: no celular, a fila recomeça do início a cada página e a esconderia.
  const ordered = missions.toSorted((a, b) => Number(b.id === selected) - Number(a.id === selected));
  return (
    <nav aria-label={panel.title} className="flex min-w-0 flex-col gap-3" data-testid="mission-panel">
      <h2 className="text-xl font-bold">{panel.title}</h2>
      <ul className="flex min-w-0 snap-x gap-3 overflow-x-auto pb-2 lg:flex-col lg:overflow-visible lg:pb-0">
        {ordered.map((mission) => {
          const isSelected = mission.id === selected;
          return (
            <li
              key={mission.id}
              className={`flex min-w-0 shrink-0 snap-start flex-col gap-2 rounded-card border bg-surface p-4 lg:w-auto ${missions.length > 1 ? "w-[17rem]" : "w-full"} ${isSelected ? "border-primary ring-1 ring-primary ring-inset" : "border-line"}`}
              data-testid="mission-card"
            >
              <h3 className="text-lg leading-snug font-bold break-words">
                <Link href={isSelected ? TASKS_PATH : tasksOfMissionPath(mission.id)} aria-current={isSelected ? "true" : undefined} className="flex min-h-target items-center underline decoration-line underline-offset-4">
                  {mission.title}
                </Link>
              </h3>
              <p className="text-base break-words text-ink-muted">
                {hasManyTeams && `${mission.teamName} · `}
                <span className="whitespace-nowrap">{text.dueOn.replace("{date}", dateBr(mission.dueOn))}</span>
              </p>
              {mission.summary ? <MissionSummaryLine summary={mission.summary} /> : <p className="text-base text-ink-muted">{panel.noProgress}</p>}
              <Link href={missionSchedulePath(mission.teamId, mission.id)} aria-label={`${text.viewSchedule}: ${mission.title}`} className={`${buttonClass("secondary", "md")} mt-auto w-fit`}>
                {text.viewSchedule}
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
