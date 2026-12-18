import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { instance } from "@config/instance";
import { sessionHouseClient } from "@/modules/houses";
import {
  boardColumns,
  boardMoves,
  dueAfterMission,
  filterEntries,
  filterQuery,
  filterValues,
  missionSummary,
  parseMissionFilter,
  readTeamWork,
  scheduleTasks,
  situationFilters,
  todayBr,
  type BoardMove,
  type MissionFilter,
  type TeamWork,
} from "@/modules/team-work";
import { readManagedTeams } from "@/modules/teams";
import { missionBoardPath, teamTimelinePath, teamWorkPath } from "@/server/auth/routes";
import { requireUserClient } from "@/server/auth/session";
import { decryptField } from "@/server/crypto";
import { buttonClass, cardClass, fieldClass, noticeClass, PageShell, textLinkClass } from "@/modules/ui";
import { DependencyMarks } from "../../../../dependency-parts";
import { ActionButton, dateBr, Field, Outcome, OverdueMark } from "../../../../forms";
import { MissionSummaryLine, MissionTabs } from "../../../../schedule-parts";

export const metadata: Metadata = { title: instance.teamWork.boardTitle };

const text = instance.teamWork;
const moveLabel: Record<BoardMove, string> = { start: text.start, deliver: text.deliver, approve: text.approve, return: text.giveBack };

type Props = Readonly<{
  params: Promise<{ id: string; missao: string }>;
  searchParams: Promise<{ erro?: string; ok?: string; pessoa?: string; situacao?: string; minhas?: string }>;
}>;

/** Filtros por GET (sem JavaScript): pessoa e situação. "Limpar filtros" só aparece com filtro ligado. */
function Filters({ path, filter, team, me }: Readonly<{ path: string; filter: MissionFilter; team: TeamWork; me: string }>) {
  const others = team.people.filter((p) => p.isMember && p.id !== me);
  const values = filterValues(filter);
  const filtered = filterQuery(filter) !== "";
  // Recolhido sem filtro ligado, para o quadro subir no celular (como a busca de pessoas, #714).
  return (
    <details open={filtered} className="group min-w-0 rounded-control border border-line px-3" data-testid="filters">
      <summary className="flex min-h-11 cursor-pointer list-none items-center gap-2 text-lg font-semibold [&::-webkit-details-marker]:hidden">
        <span aria-hidden="true" className="transition-transform group-open:rotate-90 motion-reduce:transition-none">
          ▸
        </span>
        {text.filterLegend}
      </summary>
        <form method="get" action={path} className="flex min-w-0 flex-col gap-3 pb-3 sm:flex-row sm:flex-wrap sm:items-end" aria-label={text.filterLegend}>
          <Field label={text.filterPerson}>
            <select name="pessoa" defaultValue={values.pessoa} className={fieldClass()}>
              <option value="todas">{text.personAll}</option>
              <option value="minhas">{text.onlyMine}</option>
              <option value="ninguem">{text.personNone}</option>
              {others.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.name ?? text.unnamed}
                </option>
              ))}
            </select>
          </Field>
          <Field label={text.filterSituation}>
            <select name="situacao" defaultValue={values.situacao} className={fieldClass()}>
              {situationFilters.map((s) => (
                <option key={s} value={filterValues({ person: "all", situation: s }).situacao}>
                  {text.situations[s]}
                </option>
              ))}
            </select>
          </Field>
          <button type="submit" className={buttonClass("secondary", "md")}>
            {text.applyFilters}
          </button>
          {filtered && (
            <Link href={path} className={`${textLinkClass()} self-start sm:self-center`}>
              {text.clearFilters}
            </Link>
          )}
        </form>
    </details>
  );
}

// O quadro de uma missão (#432, ADR 0019 §3; ADR 0024 §5): as colunas são o `status`, com resumo, filtros e contagem.
// Move por botão (teclado e toque); cada função do banco confere quem chama (R15). Sem contagem por pessoa. Quem não é
// membro nem coordena recebe 404.
export default async function MissionBoardPage({ params, searchParams }: Props) {
  const { user } = await requireUserClient();
  const client = await sessionHouseClient();
  if (!client) notFound();
  const [{ id, missao }, query] = await Promise.all([params, searchParams]);
  const managed = await readManagedTeams(client, user.id);
  const team = await readTeamWork(client, id, user.id, managed.teams.some((t) => t.id === id), decryptField);
  const mission = team?.missions.find((m) => m.id === missao);
  if (!team || !mission) notFound();
  const filter = parseMissionFilter(query);
  const kept = [...new URLSearchParams(filterQuery(filter))];
  const path = missionBoardPath(team.id, mission.id);
  // ADR 0024: quem a tarefa espera e o risco. Enquanto espera, "Iniciar" não aparece (P2); o banco recusa de todo jeito.
  const entries = scheduleTasks(mission.tasks, todayBr());
  const schedule = new Map(entries.map((entry) => [entry.task.id, entry]));
  const shown = filterEntries(entries, filter, user.id).map((entry) => entry.task);
  const nameOf = (personId: string) => team.people.find((p) => p.id === personId)?.name ?? text.unnamed;
  const canCreate = mission.status === "open" && (team.canRun || team.people.some((p) => p.id === user.id && p.isMember));
  return (
    <PageShell width="wide">
      <h1 className="text-3xl font-bold break-words sm:text-4xl">{mission.title}</h1>
      <p className="text-base break-words text-ink-muted">
        {team.name} · {text.missionStatus[mission.status]} · {text.dueOn.replace("{date}", dateBr(mission.dueOn))}
      </p>
      <MissionTabs teamId={team.id} missionId={mission.id} current="board" />
      <Outcome ok={query.ok} error={query.erro} />
      {mission.tasks.length === 0 ? (
        <div className={`${cardClass()} items-start`} data-testid="mission-empty">
          <p className="text-base">{text.missionEmpty}</p>
          {canCreate && (
            <Link href={`${teamWorkPath(team.id)}?abrir=${mission.id}#missao-${mission.id}`} className={buttonClass("primary", "md")}>
              {text.missionEmptyAction}
            </Link>
          )}
        </div>
      ) : (
        <>
          <MissionSummaryLine summary={missionSummary(entries)} />
          <Filters path={path} filter={filter} team={team} me={user.id} />
          {shown.length === 0 && (
            <p className={noticeClass("info")} role="status">
              {text.filterEmpty}
            </p>
          )}
          <div className="grid min-w-0 gap-4 md:grid-cols-2 xl:grid-cols-4">
            {boardColumns(shown, user.id, false).map((column) => (
              <section key={column.status} aria-labelledby={`column-${column.status}`} className={`${cardClass()} min-w-0 content-start`} data-testid={`column-${column.status}`}>
                <h2 id={`column-${column.status}`} className="text-xl font-bold">
                  {text.columnCount.replace("{status}", text.status[column.status]).replace("{count}", String(column.tasks.length))}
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
                                  {kept.map(([key, value]) => (
                                    <input key={key} type="hidden" name={`filtro_${key}`} value={value} />
                                  ))}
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
        </>
      )}
      <Link href={teamTimelinePath(team.id, mission.id)} className={`${textLinkClass()} self-start`}>
        {text.timelineLink}
      </Link>
      <Link href={teamWorkPath(team.id)} className={`${textLinkClass()} self-center`}>
        {text.backToTeam}
      </Link>
    </PageShell>
  );
}
